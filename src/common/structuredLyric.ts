/**
 * 结构化歌词 → 内部行模型
 *
 * 输入是已校验的 lines（见 pluginManager/main/normalizeLyricLines.ts）：毫秒取整、按 start 排好序。
 * 译文、音译分别按角色整体判断：lines 里有任意一行带了这个角色就只用行内的；
 * 一行都没有时把顶层同名字符串合进来（背景行不参与）。
 */
import type { IParsedLrcItem, IParsedLrcSegment } from './lyricParser';

/** 顶层字符串与结构化行按时间配对时允许的最大差值（ms） */
const MERGE_TOLERANCE_MS = 300;

type LyricRole = 'translation' | 'romanization';

/** 顶层译文 / 音译解析后的行 */
export interface ITopLevelLyric {
    items: Array<{ time: number; lrc: string }>;
    /** 是否带时间轴；纯文本为 false */
    timed: boolean;
}

/** 协议文本 → 整行字符串 + 片段（片段时间换算为秒） */
function splitText(text: ILyric.ILyricText): { text: string; segments?: IParsedLrcSegment[] } {
    if (typeof text === 'string') return { text };

    return {
        text: text.map((seg) => seg.text).join(''),
        segments: text.map((seg) => {
            const segment: IParsedLrcSegment = { time: seg.start / 1000, text: seg.text };
            if (seg.end !== undefined) segment.end = seg.end / 1000;
            return segment;
        }),
    };
}

function toItem(line: ILyric.ILyricLine, index: number): IParsedLrcItem {
    const original = splitText(line.original);
    const item: IParsedLrcItem = { time: line.start / 1000, lrc: original.text, index };
    if (line.end !== undefined) item.end = line.end / 1000;
    if (original.segments) item.lrcSegments = original.segments;

    if (line.translation !== undefined) {
        const translation = splitText(line.translation);
        item.translation = translation.text;
        if (translation.segments) item.translationSegments = translation.segments;
    }
    if (line.romanization !== undefined) {
        const romanization = splitText(line.romanization);
        item.romanization = romanization.text;
        if (romanization.segments) item.romanizationSegments = romanization.segments;
    }

    if (line.voice) item.voice = line.voice;
    if (line.isBackground) item.isBackground = true;
    return item;
}

/** 把顶层译文 / 音译配到非背景行上；配不上的行没有这个角色 */
function mergeTopLevel(
    lines: ILyric.ILyricLine[],
    items: IParsedLrcItem[],
    role: LyricRole,
    topLevel: ITopLevelLyric,
): void {
    const targets = items.filter((item) => !item.isBackground);

    // 纯文本：按行序号逐行配
    if (!topLevel.timed) {
        targets.forEach((item, i) => {
            const text = topLevel.items[i]?.lrc.trim();
            if (text) item[role] = text;
        });
        return;
    }

    // 带时间轴：每行取时间最接近的顶层行，一个顶层行最多用一次，按差值从小到大贪心分配
    const candidates = topLevel.items
        .filter((item) => item.lrc)
        .map((item) => ({ ms: Math.round(item.time * 1000), text: item.lrc }));

    const pairs: Array<[diff: number, target: number, candidate: number]> = [];
    let lower = 0;
    targets.forEach((item, t) => {
        const ms = lines[item.index].start;
        while (lower < candidates.length && candidates[lower].ms < ms - MERGE_TOLERANCE_MS) {
            ++lower;
        }
        for (
            let c = lower;
            c < candidates.length && candidates[c].ms <= ms + MERGE_TOLERANCE_MS;
            ++c
        ) {
            pairs.push([Math.abs(candidates[c].ms - ms), t, c]);
        }
    });
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);

    const used = new Set<number>();
    for (const [, t, c] of pairs) {
        if (targets[t][role] !== undefined || used.has(c)) continue;
        targets[t][role] = candidates[c].text;
        used.add(c);
    }
}

/**
 * 由结构化歌词生成内部行。
 * @param lines 已校验的结构化行，至少一行
 * @param topLevel 顶层译文 / 音译（已解析）；某个角色行内已有时不读
 */
export function buildStructuredItems(
    lines: ILyric.ILyricLine[],
    topLevel: Partial<Record<LyricRole, ITopLevelLyric>>,
): IParsedLrcItem[] {
    const items = lines.map(toItem);

    for (const role of ['translation', 'romanization'] as const) {
        const top = topLevel[role];
        if (!top?.items.length) continue;
        if (lines.some((line) => line[role] !== undefined)) continue;
        mergeTopLevel(lines, items, role, top);
    }

    return items;
}

/** 整数毫秒 → [mm:ss.xx]，舍入到百分之一秒 */
export function formatLrcTimestamp(ms: number): string {
    const totalCs = Math.round(ms / 10);
    const min = Math.floor(totalCs / 6000);
    const sec = Math.floor((totalCs % 6000) / 100);
    const cs = totalCs % 100;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `[${pad(min)}:${pad(sec)}.${pad(cs)}]`;
}
