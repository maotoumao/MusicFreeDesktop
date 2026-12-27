/**
 * 歌词时钟 — 歌词时间轴上的高精度位置（供逐字高亮用）
 *
 * progressAtom 由 timeupdate 驱动，每秒只更新几次，逐字高亮不够用：
 * - 主窗口：按帧调用 getLyricPosition()，直接读播放器位置；
 * - 桌面歌词窗、主进程的任务栏歌词：拿不到播放器，这里把「位置 + 采样时刻 + 速率」推过去，
 *   由它们在本地外推。走现有的 appSync 状态同步（状态字段 lyricClock），不新增通道；
 * - 换行：下一句是逐字歌词时，用定时器在它开始的那一刻换行，
 *   不等下一次 timeupdate（否则每句开头的一两个字来不及显示就已经唱过）。
 */
import { PlayerState } from '@common/constant';
import type { ILyricClock } from '@appTypes/infra/appSync';
import appSync from '@infra/appSync/renderer/main';
import type { IAudioController } from './audioController';
import type LyricManager from './lyricManager';
import { store, currentLyricAtom, playerStateAtom, progressAtom, speedAtom } from './store';

/** 接收方按上次采样外推的位置与实际位置相差超过它（秒）就立即重新同步：拖动进度、改歌词偏移、卡顿 */
const DRIFT_TOLERANCE = 0.1;
/** 没有偏差时也定期重新同步一次（ms），与进度同步的节奏一致 */
const RESYNC_INTERVAL = 1000;
/** 距下一句逐字歌词不足这么久（实际时间，秒）才挂换行定时器；略大于 timeupdate 的间隔 */
const LINE_SWITCH_LOOKAHEAD = 0.4;

let audio: IAudioController | null = null;
let lyricManager: LyricManager | null = null;
let lastSynced: ILyricClock | null = null;
let lineSwitchTimer: ReturnType<typeof setTimeout> | undefined;

/** 歌词时间轴上的当前位置（秒）：播放器位置 + 用户设置的歌词偏移 - 歌词自带的 [offset:]，与选当前句一致 */
export function getLyricPosition(): number {
    if (!audio || !lyricManager) return 0;
    const lyricOffset = store.get(currentLyricAtom)?.parser?.getMeta().offset ?? 0;
    const position = audio.position + lyricManager.getUserOffset() - lyricOffset;
    return Number.isFinite(position) ? position : 0;
}

function isPlaying(): boolean {
    return store.get(playerStateAtom) === PlayerState.Playing;
}

/** 此刻的歌词时钟采样 */
export function sampleLyricClock(): ILyricClock {
    return {
        position: getLyricPosition(),
        at: Date.now(),
        rate: isPlaying() ? store.get(speedAtom) : 0,
    };
}

/** 其他窗口和主进程要用的歌词状态。带上时钟：换歌后上一首的采样还没更新，会把新歌词推过头 */
export function getLyricState() {
    const lyric = store.get(currentLyricAtom);
    return {
        currentLrc: lyric?.currentLrc ?? null,
        // 尚未到第一句时是第一句（背景人声行不算）
        nextLrc: lyric?.parser?.getNextItem(lyric.currentLrc) ?? null,
        hasLyricTranslation: lyric?.parser?.hasTranslation ?? false,
        lyricClock: sampleLyricClock(),
    };
}

function syncLyricClock(force = false): void {
    const clock = sampleLyricClock();

    if (!force && lastSynced && lastSynced.rate === clock.rate) {
        const elapsed = clock.at - lastSynced.at;
        const expected = lastSynced.position + (elapsed / 1000) * lastSynced.rate;
        if (elapsed < RESYNC_INTERVAL && Math.abs(expected - clock.position) < DRIFT_TOLERANCE) {
            return;
        }
    }

    lastSynced = clock;
    appSync.syncAppState({ lyricClock: clock });
}

/**
 * 下一句是逐字歌词且即将开始时，定时到点换行。
 * 整行歌词不处理：晚一两百毫秒换行看不出来，保持原有节奏。
 */
function scheduleLineSwitch(): void {
    clearTimeout(lineSwitchTimer);
    lineSwitchTimer = undefined;
    if (!audio || !lyricManager || !isPlaying()) return;

    const lyric = store.get(currentLyricAtom);
    const next = lyric?.parser?.getNextItem(lyric.currentLrc);
    if (!next?.lrcSegments?.length) return;

    const rate = store.get(speedAtom) > 0 ? store.get(speedAtom) : 1;
    const remaining = (next.time - getLyricPosition()) / rate;
    if (remaining <= 0) {
        lyricManager.updatePosition(audio.position);
    } else if (remaining < LINE_SWITCH_LOOKAHEAD) {
        lineSwitchTimer = setTimeout(scheduleLineSwitch, remaining * 1000 + 1);
    }
}

/** 由 TrackPlayer.setup 调用一次 */
export function setupLyricClock(audioController: IAudioController, manager: LyricManager): void {
    audio = audioController;
    lyricManager = manager;

    // 与 setupAppSyncBridge 一样：主窗口生命周期 === 应用生命周期，订阅不清理
    store.sub(progressAtom, () => {
        syncLyricClock();
        scheduleLineSwitch();
    });
    store.sub(playerStateAtom, () => {
        syncLyricClock();
        scheduleLineSwitch();
    });
    store.sub(speedAtom, () => syncLyricClock());

    // 歌词窗（重新）订阅时补推一次
    appSync.onSubscribe((windowType) => {
        if (windowType === 'lyric') syncLyricClock(true);
    });
}
