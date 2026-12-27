/**
 * 逐字歌词的时间计算 —— 纯函数，主窗口歌词面板、桌面歌词窗和主进程的任务栏歌词共用。
 *
 * 片段数据来自插件，虽然已在主进程校验过，这里仍按不可信处理：
 * 任何缺失、非有限数、倒挂的时间都收敛成「到点即唱完」，不抛错、不产生 NaN。
 */
import type { IParsedLrcItem, IParsedLrcSegment } from '@common/lyricParser';
import type { ILyricClock } from '@appTypes/infra/appSync';

/** 单行片段数上限，与主进程校验（normalizeLyricLines）一致；超过就退回整行渲染 */
export const MAX_KARAOKE_SEGMENTS = 300;

/** 当前主行前后各取多少个相邻的背景行参与逐帧高亮 */
const MAX_BACKGROUND_NEIGHBORS = 3;

/** 找「下一行」时最多往后看多少行 */
const NEXT_LINE_LOOKAHEAD = 16;

/** 桌面歌词窗外推时钟时，最多比最近一次采样超前多久（ms）；主窗口卡顿、缓冲时不至于一路跑下去 */
const MAX_CLOCK_AHEAD_MS = 2000;

/** 补齐结束时间后的片段区间（秒） */
export interface IKaraokeSpan {
    time: number;
    end: number;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * 取出可以逐字渲染的片段；不能用时返回 undefined，调用方退回整行渲染。
 * 只检查这一行（至多 300 项），不遍历全曲。
 */
export function pickSegments(segments: unknown): IParsedLrcSegment[] | undefined {
    if (!Array.isArray(segments)) return undefined;
    if (segments.length === 0 || segments.length > MAX_KARAOKE_SEGMENTS) return undefined;
    for (const segment of segments) {
        if (!segment || typeof segment.text !== 'string' || !isFiniteNumber(segment.time)) {
            return undefined;
        }
    }
    return segments;
}

/**
 * 补齐每个片段的结束时间。
 * 回退顺序：片段自己的 end → 下一片段的 time → 行 end → 下一行 time；都没有就按起点算（到点即唱完）。
 * 结果保证 time、end 都是有限数且 end >= time。
 */
export function resolveSegmentSpans(
    segments: IParsedLrcSegment[],
    lineEnd?: number,
    nextLineTime?: number,
): IKaraokeSpan[] {
    const spans: IKaraokeSpan[] = [];
    for (let i = 0; i < segments.length; ++i) {
        const time = isFiniteNumber(segments[i]?.time)
            ? segments[i].time
            : (spans[i - 1]?.time ?? 0);
        const isLast = i === segments.length - 1;
        const candidates = isLast
            ? [segments[i]?.end, lineEnd, nextLineTime]
            : [segments[i]?.end, segments[i + 1]?.time];
        const end = candidates.find((value) => isFiniteNumber(value) && value >= time);
        spans.push({ time, end: end ?? time });
    }
    return spans;
}

/** 片段在 position 时刻唱了多少（0 ~ 1）；时长为 0 的片段到点即为 1 */
export function spanProgress(time: number, end: number, position: number): number {
    if (position >= end) return 1;
    if (!(position > time)) return 0;
    return (position - time) / (end - time);
}

/**
 * items[index] 之后第一个起点更晚的主行的起点，用作「下一行 time」回退。
 * 跳过背景行和同一时刻开始的行（对唱、叠句），只往后看有限的几行。
 */
export function findNextLineTime(items: IParsedLrcItem[], index: number): number | undefined {
    const time = items[index]?.time;
    if (!isFiniteNumber(time)) return undefined;
    const limit = Math.min(items.length, index + 1 + NEXT_LINE_LOOKAHEAD);
    for (let i = index + 1; i < limit; ++i) {
        const item = items[i];
        if (item && !item.isBackground && isFiniteNumber(item.time) && item.time > time) {
            return item.time;
        }
    }
    return undefined;
}

/**
 * 一行在时间轴上的结束时刻：行 end → 下一行 time → 一直算到被别的行顶掉（Infinity）。
 * 背景行据此按自身时间独立高亮。
 */
export function resolveLineEnd(item: IParsedLrcItem, nextLineTime?: number): number {
    if (isFiniteNumber(item.end) && item.end >= item.time) return item.end;
    if (isFiniteNumber(nextLineTime) && nextLineTime >= item.time) return nextLineTime;
    return Infinity;
}

/**
 * 当前主行前后紧邻的背景行下标（各至多 MAX_BACKGROUND_NEIGHBORS 个）。
 * 只有它们会按片段渲染并参与逐帧高亮，开销与全曲行数无关。
 * activeIndex 为 -1（还没唱到第一句主行）时取开头的背景行。
 */
export function collectBackgroundNeighbors(items: IParsedLrcItem[], activeIndex: number): number[] {
    const neighbors: number[] = [];
    for (
        let i = activeIndex - 1;
        i >= 0 && activeIndex - i <= MAX_BACKGROUND_NEIGHBORS && items[i]?.isBackground;
        --i
    ) {
        neighbors.push(i);
    }
    for (
        let i = activeIndex + 1;
        i < items.length && i - activeIndex <= MAX_BACKGROUND_NEIGHBORS && items[i]?.isBackground;
        ++i
    ) {
        neighbors.push(i);
    }
    return neighbors;
}

/**
 * 由最近一次时钟采样外推 now 时刻的歌词位置（秒）。
 * 外推量封顶，采样缺失或异常时返回 NaN（所有片段按未唱处理）。
 */
export function extrapolateLyricClock(clock: ILyricClock | null | undefined, now: number): number {
    if (!clock || !isFiniteNumber(clock.position)) return NaN;
    if (!isFiniteNumber(clock.at) || !isFiniteNumber(clock.rate) || clock.rate <= 0) {
        return clock.position;
    }
    const elapsed = Math.min(Math.max(now - clock.at, 0), MAX_CLOCK_AHEAD_MS);
    return clock.position + (elapsed / 1000) * clock.rate;
}
