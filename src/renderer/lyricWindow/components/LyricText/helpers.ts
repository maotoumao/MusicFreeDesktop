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
 * 把 #rgb / #rrggbb 调成指定不透明度的 #rrggbbaa，用作逐字歌词「未唱」部分的颜色。
 * 认不出的写法原样返回（已唱与未唱同色，只是看不出擦色，不影响显示）。
 */
export function dimColor(color: string, alpha: number): string {
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(
        typeof color === 'string' ? color.trim() : '',
    );
    if (!match) return color;

    const hex = match[1].length === 3 ? match[1].replace(/./g, '$&$&') : match[1];
    const clamped = Math.min(Math.max(alpha, 0), 1);
    return `#${hex}${Math.round(clamped * 255)
        .toString(16)
        .padStart(2, '0')}`;
}
