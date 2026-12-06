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

/*
 * 区间与顺序一律用插件给的原值判断，判断通过后再四舍五入到整数毫秒：
 * 先取整会把 10.3 < 10.4 这样的倒序、越界抹平。取整是单调的，通过判断的值取整后顺序不变。
 */

/** 是否为非负有限数（合法的 start） */
function isStart(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 是否为不早于 start 的有限数（合法的 end）；否则 end 视为未知 */
function isEnd(value: unknown, start: number): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= start;
}

/**
 * 校验一段文本（原文 / 译文 / 音译共用）。
 * 片段时间不合规时降级为字符串；没有可显示的文字时返回 undefined。
 * @param lineStart 所在行的 start（原值）
 * @param lineEnd 所在行的 end（原值），未知时为 undefined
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

        const segStart: unknown = raw.start;
        if (
            !isStart(segStart) ||
            segStart < prevStart ||
            (lineEnd !== undefined && segStart > lineEnd)
        ) {
            timed = false;
            continue;
        }
        prevStart = segStart;

        const segment: ILyric.ILyricSegment = { start: Math.round(segStart), text: segText };
        if (isEnd(raw.end, segStart)) segment.end = Math.round(raw.end);
        segments.push(segment);
    }

    if (!plain.trim()) return undefined;
    return timed ? segments : plain;
}

/** 校验一行；无效时返回 undefined */
function normalizeLine(raw: any): ILyric.ILyricLine | undefined {
    if (!raw || typeof raw !== 'object') return undefined;

    const start: unknown = raw.start;
    if (!isStart(start)) return undefined;
    const end: number | undefined = isEnd(raw.end, start) ? raw.end : undefined;

    const original = normalizeText(raw.original, start, end);
    if (original === undefined) return undefined;

    const line: ILyric.ILyricLine = { start: Math.round(start), original };
    if (end !== undefined) line.end = Math.round(end);

    const translation = normalizeText(raw.translation, start, end);
    if (translation !== undefined) line.translation = translation;
    const romanization = normalizeText(raw.romanization, start, end);
    if (romanization !== undefined) line.romanization = romanization;

    if (typeof raw.voice === 'string' && raw.voice) line.voice = raw.voice;
    if (raw.isBackground === true) line.isBackground = true;

    return line;
}

/**
 * 标准化 getLyric 的返回值。
 *
 * - lines 校验降级；romanization 只接受字符串
 * - 结构化歌词有效时，非字符串的顶层 rawLrc / translation 丢掉，不让一段无效文本拖垮整首歌词
 * - 没有结构化歌词时 rawLrc / translation 原样透传，行级路径的行为与以前一致
 */
export function normalizeLyricSource(result: any): ILyric.ILyricSource {
    const lines = normalizeLyricLines(result.lines);
    const topLevel = (value: any) => (lines && typeof value !== 'string' ? undefined : value);

    return {
        lrc: result.lrc,
        rawLrc: topLevel(result.rawLrc),
        translation: topLevel(result.translation),
        romanization: typeof result.romanization === 'string' ? result.romanization : undefined,
        lines,
    };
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
