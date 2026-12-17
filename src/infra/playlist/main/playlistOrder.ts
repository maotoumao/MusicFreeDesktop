/**
 * playlist — 侧栏歌单拖动排序（主进程部分）
 *
 * 「我的歌单」和「收藏歌单」各自在组内排序，渲染进程把排好的整组顺序交过来，
 * 这里在一个事务里按这个顺序重写 sort_order。
 *
 * - sort_order 从 1 开始写：新建的歌单 / 新收藏的歌单仍是 0，排在已排过的前面（和排序前一样新的在上）。
 * - 「我喜欢」固定 sort_order = -1、系统歌单更小，都不参与排序，传进来也忽略。
 * - 传入的 id 不可信：只认库里存在的，重复和未知的忽略；没传到的歌单保持原有相对顺序排在后面。
 */
import { ipcMain } from 'electron';
import type Database from 'better-sqlite3';
import { compositeKey } from '@common/mediaKey';
import { IPC, DEFAULT_FAVORITE_PLAYLIST_ID, type IPlaylistEvent } from '../common/constant';
import { applyRequestedOrder } from '../common/playlistOrder';
import { createPlaylistOrderQueries, type IPlaylistQueries } from './queries';

/** 渲染进程传来的本地歌单 id 列表：只留字符串 */
export function toPlaylistIds(input: unknown): string[] {
    return Array.isArray(input) ? input.filter((id): id is string => typeof id === 'string') : [];
}

/** 渲染进程传来的收藏歌单键列表：只留 platform 为字符串、id 为字符串或数字的 */
export function toStarredKeys(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    const keys: string[] = [];
    for (const item of input) {
        const platform = (item as IMedia.IMediaBase | null)?.platform;
        const id = (item as IMedia.IMediaBase | null)?.id;
        if (typeof platform !== 'string') continue;
        if (typeof id !== 'string' && typeof id !== 'number') continue;
        keys.push(compositeKey(platform, String(id)));
    }
    return keys;
}

export function registerPlaylistOrder(
    database: { getDatabase(): Database.Database },
    queries: IPlaylistQueries,
    broadcast: (event: IPlaylistEvent) => void,
): void {
    let orderQueries: ReturnType<typeof createPlaylistOrderQueries> | null = null;

    ipcMain.handle(IPC.SET_PLAYLIST_ORDER, (_evt, orderedIds: unknown) => {
        const db = database.getDatabase();
        orderQueries ??= createPlaylistOrderQueries(db);
        const q = orderQueries;
        db.transaction(() => {
            const rows = q.getSortablePlaylistIds.all({
                favoriteId: DEFAULT_FAVORITE_PLAYLIST_ID,
            }) as Array<{ id: string }>;
            const ids = applyRequestedOrder(
                rows.map((r) => r.id),
                toPlaylistIds(orderedIds),
            );
            ids.forEach((id, i) => q.updatePlaylistSortOrder.run({ id, sortOrder: i + 1 }));
        })();
        broadcast({ origin: 'user' });
    });

    // 收藏歌单不广播：只有主窗口侧栏显示，渲染进程已乐观更新（与收藏 / 取消收藏一致）
    ipcMain.handle(IPC.SET_STARRED_ORDER, (_evt, orderedKeys: unknown) => {
        const db = database.getDatabase();
        db.transaction(() => {
            const rows = queries.getAllStarredPlaylists.all() as Array<{
                platform: string;
                id: string;
            }>;
            const byKey = new Map(rows.map((r) => [compositeKey(r.platform, r.id), r]));
            const keys = applyRequestedOrder([...byKey.keys()], toStarredKeys(orderedKeys));
            keys.forEach((key, i) => {
                const row = byKey.get(key)!;
                queries.updateStarredOrder.run({
                    platform: row.platform,
                    id: row.id,
                    sortOrder: i + 1,
                });
            });
        })();
    });
}
