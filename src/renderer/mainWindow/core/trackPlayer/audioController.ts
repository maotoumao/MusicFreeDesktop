/**
 * AudioController — IAudioController 接口 + WebAudioController 实现
 *
 * 底层音频播放抽象，面向接口编程。
 * 当前实现：WebAudioController（HTMLAudioElement + HLS）
 * 未来扩展：MpvAudioController 等
 */
import EventEmitter from 'eventemitter3';
import Hls from 'hls.js';
import type { IMusicItemSlim } from '@appTypes/infra/playlist';
import { PlayerState, ErrorReason } from '@common/constant';
import { SHARED_HEADROOM_DB } from '@common/audioEffect/loudness';
import requestForwarder from '@infra/requestForwarder/renderer';
import { reloadAt } from './proxyReload';
import { WebAudioOutput, type IAudioEffectHost } from './webAudioOutput';

// ─── 事件类型 ───

export interface IAudioControllerEvents {
    /** 播放状态变化 */
    stateChange: (state: PlayerState) => void;
    /** 播放进度更新 */
    timeUpdate: (progress: { currentTime: number; duration: number }) => void;
    /** 播放结束（携带结束瞬间的位置，供上层区分自然播完与流被截断） */
    ended: (info: { currentTime: number; duration: number }) => void;
    /** 播放错误 */
    error: (reason: ErrorReason, detail?: any) => void;
    /** 音量变化 */
    volumeChange: (volume: number) => void;
    /** 速度变化 */
    speedChange: (speed: number) => void;
}

// ─── 接口定义 ───

/** 音频控制器接口 — 所有实现必须遵守 */
export interface IAudioController extends EventEmitter<IAudioControllerEvents> {
    /** 设置系统媒体信息（MediaSession metadata） */
    setMetadata(musicItem: IMusicItemSlim | IMusic.IMusicItem): void;
    /** 预准备（清空旧音源） */
    prepareTrack(): void;
    /** 设置音源并可选自动播放 */
    setTrackSource(source: IPlugin.IMediaSourceResult, musicItem: IMusic.IMusicItem): void;
    play(): void;
    pause(): void;
    seekTo(seconds: number): void;
    reset(): void;
    destroy(): void;

    setVolume(volume: number): void;
    setSpeed(speed: number): void;
    setSinkId(deviceId: string): Promise<void>;
    /** 音效模块的接入点（按需接入 Web Audio） */
    getEffectHost(): IAudioEffectHost;

    readonly playerState: PlayerState;
    /** 有可用音源（已挂载或正在加载）；音源报错后为 false，需重新解析 */
    readonly hasSource: boolean;
    /** 用户是否要求播放：音源加载中时为排队的播放指令，否则为是否正在播放 */
    readonly isPlayRequested: boolean;
    /** 当前播放位置（秒）：音源加载中时为排队的定位，没有则为 0 */
    readonly position: number;
}

// ─── WebAudioController 实现 ───

/**
 * 音效的共用余量 −A 施加在 <audio>.volume 上：它在 Web Audio 图之前生效（即在音效的限幅器之前），
 * 没接入 Web Audio 时也生效，关音效不必为此强制接入
 */
const SHARED_HEADROOM_GAIN = 10 ** (-SHARED_HEADROOM_DB / 20);

class WebAudioController extends EventEmitter<IAudioControllerEvents> implements IAudioController {
    private audio: HTMLAudioElement;
    private output: WebAudioOutput;
    private hls: Hls | null = null;
    private _playerState: PlayerState = PlayerState.None;
    /** 每次释放音源自增，异步返回的旧音源据此丢弃 */
    private _sourceId = 0;
    private _currentBlobUrl: string | null = null; // 追踪 blob URL 防止内存泄漏
    /** 当前直连（没走代理）的音源地址；首次接入 Web Audio 时据此改走代理 */
    private _directSrc: string | null = null;
    /** 已在等代理就绪（只挂一个） */
    private _proxyWaiting = false;
    /** 降级 fetch 进行中：音源已确定，尚未挂到 audio 上 */
    private _sourcePending = false;
    private _fetchAbort: AbortController | null = null;
    /** 音源挂载前收到的播放 / 定位指令，挂载后执行 */
    private _playWhenReady = false;
    private _seekWhenReady: number | null = null;
    /** 当前音源已报错，不可复用 */
    private _sourceFailed = false;
    /** 用户音量（0..1）；audio.volume 是它乘以共用余量后的值，对外（volumeChange）只报这份 */
    private _volume = 1;

    get playerState(): PlayerState {
        return this._playerState;
    }

    get hasSource(): boolean {
        return !this._sourceFailed && (this._sourcePending || this.isAttached);
    }

    /**
     * 是否要求播放：play() / pause() 调用后立即反映，不等播放事件（缓冲中也算要求播放）。
     * 降级 fetch 失败后没有挂载音源，仍按失败前的请求算（出错换源要按它决定是否开播）
     */
    get isPlayRequested(): boolean {
        return this._sourcePending || !this.isAttached ? this._playWhenReady : !this.audio.paused;
    }

    get position(): number {
        return this._sourcePending ? (this._seekWhenReady ?? 0) : this.audio.currentTime;
    }

    private get isAttached(): boolean {
        return !!this.audio.src && this.audio.src !== location.href;
    }

    constructor() {
        super();
        this.audio = new Audio();
        this.audio.preload = 'auto';
        this.audio.controls = false;
        this.audio.volume = this._volume * SHARED_HEADROOM_GAIN;
        this.output = new WebAudioOutput(this.audio, () => this.routeThroughProxy());
        this.bindEvents();
    }

    setMetadata(musicItem: IMusicItemSlim | IMusic.IMusicItem): void {
        const info = {
            title: musicItem.title,
            artist: musicItem.artist,
            album: musicItem.album ?? undefined,
        };
        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                ...info,
                artwork: musicItem.artwork ? [{ src: musicItem.artwork }] : undefined,
            });
        } catch {
            // 封面地址无法解析为 URL 时构造会抛错，退化为不带封面
            navigator.mediaSession.metadata = new MediaMetadata(info);
        }
    }

    prepareTrack(): void {
        this.setPlayerState(PlayerState.None);
        this.releaseSource();
        navigator.mediaSession.playbackState = 'none';
    }

    setTrackSource(source: IPlugin.IMediaSourceResult, _musicItem: IMusic.IMusicItem): void {
        this.releaseSource();
        this.setPlayerState(PlayerState.None);
        const sourceId = this._sourceId;

        // 从 URL 的 userinfo 部分提取 Basic Auth（如 http://user:pass@host/...）
        const { cleanUrl: url, authHeader } = this.extractBasicAuth(source.url!);
        let headers = this.buildHeaders(source);
        if (authHeader) {
            if (!headers) headers = {};
            headers['Authorization'] = authHeader;
        }

        // HLS 支持
        if (this.isHls(source.url!)) {
            if (Hls.isSupported()) {
                this.initHls();
                if (headers) {
                    // HLS 自定义 header 通过 xhrSetup
                    this.hls!.config.xhrSetup = (xhr: XMLHttpRequest) => {
                        for (const [key, value] of Object.entries(headers)) {
                            xhr.setRequestHeader(key, value);
                        }
                    };
                }
                this.hls!.loadSource(url);
            } else {
                this.emit('error', ErrorReason.UnsupportedResource);
            }
            return;
        }

        // 带 header 的非 HLS，或已接入 Web Audio（音效）：通过代理服务器。
        // 接入后，跨域重定向得到的音源会被 Chromium 判为跨域污染、送进 Web Audio 的是静音
        // （Electron 22 / 45 实测）；代理在服务端跟随重定向，<audio> 看到的始终是本机同一个地址
        const proxyUrl =
            headers || this.output.isAttached ? requestForwarder.buildProxyUrl(url, headers) : url;
        if (proxyUrl !== url) {
            this.audio.src = proxyUrl;
            return;
        }
        if (headers) {
            // 代理不可用，降级到 fetch
            this._sourcePending = true;
            this._fetchAbort = new AbortController();
            fetch(url, { method: 'GET', headers, signal: this._fetchAbort.signal })
                .then((res) => res.blob())
                .then((blob) => {
                    if (this._sourceId !== sourceId) return;
                    this._sourcePending = false;
                    this._fetchAbort = null;
                    this._currentBlobUrl = URL.createObjectURL(blob);
                    this.audio.src = this._currentBlobUrl;
                    if (this._seekWhenReady !== null) {
                        this.audio.currentTime = this._seekWhenReady;
                        this._seekWhenReady = null;
                    }
                    if (this._playWhenReady) {
                        this._playWhenReady = false;
                        this.output.resume();
                        this.audio.play().catch(() => {});
                    }
                })
                .catch((err) => {
                    if (this._sourceId !== sourceId) return;
                    this._sourcePending = false;
                    this._fetchAbort = null;
                    this.emit('error', ErrorReason.EmptyResource, err);
                });
            return;
        }

        this.audio.src = url;
        this._directSrc = url;
        this.routeThroughProxy();
    }

    play(): void {
        if (this._sourcePending) {
            this._playWhenReady = true;
        } else if (this.isAttached) {
            this.routeThroughProxy();
            this.output.resume();
            this.audio.play().catch(() => {});
        }
    }

    pause(): void {
        this._playWhenReady = false;
        if (!this._sourcePending && this.isAttached) this.audio.pause();
    }

    seekTo(seconds: number): void {
        if (!isFinite(seconds)) return;
        if (this._sourcePending) {
            this._seekWhenReady = seconds;
        } else if (this.isAttached) {
            this.audio.currentTime = Math.min(seconds, this.audio.duration || Infinity);
        }
    }

    setVolume(volume: number): void {
        const userVolume = Math.max(0, Math.min(1, volume));
        this.audio.volume = userVolume * SHARED_HEADROOM_GAIN;
        this._volume = userVolume;
    }

    setSpeed(speed: number): void {
        this.audio.defaultPlaybackRate = speed;
        this.audio.playbackRate = speed;
    }

    setSinkId(deviceId: string): Promise<void> {
        return this.output.setSinkId(deviceId);
    }

    getEffectHost(): IAudioEffectHost {
        return this.output;
    }

    reset(): void {
        this.setPlayerState(PlayerState.None);
        this.releaseSource();
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
    }

    destroy(): void {
        this.reset();
        this.output.dispose();
        this.removeAllListeners();
    }

    // ─── Private Methods ───

    private bindEvents(): void {
        this.audio.onplaying = () => {
            this.setPlayerState(PlayerState.Playing);
            navigator.mediaSession.playbackState = 'playing';
        };

        this.audio.onpause = () => {
            this.setPlayerState(PlayerState.Paused);
            navigator.mediaSession.playbackState = 'paused';
        };

        this.audio.onerror = (event) => {
            this._sourceFailed = true;
            this.setPlayerState(PlayerState.Paused);
            this.emit('error', ErrorReason.EmptyResource, event);
        };

        this.audio.ontimeupdate = () => {
            this.emit('timeUpdate', {
                currentTime: this.audio.currentTime,
                duration: this.audio.duration,
            });
        };

        this.audio.onended = () => {
            this.setPlayerState(PlayerState.Paused);
            this.emit('ended', {
                currentTime: this.audio.currentTime,
                duration: this.audio.duration,
            });
        };

        this.audio.onvolumechange = () => {
            // 报用户音量，不从 audio.volume 除回去（免得浮点尾差写进持久化）
            this.emit('volumeChange', this._volume);
        };

        this.audio.onratechange = () => {
            this.emit('speedChange', this.audio.playbackRate);
        };
    }

    /**
     * 已接入 Web Audio 时，正在用的直连 http 音源改走本机代理并接着播（原因见 setTrackSource）。
     * 时机：首次接入、换源、播放 / 恢复；代理还没就绪就等它就绪再试（作用于届时的当前音源）
     */
    private routeThroughProxy(): void {
        const url = this._directSrc;
        if (!url || !this.output.isAttached || !requestForwarder.isProxyRequired(url)) return;
        const proxyUrl = requestForwarder.buildProxyUrl(url);
        if (proxyUrl === url) {
            if (!this._proxyWaiting) {
                this._proxyWaiting = true;
                requestForwarder.whenReady().then(() => {
                    this._proxyWaiting = false;
                    this.routeThroughProxy();
                });
            }
            return;
        }
        this._directSrc = null;
        const sourceId = this._sourceId;
        reloadAt(this.audio, proxyUrl, () => this._sourceId === sourceId);
    }

    /** 释放当前音源（中止进行中的 fetch，销毁 HLS，回收 Blob URL）并使其异步结果失效 */
    private releaseSource(): void {
        this._sourceId++;
        this._fetchAbort?.abort();
        this._fetchAbort = null;
        this._sourcePending = false;
        this._playWhenReady = false;
        this._seekWhenReady = null;
        this._sourceFailed = false;
        this.destroyHls();
        this.revokeBlobUrl();
        this._directSrc = null;
        this.audio.src = '';
        this.audio.removeAttribute('src');
    }

    private setPlayerState(state: PlayerState): void {
        if (this._playerState !== state) {
            this._playerState = state;
            this.emit('stateChange', state);
        }
    }

    // ─── HLS ───

    private initHls(): void {
        this.destroyHls();
        this.hls = new Hls();
        this.hls.attachMedia(this.audio);

        this.hls.on(Hls.Events.ERROR, (_event: any, data: any) => {
            if (data.fatal) {
                this._sourceFailed = true;
                this.emit('error', ErrorReason.EmptyResource, data);
            }
        });
    }

    private destroyHls(): void {
        if (this.hls) {
            this.hls.destroy();
            this.hls = null;
        }
    }

    private isHls(url: string): boolean {
        try {
            const pathname = new URL(url).pathname;
            return pathname.endsWith('.m3u8');
        } catch {
            return url.includes('.m3u8');
        }
    }

    private revokeBlobUrl(): void {
        if (this._currentBlobUrl) {
            URL.revokeObjectURL(this._currentBlobUrl);
            this._currentBlobUrl = null;
        }
    }

    /** 从 URL 的 userinfo 部分提取 Basic Auth 凭证 */
    private extractBasicAuth(url: string): { cleanUrl: string; authHeader?: string } {
        try {
            const parsed = new URL(url);
            if (parsed.username) {
                const auth =
                    'Basic ' +
                    btoa(
                        decodeURIComponent(parsed.username) +
                            ':' +
                            decodeURIComponent(parsed.password),
                    );
                parsed.username = '';
                parsed.password = '';
                return { cleanUrl: parsed.href, authHeader: auth };
            }
        } catch {
            /* not a valid URL, skip */
        }
        return { cleanUrl: url };
    }

    private buildHeaders(source: IPlugin.IMediaSourceResult): Record<string, string> | null {
        const headers: Record<string, string> = {};
        if (source.headers) {
            Object.assign(headers, source.headers);
        }
        if (source.userAgent) {
            headers['User-Agent'] = source.userAgent;
        }
        return Object.keys(headers).length > 0 ? headers : null;
    }
}

// ─── 工厂模式 ───

export type AudioControllerFactory = () => IAudioController;

const controllerFactories: Record<string, AudioControllerFactory> = {
    'web-audio': () => new WebAudioController(),
    // 未来：
    // 'mpv': () => new MpvAudioController(),
};

export function createAudioController(type = 'web-audio'): IAudioController {
    const factory = controllerFactories[type];
    if (!factory) throw new Error(`Unknown audio controller: ${type}`);
    return factory();
}
