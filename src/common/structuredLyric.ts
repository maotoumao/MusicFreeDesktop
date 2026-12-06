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

/**
 * 一首结构化歌词的文字总量上限（原文 + 译文 + 音译，字符数）。
 * 校验时超出就放弃 lines；合并顶层译文 / 音译时，配进去的文字也计入，超出后该角色停止合并
 */
export const MAX_LYRIC_TEXT_LENGTH = 300000;

/**
 * 一行里单段文本（原文 / 译文 / 音译各算一段）的字符数上限。
 * 校验时超出就去掉这段文本；合并顶层译文 / 音译时，超出的顶层行同样当作没有
 */
export const MAX_LINE_TEXT_LENGTH = 1000;

/** 行首的标准 LRC 时间标签（可连续多个）：[mm:ss]、[mm:ss.xx]、[hh:mm:ss.xx] */
const LEADING_TIME_TAGS = /^\s*((?:\[\d+(?::\d+){1,2}(?:\.\d+)?\]\s*)+)/;
const TIME_TAG = /\[[\d:.]+\]/g;

type LyricRole = 'translation' | 'romanization';

/** 把 [xx:xx.xx] 换算成秒；由 LyricParser 传入，与行级歌词用同一个实现 */
type ParseTime = (tag: string) => number;

/** 顶层译文 / 音译解析后的结果 */
interface ITopLevelLyric {
    /**
     * 是否带时间轴（见到过行首时间标签）；纯文本为 false，此时 rows 按原行序排列、ms 无意义。
     * 时间标签全部溢出时仍是 true、rows 为空：配不上任何行，而不是退化成按序号配
     */
    timed: boolean;
    rows: Array<{ ms: number; text: string }>;
}

/**
 * 解析顶层译文 / 音译。
 * 只认行首的标准时间标签：一行都没有就是纯文本（正文里的 [1]、[注] 不算时间轴）；
 * 有时间轴时，不带时间标签的行（[ti:…] 等）忽略。
 */
function parseTopLevel(text: string, parseTime: ParseTime): ITopLevelLyric {
    const rawRows = text.trim().split(/\r?\n/);

    const rows: Array<{ ms: number; text: string }> = [];
    let timed = false;
    for (const rawRow of rawRows) {
        const leading = rawRow.match(LEADING_TIME_TAGS);
        if (!leading) continue;
        timed = true;
        const content = rawRow.slice(leading[0].length).trim();
        for (const tag of leading[1].match(TIME_TAG) ?? []) {
            const ms = Math.round(parseTime(tag) * 1000);
            // 溢出的时间标签不可能配上任何行
            if (Number.isSafeInteger(ms)) rows.push({ ms, text: content });
        }
    }

    if (!timed) {
        return { timed: false, rows: rawRows.map((row) => ({ ms: 0, text: row.trim() })) };
    }
    return { timed: true, rows: rows.sort((a, b) => a.ms - b.ms) };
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

/**
 * 把顶层译文 / 音译配到非背景行上；配不上的行没有这个角色。
 *
 * 带时间轴时，语义是「所有差值不超过 300 ms 的（行，顶层行）配对按差值升序贪心分配，
 * 一行、一个顶层行都最多用一次；差值相同先排前面的行，再排前面的顶层行」。
 * 实现上按差值 0…300 逐级扫描还没配上的行，不物化全部配对。
 *
 * 文字为空或超过单段文本上限的顶层行当作没有：不占文字总量，也不影响其他行；
 * 纯文本按序号配时它仍占着自己的序号，对应的那一行配不上，下一行照常按序。
 */
function mergeTopLevel(
    lines: ILyric.ILyricLine[],
    items: IParsedLrcItem[],
    role: LyricRole,
    topLevel: ITopLevelLyric,
    budget: { left: number },
): void {
    const targets = items.filter((item) => !item.isBackground);
    const usable = (text: string) => text !== '' && text.length <= MAX_LINE_TEXT_LENGTH;
    /** 把文字配给一行并计入文字总量；放不下时返回 false，这个角色到此为止 */
    const assign = (item: IParsedLrcItem, text: string): boolean => {
        if (text.length > budget.left) return false;
        budget.left -= text.length;
        item[role] = text;
        return true;
    };

    // 纯文本：按行序号逐行配
    if (!topLevel.timed) {
        for (let i = 0; i < targets.length && i < topLevel.rows.length; ++i) {
            const text = topLevel.rows[i].text;
            if (usable(text) && !assign(targets[i], text)) return;
        }
        return;
    }

    // 同一时刻的顶层行按原顺序排队，文字为空或超长的不参与
    const queues = new Map<number, { texts: string[]; next: number }>();
    for (const row of topLevel.rows) {
        if (!usable(row.text)) continue;
        const queue = queues.get(row.ms);
        if (queue) queue.texts.push(row.text);
        else queues.set(row.ms, { texts: [row.text], next: 0 });
    }
    const take = (ms: number): string | undefined => {
        const queue = queues.get(ms);
        return queue && queue.next < queue.texts.length ? queue.texts[queue.next++] : undefined;
    };

    let pending = targets;
    let full = false;
    for (let diff = 0; diff <= MERGE_TOLERANCE_MS && pending.length > 0 && !full; ++diff) {
        pending = pending.filter((item) => {
            if (full) return true;
            const ms = Math.round(lines[item.index].start);
            // 差值相同时，时间靠前的顶层行优先
            const text = take(ms - diff) ?? (diff > 0 ? take(ms + diff) : undefined);
            if (text === undefined) return true;
            full = !assign(item, text);
            return full;
        });
    }
}

/**
 * 由结构化歌词生成内部行。
 * @param lines 已校验的结构化行，至少一行
 * @param topLevel 顶层译文 / 音译的原始字符串；只有某个角色在行内一处都没有时才解析、合并
 * @param parseTime 时间标签解析函数
 */
export function buildStructuredItems(
    lines: ILyric.ILyricLine[],
    topLevel: Partial<Record<LyricRole, unknown>>,
    parseTime: ParseTime,
): IParsedLrcItem[] {
    const items = lines.map(toItem);

    // 文字总量的余量：行内已有的文字先占掉
    const budget = { left: MAX_LYRIC_TEXT_LENGTH };
    for (const item of items) {
        budget.left -=
            item.lrc.length + (item.translation?.length ?? 0) + (item.romanization?.length ?? 0);
    }

    for (const role of ['translation', 'romanization'] as const) {
        const text = topLevel[role];
        if (typeof text !== 'string' || !text.trim()) continue;
        if (lines.some((line) => line[role] !== undefined)) continue;
        mergeTopLevel(lines, items, role, parseTopLevel(text, parseTime), budget);
    }

    return items;
}

/** 导出时间戳的上限 [5999:59.99]（约 100 小时）；更大的值按它写，不会出现指数记法 */
const MAX_LRC_MS = 5999 * 60000 + 59990;

/** 整数毫秒 → [mm:ss.xx]，舍入到百分之一秒。NaN、负数按 0 写，超大值按上限写 */
export function formatLrcTimestamp(ms: number): string {
    const totalCs = Math.round((ms > 0 ? Math.min(ms, MAX_LRC_MS) : 0) / 10);
    const min = Math.floor(totalCs / 6000);
    const sec = Math.floor((totalCs % 6000) / 100);
    const cs = totalCs % 100;
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `[${pad(min)}:${pad(sec)}.${pad(cs)}]`;
}

/**
 * 把文字里的换行连同两侧的空白折叠成一个空格。
 * 先按换行切开再逐段去空白，耗时与长度成正比（用一条正则替换会在长串空白上反复回溯）
 */
export function foldLineBreaks(text: string): string {
    const parts = text.split(/[\r\n]+/);
    if (parts.length === 1) return text;

    const last = parts.length - 1;
    const folded = [parts[0].trimEnd()];
    for (let i = 1; i < last; ++i) {
        const part = parts[i].trim();
        if (part) folded.push(part);
    }
    folded.push(parts[last].trimStart());
    return folded.join(' ');
}
