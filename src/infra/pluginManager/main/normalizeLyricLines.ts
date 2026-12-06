/**
 * pluginManager — 结构化歌词（getLyric 返回值的 lines）校验与降级
 *
 * 原则：不修复，只降级。片段数组 → 字符串 → 去掉这段文本 → 去掉这一行 → 放弃 lines。
 * 输出是只含协议字段的宿主侧纯对象：毫秒取整、按 start 稳定排序，可直接过 IPC、写入缓存。
 */

/** 行数上限，超过就放弃 lines */
const MAX_LINES = 3000;
/** 单段文本的片段数上限，超过就去掉这段文本 */
const MAX_SEGMENTS = 300;

/** 非负有限数 → 整数毫秒；否则 undefined */
function toStart(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
    return Math.round(value);
}

/** 有限数且不早于 start → 整数毫秒；否则视为未知 */
function toEnd(value: unknown, start: number): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const end = Math.round(value);
    return end < start ? undefined : end;
}

/**
 * 校验一段文本（原文 / 译文 / 音译共用）。
 * 片段时间不合规时降级为字符串；没有可显示的文字时返回 undefined。
 */
function normalizeText(
    text: unknown,
    lineStart: number,
    lineEnd: number | undefined,
): ILyric.ILyricText | undefined {
    if (typeof text === 'string') {
        return text.trim() ? text : undefined;
    }
    if (!Array.isArray(text) || text.length > MAX_SEGMENTS) return undefined;

    const segments: ILyric.ILyricSegment[] = [];
    let plain = '';
    let timed = true;
    let prevStart = lineStart;

    for (const raw of text) {
        const segText: unknown = raw?.text;
        if (typeof segText !== 'string') return undefined;
        if (segText === '') continue;
        plain += segText;
        if (!timed) continue;

        const start = toStart(raw.start);
        if (
            start === undefined ||
            start < prevStart ||
            (lineEnd !== undefined && start > lineEnd)
        ) {
            timed = false;
            continue;
        }
        prevStart = start;

        const end = toEnd(raw.end, start);
        segments.push(end === undefined ? { start, text: segText } : { start, end, text: segText });
    }

    if (!plain.trim()) return undefined;
    return timed ? segments : plain;
}

/** 校验一行；无效时返回 undefined */
function normalizeLine(raw: any): ILyric.ILyricLine | undefined {
    if (!raw || typeof raw !== 'object') return undefined;

    const start = toStart(raw.start);
    if (start === undefined) return undefined;
    const end = toEnd(raw.end, start);

    const original = normalizeText(raw.original, start, end);
    if (original === undefined) return undefined;

    const line: ILyric.ILyricLine = { start, original };
    if (end !== undefined) line.end = end;

    const translation = normalizeText(raw.translation, start, end);
    if (translation !== undefined) line.translation = translation;
    const romanization = normalizeText(raw.romanization, start, end);
    if (romanization !== undefined) line.romanization = romanization;

    if (typeof raw.voice === 'string' && raw.voice) line.voice = raw.voice;
    if (raw.isBackground === true) line.isBackground = true;

    return line;
}

/**
 * 校验插件返回的 lines。
 * 返回 undefined 表示放弃结构化歌词，调用方走 rawLrc / translation / romanization 的旧路径。
 */
export function normalizeLyricLines(lines: unknown): ILyric.ILyricLine[] | undefined {
    if (!Array.isArray(lines) || lines.length > MAX_LINES) return undefined;

    const result: ILyric.ILyricLine[] = [];
    for (const raw of lines) {
        const line = normalizeLine(raw);
        if (line) result.push(line);
    }
    if (result.length === 0) return undefined;

    // 稳定排序：start 相同保持插件给的顺序
    return result.sort((a, b) => a.start - b.start);
}
