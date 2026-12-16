/**
 * WebAudioOutput — 播放器的 Web Audio 输出接缝（音效模块的接入点）
 *
 * 按需接入：音效第一次编排出非空链时才创建 AudioContext 并 createMediaElementSource(audio)；
 * 从没用过音效的用户，播放链路保持 <audio> 直出不变。接入后不可撤销（Web Audio 的限制），
 * 之后切回「原声 + 无」由音效模块在图内旁路直连。
 *
 * 接入顺序：先建好出口（AudioContext、Electron 22 的流出口），最后才接管 <audio>；
 * 接管后第一条连接是干声直通 source → 出口，音效图建好后再由它接手（建图失败就一直是干声，不会哑）。
 * 前面任何一步失败都不接管，<audio> 继续直出。
 *
 * 输出设备：未接入时用 audio.setSinkId；接入后 AudioContext 创建时就带上 sinkId（Chromium 110+，
 * 避免先从默认设备出声），之后用 AudioContext.setSinkId。
 * Electron 22（Win7 / macOS 旧版，Chromium 108）没有 AudioContext.setSinkId：
 * 图的出口改为 MediaStreamAudioDestinationNode，由一个隐藏的 <audio> 播放；
 * 每次让它开始播放（首次接入、resume）都在成功后补设所选设备，隐藏输出跟随播放器暂停。
 * 音量与倍速仍由 <audio> 控制，在图之前生效（已实测）。
 */

/** 接入后交给音效模块的插入点：source → [音效图] → destination */
export interface IAudioEffectAttachment {
    context: AudioContext;
    /** 播放器的音频（MediaElementAudioSourceNode）；接入时已直连 destination（干声） */
    source: AudioNode;
    /** 最终出口（已按输出设备路由） */
    destination: AudioNode;
}

/** 音效模块看到的接入能力 */
export interface IAudioEffectHost {
    /** 是否已接入 Web Audio */
    readonly isAttached: boolean;
    /** 接入（幂等；首次调用时创建 AudioContext，之后返回同一组节点）；失败时抛错且不接管播放器 */
    attach(): IAudioEffectAttachment;
    /** 播放器销毁时回调（音效模块借此释放音效图） */
    onDispose(callback: () => void): void;
}

type SinkAudioContext = AudioContext & { setSinkId?: (sinkId: string) => Promise<void> };
type SinkContextOptions = AudioContextOptions & { sinkId?: string };
type SinkAudioElement = HTMLAudioElement & { setSinkId: (sinkId: string) => Promise<void> };

/** 设置里存的 'default' 与空串都表示系统默认设备 */
function normalizeSinkId(deviceId: string): string {
    return deviceId === 'default' ? '' : deviceId;
}

export class WebAudioOutput implements IAudioEffectHost {
    private attachment: IAudioEffectAttachment | null = null;
    /** Electron 22 的出口：隐藏的 <audio> 播放图的输出流 */
    private streamSink: SinkAudioElement | null = null;
    /** 当前输出设备（接入时沿用） */
    private sinkId = '';
    /** 隐藏输出上已生效的设备；null = 还没成功设过 */
    private appliedSinkId: string | null = null;
    private readonly disposeCallbacks: Array<() => void> = [];

    /** onAttached：刚接管 <audio> 之后回调（播放器借此把直连音源改走本机代理） */
    constructor(
        private readonly audio: HTMLAudioElement,
        private readonly onAttached?: () => void,
    ) {}

    get isAttached(): boolean {
        return this.attachment !== null;
    }

    attach(): IAudioEffectAttachment {
        if (this.attachment) return this.attachment;
        const supportsSink =
            typeof (AudioContext.prototype as SinkAudioContext).setSinkId === 'function';
        const context = this.createContext(supportsSink ? this.sinkId : '');
        let sink: SinkAudioElement | null = null;
        try {
            // 1. 出口
            let destination: AudioNode = context.destination;
            if (!supportsSink) {
                const streamDestination = context.createMediaStreamDestination();
                sink = new Audio() as SinkAudioElement;
                sink.srcObject = streamDestination.stream;
                destination = streamDestination;
            }
            // 2. 接管 <audio>，先接干声
            const source = context.createMediaElementSource(this.audio);
            source.connect(destination);
            this.attachment = { context, source, destination };
        } catch (err) {
            if (sink) sink.srcObject = null;
            context.close().catch(() => {});
            throw err;
        }
        if (sink) {
            const hidden = sink;
            this.streamSink = hidden;
            // 隐藏输出跟随播放器：暂停时一起停，继续播放由 resume() 恢复
            this.audio.addEventListener('pause', () => hidden.pause());
            this.startStreamSink();
        }
        try {
            this.onAttached?.();
        } catch (err) {
            console.warn('[WebAudioOutput] onAttached failed:', err);
        }
        return this.attachment;
    }

    onDispose(callback: () => void): void {
        this.disposeCallbacks.push(callback);
    }

    /** 切换输出设备 */
    setSinkId(deviceId: string): Promise<void> {
        this.sinkId = normalizeSinkId(deviceId);
        if (!this.attachment) return (this.audio as SinkAudioElement).setSinkId(deviceId);
        if (this.streamSink) return this.applyStreamSinkId();
        return (this.attachment.context as SinkAudioContext).setSinkId!(this.sinkId);
    }

    /** 播放前调用：AudioContext 被挂起（自动播放策略、系统休眠）时恢复 */
    resume(): void {
        const context = this.attachment?.context;
        if (context && context.state === 'suspended') context.resume().catch(() => {});
        if (this.streamSink?.paused) this.startStreamSink();
    }

    /** 播放器销毁时释放（先通知音效模块摘掉音效图） */
    dispose(): void {
        for (const callback of this.disposeCallbacks.splice(0)) {
            try {
                callback();
            } catch (err) {
                console.warn('[WebAudioOutput] dispose callback failed:', err);
            }
        }
        if (this.streamSink) {
            this.streamSink.pause();
            this.streamSink.srcObject = null;
            this.streamSink = null;
        }
        this.attachment?.context.close().catch(() => {});
        this.attachment = null;
    }

    /** 带 sinkId 创建失败（设备已拔掉等）时记一笔，退回系统默认设备 */
    private createContext(sinkId: string): SinkAudioContext {
        const options: AudioContextOptions = { latencyHint: 'playback' };
        if (sinkId) {
            try {
                const withSink: SinkContextOptions = { ...options, sinkId };
                return new AudioContext(withSink) as SinkAudioContext;
            } catch (err) {
                console.warn('[WebAudioOutput] output device unavailable, using default:', err);
            }
        }
        return new AudioContext(options) as SinkAudioContext;
    }

    /** Electron 22：让隐藏输出开始播放，成功后补设所选设备（首次被打断时，下次 resume 再补） */
    private startStreamSink(): void {
        const sink = this.streamSink;
        if (!sink) return;
        sink.play()
            .then(() => this.applyStreamSinkId())
            .catch((err) => console.warn('[WebAudioOutput] stream sink failed:', err));
    }

    private async applyStreamSinkId(): Promise<void> {
        const sink = this.streamSink;
        if (!sink || this.appliedSinkId === this.sinkId) return;
        const target = this.sinkId;
        try {
            await sink.setSinkId(target);
            this.appliedSinkId = target;
        } catch (err) {
            // Chromium 108（Electron 22）：MediaStream 出口 setSinkId 失败后会一直无声，
            // 直到再有一次成功的 setSinkId；这里立即退回系统默认，避免切设备失败后静音
            this.appliedSinkId = null;
            if (target) {
                await sink.setSinkId('').then(
                    () => {
                        this.appliedSinkId = '';
                    },
                    () => {},
                );
            }
            throw err;
        }
    }
}
