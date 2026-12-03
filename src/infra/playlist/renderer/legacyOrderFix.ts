/**
 * playlist — 旧版歌单顺序修正的渲染进程部分
 *
 * 把旧版歌单对应到新歌单，交给主进程修正（判定和改写见 main/legacyOrderFix）。
 */
import playlistManager from './index';
import { LEGACY_ORDER_BRIDGE_KEY, type ILegacyOrderEntry } from '../common/legacyOrderFix';

const mod = window[LEGACY_ORDER_BRIDGE_KEY as any] as unknown as {
    fixLegacyOrder(entries: ILegacyOrderEntry[]): Promise<number>;
};

/**
 * 把能和旧版歌单对应上的歌单一起交给主进程修正。排在已入队的歌单写入之后；
 * 主进程在事务里读当前顺序并改写，改动后发 internal 事件，界面按事件重新读取。
 * @returns 改动了顺序的歌单数
 */
export function fixLegacyOrder(entries: ILegacyOrderEntry[]): Promise<number> {
    return playlistManager.runAfterPendingWrites(() => mod.fixLegacyOrder(entries));
}

/**
 * 把旧版歌单对应到新歌单：收藏按 id，其余按标题。
 * 迁移时其他歌单换了新 id，只能靠标题对应；旧版或新版里同名的歌单有歧义，跳过。
 *
 * @returns 新歌单 id → 旧版歌单
 */
export function matchLegacySheets<T extends { id?: string; title?: string }>(
    legacySheets: T[],
    playlists: Array<{ id: string; title: string; type: string }>,
    favoriteId: string,
): Map<string, T> {
    const countBy = <V>(values: V[]) => {
        const counts = new Map<V, number>();
        for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
        return counts;
    };
    const userPlaylists = playlists.filter((p) => p.type === 'user' && p.id !== favoriteId);
    const legacyTitleCounts = countBy(
        legacySheets.filter((s) => s.id !== favoriteId).map((s) => s.title),
    );
    const playlistTitleCounts = countBy(userPlaylists.map((p) => p.title));

    const result = new Map<string, T>();
    for (const sheet of legacySheets) {
        if (sheet.id === favoriteId) {
            if (playlists.some((p) => p.id === favoriteId)) result.set(favoriteId, sheet);
            continue;
        }
        if (!sheet.title || legacyTitleCounts.get(sheet.title) !== 1) continue;
        if (playlistTitleCounts.get(sheet.title) !== 1) continue;
        const target = userPlaylists.find((p) => p.title === sheet.title)!;
        result.set(target.id, sheet);
    }
    return result;
}
