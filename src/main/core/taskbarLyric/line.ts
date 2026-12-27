/** 歌词行 → 任务栏歌词模块要的格式 */
import type { ITaskbarLyricLine } from '@main/native_modules/TaskbarLyric/TaskbarLyric.node';
import type { IParsedLrcItem } from '@common/lyricParser';
import { pickSegments, resolveSegmentSpans } from '@common/karaokeTiming';

/** 有逐字时间就带上，没有就只有整行 */
export function toTaskbarLine(
    item: IParsedLrcItem | null | undefined,
    nextLineTime?: number,
): ITaskbarLyricLine | null {
    if (!item) return null;
    const segments = pickSegments(item.lrcSegments);
    const spans = segments && resolveSegmentSpans(segments, item.end, nextLineTime);
    return {
        text: item.lrc,
        translation: item.translation,
        start: item.time,
        words: segments?.map((segment, i) => ({
            text: segment.text,
            start: spans![i].time,
            end: spans![i].end,
        })),
    };
}
