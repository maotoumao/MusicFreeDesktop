/**
 * playlist — 侧栏歌单拖动排序：主进程写库与渲染进程乐观更新共用的重排规则（写库见 main/playlistOrder）
 */

/**
 * 按请求的顺序重排：requested 里存在于 current 的键按请求顺序在前（重复的只取第一次），
 * 没出现在请求里的按 current 原顺序接在后面。结果总是 current 的一个排列，不丢不增。
 */
export function applyRequestedOrder(current: string[], requested: string[]): string[] {
    const remaining = new Set(current);
    const ordered: string[] = [];
    for (const key of requested) {
        if (remaining.delete(key)) ordered.push(key);
    }
    for (const key of current) {
        if (remaining.has(key)) ordered.push(key);
    }
    return ordered;
}
