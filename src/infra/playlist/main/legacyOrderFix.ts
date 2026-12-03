/**
 * playlist — 修正 1.0.0 旧版迁移留下的歌单顺序（主进程部分）。
 *
 * 渲染进程把能和旧版歌单对应上的歌单一起交过来，这里在一个事务里读当前顺序、判定并改写，
 * 改动后发 internal 事件，界面按事件重新读取。
 *
 * 1.0.0 迁移旧歌单时按旧版顺序（旧 → 新）追加到新歌单末尾，而新版歌单是新 → 旧。
 * 认出迁移导入的那批行，只在它们占的位置上原地反转；其他行（迁移前就有的、之后加的）不动。
 *
 * 认定一批行来自迁移，需要同时满足：
 * - 属于对应的旧版歌单、在同一歌单里共用一个 added_at（迁移一次导入一个歌单），且是其中最大的一组；
 * - 覆盖旧歌单的大部分：迁移导入整张旧歌单，这批行至少占「本可以由迁移写入」的旧歌的一半
 *   （这批之前就在歌单里的旧歌不会被重复写入，不计在内）。手动挑几首旧歌加进来凑不够；
 * - 在当前顺序里连成一段，相对顺序和旧版完全一致（用户没手动排过、也没往中间拖过歌）；
 * - 是「追加导入」写入的：追加导入从现有最大序号往后排（COALESCE(MAX, 0) + 1），放在歌单末尾；
 *   手动（批量）添加从最小序号往前排（MIN − n + i），放在开头。所以这批行必须在末尾，且序号都 > 0
 *   （批量加歌只有加进空歌单时才会在末尾，这时序号是负数）。
 *   普通歌单另外要求是导入时新建的：建歌单和导入在同一个事务里，created_at 与 added_at 几乎相同。
 *   「我喜欢」里原来只有手动加的歌时，迁移批次的序号也可能 ≤ 0，会漏修，偏安全。
 *
 * 1.0.0 没有记录哪些行来自迁移，导入备份文件和迁移走的是同一条追加导入：从旧版备份、或从迁移后导出的
 * 备份恢复的歌单同样是旧 → 新，一并修正正是想要的结果。
 */
import { ipcMain } from 'electron';
import type Database from 'better-sqlite3';
import { compositeKey } from '@common/mediaKey';
import { DEFAULT_FAVORITE_PLAYLIST_ID, type IPlaylistEvent } from '../common/constant';
import { FIX_LEGACY_ORDER_CHANNEL, type ILegacyOrderEntry } from '../common/legacyOrderFix';
import { createLegacyOrderQueries, type IPlaylistQueries } from './queries';

export function registerLegacyOrderFix(
    database: { getDatabase(): Database.Database },
    queries: IPlaylistQueries,
    broadcast: (event: IPlaylistEvent) => void,
): void {
    ipcMain.handle(FIX_LEGACY_ORDER_CHANNEL, (_evt, entries: ILegacyOrderEntry[]): number => {
        const db = database.getDatabase();
        const legacyQueries = createLegacyOrderQueries(db);

        // 读当前顺序和写入在同一个事务里，不会覆盖期间的其他改动
        const fixed = db.transaction(() => {
            const candidates: ILegacyFixCandidate[] = entries.map(({ playlistId, legacyKeys }) => {
                const rows = legacyQueries.getRelationOrders.all(playlistId) as ILegacyOrderRow[];
                const created = legacyQueries.getPlaylistCreatedAt.get(playlistId) as
                    { createdAt: number } | undefined;
                return {
                    playlistId,
                    isFavorite: playlistId === DEFAULT_FAVORITE_PLAYLIST_ID,
                    createdAt: created?.createdAt ?? null,
                    batch: findLegacyBatch(legacyKeys, rows),
                };
            });
            const accepted = selectLegacyFixes(candidates);
            for (const { playlistId, batch } of accepted) {
                for (const u of reverseLegacyBatch(batch)) {
                    queries.updateRelationOrder.run({
                        sheetId: playlistId,
                        platform: u.platform,
                        musicId: u.musicId,
                        sortOrder: u.sortOrder,
                    });
                }
            }
            return accepted.map((c) => c.playlistId);
        })();
        for (const playlistId of fixed) {
            broadcast({ origin: 'internal', sheetId: playlistId });
        }
        return fixed.length;
    });
}

export interface ILegacyOrderRow {
    platform: string;
    musicId: string;
    sortOrder: number;
    addedAt: number;
}

export interface ILegacyOrderUpdate {
    platform: string;
    musicId: string;
    sortOrder: number;
}

export interface ILegacyBatch {
    addedAt: number;
    /** 按当前顺序排列 */
    rows: ILegacyOrderRow[];
    /** 这批行是否从歌单第一首开始 */
    atHead: boolean;
    /** 这批行是否排到歌单最后一首 */
    atTail: boolean;
}

export interface ILegacyFixCandidate {
    playlistId: string;
    isFavorite: boolean;
    /** 歌单创建时间（收藏歌单可为 null） */
    createdAt: number | null;
    batch: ILegacyBatch | null;
}

/** 新建歌单和导入歌曲在同一个事务里：两者时间差的上限 */
export const LEGACY_CREATE_WINDOW_MS = 10_000;

/**
 * 找出迁移导入的那批行。
 * @param legacyKeys 旧版歌单里的歌（旧版顺序：旧 → 新）
 * @param rows 新歌单当前的行，按 sort_order 升序
 * @returns 认不出、或用户调过顺序时返回 null
 */
export function findLegacyBatch(
    legacyKeys: IMedia.IMediaBase[],
    rows: ILegacyOrderRow[],
): ILegacyBatch | null {
    const legacyIndex = new Map<string, number>();
    for (const item of legacyKeys) {
        const key = compositeKey(item.platform, String(item.id));
        if (!legacyIndex.has(key)) legacyIndex.set(key, legacyIndex.size);
    }

    const matched = rows.filter((row) => legacyIndex.has(compositeKey(row.platform, row.musicId)));

    // 属于旧歌单、added_at 相同且最多的一组（并列时无法判断，跳过）
    const counts = new Map<number, number>();
    for (const row of matched) counts.set(row.addedAt, (counts.get(row.addedAt) ?? 0) + 1);
    let batchAddedAt: number | null = null;
    let best = 0;
    let tie = false;
    for (const [addedAt, count] of counts) {
        if (count > best) {
            best = count;
            batchAddedAt = addedAt;
            tie = false;
        } else if (count === best) {
            tie = true;
        }
    }
    if (batchAddedAt === null || best < 2 || tie) return null;

    // 覆盖旧歌单的大部分：这批之前就在歌单里的旧歌不会被迁移写入，不计在内
    const existedBefore = matched.filter((row) => row.addedAt < batchAddedAt!).length;
    const importable = legacyIndex.size - existedBefore;
    if (best * 2 < importable) return null;

    // 在当前顺序里连成一段：中间夹了别的歌说明用户拖动过，不动
    const positions: number[] = [];
    rows.forEach((row, i) => {
        if (
            row.addedAt === batchAddedAt &&
            legacyIndex.has(compositeKey(row.platform, row.musicId))
        ) {
            positions.push(i);
        }
    });
    if (positions[positions.length - 1] - positions[0] !== positions.length - 1) return null;

    const batch = positions.map((i) => rows[i]);
    let last = -1;
    for (const row of batch) {
        const index = legacyIndex.get(compositeKey(row.platform, row.musicId))!;
        if (index < last) return null;
        last = index;
    }
    return {
        addedAt: batchAddedAt,
        rows: batch,
        atHead: positions[0] === 0,
        atTail: positions[positions.length - 1] === rows.length - 1,
    };
}

/** 筛出可以确认是追加导入写入的候选（见文件头） */
export function selectLegacyFixes(
    candidates: ILegacyFixCandidate[],
): Array<ILegacyFixCandidate & { batch: ILegacyBatch }> {
    return candidates.filter((c): c is ILegacyFixCandidate & { batch: ILegacyBatch } => {
        if (!c.batch?.atTail || !c.batch.rows.every((row) => row.sortOrder > 0)) return false;
        if (c.isFavorite) return true;
        return (
            c.createdAt !== null &&
            Math.abs(c.batch.addedAt - c.createdAt) <= LEGACY_CREATE_WINDOW_MS
        );
    });
}

/** 在这批行占的位置上原地反转：交换它们的 sort_order */
export function reverseLegacyBatch(batch: ILegacyBatch): ILegacyOrderUpdate[] {
    const sortOrders = batch.rows.map((row) => row.sortOrder);
    return batch.rows.map((row, i) => ({
        platform: row.platform,
        musicId: row.musicId,
        sortOrder: sortOrders[sortOrders.length - 1 - i],
    }));
}
