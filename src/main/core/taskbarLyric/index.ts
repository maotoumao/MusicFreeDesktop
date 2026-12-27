/**
 * TaskbarLyric — Windows 任务栏歌词
 *
 * 界面由原生模块在单独的子进程里画（见 worker.ts），这里只做三件事：
 *  1. 按设置启停
 *  2. 把播放状态推给它
 *  3. 把点击转成指令
 */
import type { IWindowManager } from '@appTypes/main/windowManager';
import type { IAppConfig } from '@appTypes/infra/appConfig';
import type { IAppState } from '@appTypes/infra/appSync';
import type {
    ITaskbarLyricClock,
    ITaskbarLyricOptions,
    TaskbarLyricEvent,
} from '@main/native_modules/TaskbarLyric/TaskbarLyric.node';
import appConfig from '@infra/appConfig/main';
import appSync from '@infra/appSync/main';
import logger from '@infra/logger/main';
import { PlayerState } from '@common/constant';
import { isSameMedia } from '@common/mediaKey';
import { COVER_SIZE, loadCover, loadDefaultCover } from './cover';
import { toTaskbarLine } from './line';
import LyricProcess from './lyricProcess';

const OPTION_KEYS: (keyof IAppConfig)[] = [
    'lyric.taskbarLyricSide',
    'lyric.taskbarLyricSecondLine',
    'lyric.taskbarLyricPinButtons',
];

/** 换歌后封面这么久还没取到，就先换成默认封面，免得一直显示上一首的 */
const COVER_GRACE_MS = 400;

class TaskbarLyric {
    private windowManager!: IWindowManager;
    private running = false;
    private readonly process = new LyricProcess(
        () => this.pushAll(),
        (event) => this.handleEvent(event),
    );
    /** 正显示的歌曲。同一首歌的信息更新时，没变的部分不重推，免得封面和歌词闪一下 */
    private shownMusic: IAppState['musicItem'] = null;
    private coverSeq = 0;
    private defaultCover: Promise<Buffer | null> | null = null;

    /** 返回当前系统能不能用，设置页据此决定显不显示 */
    public async setup(windowManager: IWindowManager): Promise<boolean> {
        if (!globalContext.isWin10OrAbove) return false;
        this.windowManager = windowManager;

        try {
            const native = await import('@main/native_modules/TaskbarLyric/TaskbarLyric.node');
            if (!native.isSupported()) return false;
        } catch (ex) {
            logger.error('Failed to load TaskbarLyric native module', ex);
            return false;
        }

        appSync.onStateChange((state, changed) => {
            if (this.process.ready) this.push(state, changed);
        });
        appConfig.onConfigUpdated((patch) => {
            if ('lyric.enableTaskbarLyric' in patch) {
                this.toggle();
            } else if (this.process.ready && OPTION_KEYS.some((key) => key in patch)) {
                this.process.call('setOptions', this.getOptions());
            }
        });
        this.toggle();
        return true;
    }

    public dispose(): void {
        this.running = false;
        this.process.stop();
    }

    private toggle(): void {
        const enabled = appConfig.getConfigByKey('lyric.enableTaskbarLyric') ?? false;
        if (enabled === this.running) return;
        if (!enabled) {
            this.dispose();
            return;
        }
        this.running = true;
        this.process.start();
    }

    private pushAll(): void {
        this.process.call('start', this.getOptions());
        this.shownMusic = null;
        const state = appSync.getAppState();
        this.push(state, state);
    }

    private getOptions(): ITaskbarLyricOptions {
        return {
            side: appConfig.getConfigByKey('lyric.taskbarLyricSide') ?? 'tray',
            secondLine: appConfig.getConfigByKey('lyric.taskbarLyricSecondLine') ?? 'auto',
            pinButtons: appConfig.getConfigByKey('lyric.taskbarLyricPinButtons') ?? false,
        };
    }

    private push(state: Partial<IAppState>, changed: Partial<IAppState>): void {
        const clock: ITaskbarLyricClock = state.lyricClock ?? {
            position: 0,
            at: Date.now(),
            rate: 0,
        };

        let resendLines = false;
        if ('musicItem' in changed) {
            const music = state.musicItem ?? null;
            const shown = this.shownMusic;
            const same = isSameMedia(music, shown);
            this.shownMusic = music;
            if (!same || music?.title !== shown?.title || music?.artist !== shown?.artist) {
                this.process.call(
                    'setTrack',
                    music && { title: music.title ?? '', artist: music.artist ?? '' },
                );
                // setTrack 会清掉歌词；还是同一首歌时要补发
                resendLines = same;
            }
            if (!same || music?.artwork !== shown?.artwork) {
                void this.updateCover(music?.artwork ?? null);
            }
        }
        if ('musicItem' in changed || 'isFavorite' in changed) {
            this.process.call('setLiked', state.isFavorite ?? false);
        }
        if (resendLines || 'currentLrc' in changed || 'nextLrc' in changed) {
            this.process.call(
                'setLines',
                toTaskbarLine(state.currentLrc, state.nextLrc?.time),
                toTaskbarLine(state.nextLrc),
                state.hasLyricTranslation ?? false,
                clock,
            );
        }
        if ('playerState' in changed || 'lyricClock' in changed) {
            this.process.call('setPlayback', state.playerState === PlayerState.Playing, clock);
        }
    }

    private async updateCover(src: string | null): Promise<void> {
        const seq = ++this.coverSeq;
        this.defaultCover ??= loadDefaultCover().catch((ex): null => {
            logger.error('Failed to load default cover', ex);
            return null;
        });
        const fallback = this.defaultCover;
        let loaded = false;
        const show = (pixels: Buffer | null) => {
            if (pixels && seq === this.coverSeq) this.process.call('setCover', COVER_SIZE, pixels);
        };
        const showDefault = async () => {
            const pixels = await fallback;
            if (!loaded) show(pixels);
        };

        if (!src) return showDefault();
        const timer = setTimeout(showDefault, COVER_GRACE_MS);
        try {
            const pixels = await loadCover(src);
            loaded = true;
            clearTimeout(timer);
            show(pixels);
        } catch {
            clearTimeout(timer);
            await showDefault();
        }
    }

    private handleEvent(event: TaskbarLyricEvent): void {
        switch (event.type) {
            case 'previous':
                appSync.sendCommand('skip-previous');
                break;
            case 'toggle':
                appSync.sendCommand('play/pause');
                break;
            case 'next':
                appSync.sendCommand('skip-next');
                break;
            case 'like':
                appSync.sendCommand('like/dislike');
                break;
            case 'open':
                this.windowManager.showWindow('main');
                break;
            case 'error':
                logger.error('TaskbarLyric error', event.message);
                break;
            case 'info':
                logger.info('TaskbarLyric', event.message);
                break;
        }
    }
}

export default new TaskbarLyric();
