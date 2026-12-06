/**
 * pluginManager — 结构化歌词（getLyric 返回值的 lines）校验与降级
 *
 * 原则：不修复，只降级。片段数组 → 字符串 → 去掉这段文本 → 去掉这一行 → 放弃 lines。
 * 输出是只含协议字段的宿主侧纯对象：毫秒取整、按 start 稳定排序，可直接过 IPC、写入缓存。
 *
 * 插件返回的数据按完全不可信处理：
 * - 只按已知字段、固定层级读（行 → 文本 → 片段），不递归、不序列化原始对象，
 *   循环引用和深层嵌套不会被走到
 * - 数组长度只读一次，确认是范围内的整数后按下标遍历，不走插件对象自带的迭代器
 * - 读任何属性都可能抛错，由 normalizeLyricSource 统一接住，当作没有 lines
 * - 体量有上限，见下面的常量
 */

import { MAX_LINE_TEXT_LENGTH, MAX_LYRIC_TEXT_LENGTH } from '@common/structuredLyric';

/** 行数上限，超过就放弃 lines */
const MAX_LINES = 3000;
/** 单段文本的片段数上限，超过就去掉这段文本 */
const MAX_SEGMENTS = 300;
/** 整首歌的片段总数上限，超过后所有文本降级为字符串（只保留行级时间） */
const MAX_TOTAL_SEGMENTS = 20000;
/** voice 的字符数上限，超过视为没有 */
const MAX_VOICE_LENGTH = 100;

/** 一次校验内的累计用量 */
interface IBudget {
    /** 保留下来的片段数 */
    segments: number;
    /** 保留下来的文字总量（三类文本合计，字符数） */
    chars: number;
}

/**
 * 读数组长度：必须是 [0, max] 内的整数，否则返回 undefined（当作无效数组）。
 * 只读一次，之后的比较和循环都用这个整数，不受 Proxy 每次返回不同值的影响
 */
function safeLength(array: unknown[], max: number): number | undefined {
    const length: unknown = array.length;
    return typeof length === 'number' && Number.isInteger(length) && length >= 0 && length <= max
        ? length
        : undefined;
}

/** 整数毫秒；`+ 0` 把 -0 归成 0 */
function toMs(value: number): number {
    return Math.round(value) + 0;
}

/*
 * 区间与顺序一律用插件给的原值判断，判断通过后再四舍五入到整数毫秒：
 * 先取整会把 10.3 < 10.4 这样的倒序、越界抹平。取整是单调的，通过判断的值取整后顺序不变。
 */

/** 是否为合法的 start：非负，且不超过 Number.MAX_SAFE_INTEGER（NaN、Infinity 自然不满足） */
function isStart(value: unknown): value is number {
    return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

/** 是否为合法的 end：不早于 start，且不超过 Number.MAX_SAFE_INTEGER；否则 end 视为未知 */
function isEnd(value: unknown, start: number): value is number {
    return typeof value === 'number' && value >= start && value <= Number.MAX_SAFE_INTEGER;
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
    budget: IBudget,
): ILyric.ILyricText | undefined {
    if (typeof text === 'string') {
        if (text.length > MAX_LINE_TEXT_LENGTH || !text.trim()) return undefined;
        budget.chars += text.length;
        return text;
    }
    if (!Array.isArray(text)) return undefined;
    const count = safeLength(text, MAX_SEGMENTS);
    if (count === undefined) return undefined;

    const segments: ILyric.ILyricSegment[] = [];
    let plain = '';
    // 片段总数已超预算时不再生成片段，直接拼成字符串
    let timed = budget.segments <= MAX_TOTAL_SEGMENTS;
    let prevStart = lineStart;

    for (let i = 0; i < count; ++i) {
        const raw = text[i];
        const segText: unknown = raw?.text;
        if (typeof segText !== 'string') return undefined;
        if (segText === '') continue;
        plain += segText;
        if (plain.length > MAX_LINE_TEXT_LENGTH) return undefined;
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

        const segment: ILyric.ILyricSegment = { start: toMs(segStart), text: segText };
        const segEnd: unknown = raw.end;
        if (isEnd(segEnd, segStart)) segment.end = toMs(segEnd);
        segments.push(segment);
    }

    if (!plain.trim()) return undefined;
    budget.chars += plain.length;
    if (!timed) return plain;
    budget.segments += segments.length;
    return segments;
}

/** 片段数组 → 整行字符串 */
function toPlainText(text: ILyric.ILyricText): string {
    return typeof text === 'string' ? text : text.map((segment) => segment.text).join('');
}

/** 校验一行；无效时返回 undefined */
function normalizeLine(raw: any, budget: IBudget): ILyric.ILyricLine | undefined {
    if (!raw || typeof raw !== 'object') return undefined;

    const start: unknown = raw.start;
    if (!isStart(start)) return undefined;
    const rawEnd: unknown = raw.end;
    const end: number | undefined = isEnd(rawEnd, start) ? rawEnd : undefined;

    const original = normalizeText(raw.original, start, end, budget);
    if (original === undefined) return undefined;

    const line: ILyric.ILyricLine = { start: toMs(start), original };
    if (end !== undefined) line.end = toMs(end);

    const translation = normalizeText(raw.translation, start, end, budget);
    if (translation !== undefined) line.translation = translation;
    const romanization = normalizeText(raw.romanization, start, end, budget);
    if (romanization !== undefined) line.romanization = romanization;

    const voice: unknown = raw.voice;
    if (typeof voice === 'string' && voice && voice.length <= MAX_VOICE_LENGTH) line.voice = voice;
    if (raw.isBackground === true) line.isBackground = true;

    return line;
}

/**
 * 校验插件返回的 lines。
 * 返回 undefined 表示放弃结构化歌词，调用方走 rawLrc / translation / romanization 的旧路径。
 * 读插件对象时抛出的错误不在这里处理，见 normalizeLyricSource。
 */
export function normalizeLyricLines(lines: unknown): ILyric.ILyricLine[] | undefined {
    if (!Array.isArray(lines)) return undefined;
    const count = safeLength(lines, MAX_LINES);
    if (count === undefined) return undefined;

    const budget: IBudget = { segments: 0, chars: 0 };
    const result: ILyric.ILyricLine[] = [];
    for (let i = 0; i < count; ++i) {
        const line = normalizeLine(lines[i], budget);
        if (line) result.push(line);
        // 文字总量超出上限：放弃 lines，走行级路径
        if (budget.chars > MAX_LYRIC_TEXT_LENGTH) return undefined;
    }
    if (result.length === 0) return undefined;

    // 全部是背景行就没有任何一行能成为当前行：都当成普通行
    if (result.every((line) => line.isBackground)) {
        for (const line of result) delete line.isBackground;
    }

    // 片段总数超出预算：全部文本降级为字符串，只保留行级时间
    if (budget.segments > MAX_TOTAL_SEGMENTS) {
        for (const line of result) {
            line.original = toPlainText(line.original);
            if (line.translation !== undefined) line.translation = toPlainText(line.translation);
            if (line.romanization !== undefined) {
                line.romanization = toPlainText(line.romanization);
            }
        }
    }

    // start 相同时主行排在背景行前面：数组顺序不承载信息，背景行要挂在同时开始的主行下面显示，
    // 而不是挂到上一句。同 start 有多条主行时挂在最后一条（即当前行）下面。
    // 稳定排序：同 start 的主行之间、背景行之间保持插件给的顺序。
    // isBackground 经上面的校验后只会是 true 或缺省
    return result.sort(
        (a, b) => a.start - b.start || (a.isBackground ? 1 : 0) - (b.isBackground ? 1 : 0),
    );
}

/**
 * 标准化 getLyric 的返回值。
 *
 * - lines 校验降级，处理中抛错（属性 getter、Proxy 等）就当作没有 lines；
 *   romanization 只接受字符串，读取抛错当作没有
 * - 返回值里带了 lines 键的是新协议插件（不论 lines 最后是否有效）：返回的全部是这里
 *   新建的纯数据，顶层 lrc / rawLrc / translation 不是字符串或读取抛错就丢掉，
 *   不让一段无效文本拖垮整首歌词，也保证结果能过 IPC
 * - 完全没有 lines 键的旧插件：lrc / rawLrc / translation 原样透传，行为与以前一致
 *   （读这些字段时抛错照旧向外抛，由调用方当作取词失败）
 */
export function normalizeLyricSource(result: any): ILyric.ILyricSource {
    let hasLinesKey = true;
    let lines: ILyric.ILyricLine[] | undefined;
    try {
        hasLinesKey = Object(result) === result && 'lines' in result;
        if (hasLinesKey) lines = normalizeLyricLines(result.lines);
    } catch {
        // 连有没有 lines 都读不出来：按新协议插件从严处理
        hasLinesKey = true;
        lines = undefined;
    }
    /** 只要字符串；读不到或读取抛错都当作没有 */
    const readString = (key: string): string | undefined => {
        try {
            const value: unknown = result[key];
            return typeof value === 'string' ? value : undefined;
        } catch {
            return undefined;
        }
    };
    const topLevel = (key: string) => (hasLinesKey ? readString(key) : result[key]);

    return {
        lrc: topLevel('lrc'),
        rawLrc: topLevel('rawLrc'),
        translation: topLevel('translation'),
        romanization: readString('romanization'),
        lines,
    };
}
