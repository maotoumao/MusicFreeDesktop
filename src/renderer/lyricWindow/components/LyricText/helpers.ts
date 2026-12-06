/**
 * 桌面歌词文字渲染用到的纯函数
 */

/** 双行模式下两行的分配状态 */
export interface IDoubleLineSlot {
    /** 当前句的行号（没有当前句时为 -1） */
    index: number;
    /** 下一句的行号（没有时为 -1） */
    nextIndex: number;
    /** 当前句是否在上行 */
    currentOnTop: boolean;
}

/**
 * 双行模式：当前句放上行还是下行。
 *
 * 正常推进（新的当前句就是上一次的下一句）时翻转一次，句子留在它原来所在的行；
 * 其余情况（刚开始、跳转）按行号奇偶决定。
 * 旧歌词的行号连续，这样算出来与直接按行号奇偶完全相同；
 * 结构化歌词的行号里夹着背景人声行，奇偶不再交替，靠「推进一句翻转一次」保证两行轮流，
 * 效果等同于只按主行计数。
 */
export function resolveDoubleLineSlot(
    prev: IDoubleLineSlot | null,
    index: number | undefined,
    nextIndex: number | undefined,
): IDoubleLineSlot {
    const current = index ?? -1;
    const next = nextIndex ?? -1;

    let currentOnTop: boolean;
    if (current < 0) {
        currentOnTop = true;
    } else if (prev && prev.index === current) {
        currentOnTop = prev.currentOnTop;
    } else if (prev && prev.index >= 0 && prev.nextIndex === current) {
        currentOnTop = !prev.currentOnTop;
    } else {
        currentOnTop = current % 2 === 0;
    }

    return { index: current, nextIndex: next, currentOnTop };
}

/**
 * 校验配置里的十六进制颜色（#rgb / #rrggbb / #rrggbbaa，不分大小写，容许前后空格）。
 * 合法时返回去掉空格的写法，其余（非字符串、空串、别的写法）返回 undefined，由调用方回退默认值。
 */
export function parseHexColor(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const color = value.trim();
    return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? color : undefined;
}
