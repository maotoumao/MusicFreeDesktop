/**
 * legacyMigration — 旧版 IndexedDB 数据迁移
 *
 * 职责：
 * - 检测旧版 Dexie 创建的 IndexedDB 数据库是否存在
 * - 读取歌单、歌曲、星标歌单、播放队列、最近播放
 * - 通过临时文件 + backup.restoreFromFile 导入歌单数据
 * - 通过已有 IPC 导入星标歌单、播放队列
 * - 通过 asyncKV 写入最近播放
 *
 * 旧版数据库：
 *   musicSheetDB (IDB version 2): stores = sheets, musicStore, localMusicStore
 *   userPerferenceDB (IDB version 1): stores = perference (key-value)
 */

import { asyncKV } from '@renderer/common/kvStore';
import { showModal } from '@renderer/mainWindow/components/ui/Modal/modalManager';
import type { IBackupData, IBackupPlaylist } from '@appTypes/infra/backup';
import {
    DEFAULT_FAVORITE_PLAYLIST_ID,
    DOWNLOADED_PLAYLIST_ID,
} from '@infra/playlist/common/constant';
import type { IMediaMeta } from '@appTypes/infra/mediaMeta';
import { compositeKey } from '@common/mediaKey';
import { fixOrderOnce, isMigrationCompleted, markMigrationCompleted } from './state';

export { markMigrationCompleted };

// ─── 常量 ───

const LEGACY_MUSIC_SHEET_DB = 'musicSheetDB';
const LEGACY_USER_PREF_DB = 'userPerferenceDB';

const STORE_SHEETS = 'sheets';
const STORE_MUSIC = 'musicStore';
const STORE_PREF = 'perference';

// ─── 类型 ───

export interface LegacyDetectResult {
    sheetCount: number;
    songCount: number;
}

export interface MigrationResult {
    success: boolean;
    /** 还没导入任何数据就失败了（如旧数据库暂时打不开）：不标记迁移完成，下次启动再提示 */
    retryable?: boolean;
    sheetsImported: number;
    songsImported: number;
    error?: string;
}

// ─── 检测旧数据 ───

/**
 * 尝试打开旧版 musicSheetDB，判断是否存在可迁移的歌单数据。
 * 若 DB 不存在（onupgradeneeded 触发时 oldVersion === 0），立即 abort 并返回 null。
 */
export function detectLegacyData(): Promise<LegacyDetectResult | null> {
    return new Promise((resolve, reject) => {
        let aborted = false;

        // 不指定版本号，以当前版本打开（Dexie 生成的 IDB 版本号不可预测）
        const req = indexedDB.open(LEGACY_MUSIC_SHEET_DB);

        req.onupgradeneeded = (event) => {
            // oldVersion === 0 表示数据库之前不存在，Dexie 从未创建过
            if ((event as IDBVersionChangeEvent).oldVersion === 0) {
                aborted = true;
                req.transaction?.abort();
            }
        };

        req.onsuccess = () => {
            if (aborted) {
                // abort 后仍可能触发 onsuccess，清理空库
                try {
                    req.result.close();
                    indexedDB.deleteDatabase(LEGACY_MUSIC_SHEET_DB);
                } catch {
                    // 忽略
                }
                resolve(null);
                return;
            }

            const db = req.result;

            // 检查 store 是否存在
            if (
                !db.objectStoreNames.contains(STORE_SHEETS) ||
                !db.objectStoreNames.contains(STORE_MUSIC)
            ) {
                db.close();
                resolve(null);
                return;
            }

            const tx = db.transaction([STORE_SHEETS, STORE_MUSIC], 'readonly');
            const sheetsStore = tx.objectStore(STORE_SHEETS);
            const musicStoreObj = tx.objectStore(STORE_MUSIC);

            const countSheets = sheetsStore.count();
            const countSongs = musicStoreObj.count();

            tx.oncomplete = () => {
                const sheetCount = countSheets.result ?? 0;
                const songCount = countSongs.result ?? 0;
                db.close();

                if (sheetCount === 0) {
                    resolve(null);
                    return;
                }

                resolve({ sheetCount, songCount });
            };

            tx.onerror = () => {
                db.close();
                reject(tx.error);
            };
        };

        // 数据库不存在时主动 abort 了升级事务，打开请求以 onerror 结束：没有旧数据。
        // 其他打开失败（被占用等）抛出，不标记迁移完成，下次启动再检测
        req.onerror = () => {
            if (aborted) resolve(null);
            else reject(req.error);
        };

        req.onblocked = () => {
            reject(new Error('Legacy database is blocked'));
        };
    });
}

// ─── 读取旧版数据 ───

/** 打开指定 IndexedDB 数据库（只读）；不存在、打不开或被占用时返回 null */
async function openLegacyDB(name: string): Promise<IDBDatabase | null> {
    const opened = await openLegacyDBWithStatus(name);
    return 'db' in opened ? opened.db : null;
}

/** 打开指定 IndexedDB 数据库，区分「不存在」和「暂时打不开」 */
function openLegacyDBWithStatus(
    name: string,
): Promise<{ db: IDBDatabase } | { absent: true } | { error: unknown }> {
    return new Promise((resolve) => {
        let aborted = false;
        const req = indexedDB.open(name);

        req.onupgradeneeded = (event) => {
            if ((event as IDBVersionChangeEvent).oldVersion === 0) {
                aborted = true;
                req.transaction?.abort();
            }
        };

        req.onsuccess = () => {
            if (aborted) {
                try {
                    req.result.close();
                    indexedDB.deleteDatabase(name);
                } catch {
                    // 忽略
                }
                resolve({ absent: true });
                return;
            }
            resolve({ db: req.result });
        };

        // 数据库不存在时主动 abort 了升级事务，打开请求以 onerror 结束：按「不存在」处理
        req.onerror = () => resolve(aborted ? { absent: true } : { error: req.error });
        req.onblocked = () => resolve({ error: new Error('blocked') });
    });
}

/** 读取 object store 中的所有记录 */
function readAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) {
            resolve([]);
            return;
        }
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(req.result ?? []);
        req.onerror = () => reject(req.error);
    });
}

/** 从 object store 中批量获取指定键的记录（不存在的键为 undefined；读取出错时整体失败） */
function bulkGetFromStore<T>(
    db: IDBDatabase,
    storeName: string,
    keys: IDBValidKey[],
): Promise<(T | undefined)[]> {
    return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) {
            resolve([]);
            return;
        }
        if (keys.length === 0) {
            resolve([]);
            return;
        }

        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const results: (T | undefined)[] = [];
        // 等事务完成再返回：中途中止时，没读到的记录不能当成「不存在」，否则会导入残缺的歌单
        tx.oncomplete = () => resolve(results);
        tx.onabort = () => reject(tx.error ?? new Error('Legacy read transaction aborted'));
        // 单个请求出错会冒泡到这里，此时 tx.error 还没设置：取出错请求自己的 error
        tx.onerror = (event) =>
            reject((event.target as IDBRequest | null)?.error ?? new Error('Legacy read failed'));
        for (let i = 0; i < keys.length; i++) {
            const req = store.get(keys[i]);
            req.onsuccess = () => {
                results[i] = req.result;
            };
        }
    });
}

/** 从 userPerferenceDB 读取指定 key 的值 */
function readPrefValue<T>(db: IDBDatabase, key: string): Promise<T | null> {
    return new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(STORE_PREF)) {
            resolve(null);
            return;
        }
        const tx = db.transaction(STORE_PREF, 'readonly');
        const req = tx.objectStore(STORE_PREF).get(key);
        req.onsuccess = () => resolve(req.result?.value ?? null);
        req.onerror = () => reject(req.error);
    });
}

/**
 * 清洗旧版 IMusicItem：移除内部字段、统一 id 为 string。
 * 返回 null 表示该记录无效应跳过。
 */
function sanitizeMusicItem(raw: any): IMusic.IMusicItem | null {
    if (!raw || !raw.platform || raw.id == null || !raw.title) {
        return null;
    }

    // 浅拷贝并移除 Dexie 内部字段
    const { $$ref: _, $$localPath: __, ...item } = raw;

    // 统一 id 为 string
    item.id = String(item.id);

    return item as IMusic.IMusicItem;
}

function getLegacyDownloadData(item: IMusic.IMusicItem): IMediaMeta['downloadData'] | null {
    const downloadData = (item as any).$?.downloadData;
    if (!downloadData?.path || !downloadData?.quality) {
        return null;
    }
    return {
        path: downloadData.path,
        quality: downloadData.quality,
    };
}

// ─── 执行迁移 ───

/**
 * 执行完整迁移流程。
 *
 * 1. 读取旧版 musicSheetDB 的歌单 + 歌曲
 * 2. 组装 IBackupData JSON → 写入临时文件 → 调用 backup.restoreFromFile → 删除临时文件
 * 3. 迁移星标歌单（通过 playlistManager.starPlaylist IPC）
 * 4. 迁移播放队列（通过 playQueueBridge.set）
 * 5. 迁移最近播放（通过 asyncKV）
 */
export async function executeMigration(): Promise<MigrationResult> {
    // 延迟导入避免循环依赖
    const { default: backup } = await import('@infra/backup/renderer');
    const { default: mediaMeta } = await import('@infra/mediaMeta/renderer');
    const { default: playlistManager, playQueueBridge } = await import('@infra/playlist/renderer');
    const { default: fsUtil } = await import('@infra/fsUtil/renderer');

    /**
     * 是否已开始导入歌单。导入是唯一不能重复执行的一步（重复会出重复歌单），之前的失败
     * （读旧库等）可以下次启动重试；其余步骤都是覆盖写入，重试无害。
     */
    let writeStarted = false;
    try {
        // ── 1. 读取歌单数据 ──

        const opened = await openLegacyDBWithStatus(LEGACY_MUSIC_SHEET_DB);
        if ('absent' in opened) {
            return { success: true, sheetsImported: 0, songsImported: 0 };
        }
        if ('error' in opened) {
            return {
                success: false,
                retryable: true,
                sheetsImported: 0,
                songsImported: 0,
                error: opened.error instanceof Error ? opened.error.message : String(opened.error),
            };
        }
        const musicDB = opened.db;

        const backupSheets: IBackupPlaylist[] = [];
        const musicPool = new Map<string, IMusic.IMusicItem>();
        let totalSongs = 0;

        try {
            const sheets: any[] = await readAllFromStore(musicDB, STORE_SHEETS);

            // 收集所有歌曲引用，去重
            const allMusicKeys = new Map<string, IDBValidKey>();
            for (const sheet of sheets) {
                const musicList: any[] = sheet.musicList ?? [];
                for (const ref of musicList) {
                    if (ref?.platform != null && ref?.id != null) {
                        const key = compositeKey(String(ref.platform), String(ref.id));
                        if (!allMusicKeys.has(key)) {
                            allMusicKeys.set(key, [ref.platform, ref.id]);
                        }
                    }
                }
            }

            // 批量拉取完整歌曲数据
            const musicKeys = Array.from(allMusicKeys.values());
            const allMusicItems = await bulkGetFromStore<any>(musicDB, STORE_MUSIC, musicKeys);
            for (const raw of allMusicItems) {
                const item = sanitizeMusicItem(raw);
                if (item) {
                    musicPool.set(compositeKey(item.platform, String(item.id)), item);
                }
            }

            // 组装 IBackupPlaylist[]
            for (const sheet of sheets) {
                const musicList: IMusic.IMusicItem[] = [];
                // 同一首在旧歌单里出现多次时只保留第一次（导入时也只会留一行），再整体反转
                const seen = new Set<string>();
                for (const ref of sheet.musicList ?? []) {
                    if (ref?.platform == null || ref?.id == null) continue;
                    const refKey = compositeKey(String(ref.platform), String(ref.id));
                    if (seen.has(refKey)) continue;
                    seen.add(refKey);
                    const item = musicPool.get(refKey);
                    if (item) {
                        musicList.push(item);
                    } else {
                        console.warn(
                            `[LegacyMigration] Song not found in pool: ${ref.platform}@${ref.id}`,
                        );
                    }
                }

                backupSheets.push({
                    id: sheet.id ?? '',
                    title: sheet.title ?? '',
                    // 旧版按加入顺序存（旧 → 新），新版歌单是新 → 旧；导入时追加在末尾，先反转
                    musicList: musicList.reverse(),
                });
                totalSongs += musicList.length;
            }
        } finally {
            musicDB.close();
        }

        // ── 2. 通过临时文件导入歌单 ──

        if (backupSheets.length > 0) {
            const backupData: IBackupData = {
                version: 1,
                createdAt: Date.now(),
                musicSheets: backupSheets,
            };

            const tempPath = `${globalContext.appPath.temp}/legacy_migration_${Date.now()}.json`;

            try {
                await fsUtil.writeFile(tempPath, JSON.stringify(backupData), {
                    encoding: 'utf-8',
                });
                // 临时文件已写好，从这里开始可能已写入部分歌单：失败也不再重试
                writeStarted = true;
                const restored = await backup.restoreFromFile(tempPath, 'append');
                if (!restored.success) {
                    throw new Error(restored.error ?? 'Failed to restore legacy playlists');
                }
            } finally {
                // 无论成功失败均删除临时文件
                try {
                    await fsUtil.rimraf(tempPath);
                } catch {
                    // 忽略清理失败
                }
            }
        }

        // ── 3. 恢复下载信息 ──
        try {
            const downloadedItems: Array<{
                item: IMusic.IMusicItem;
                downloadData: NonNullable<IMediaMeta['downloadData']>;
            }> = [];
            for (const item of musicPool.values()) {
                const downloadData = getLegacyDownloadData(item);
                if (downloadData) {
                    downloadedItems.push({ item, downloadData });
                }
            }

            if (downloadedItems.length > 0) {
                for (const { item, downloadData } of downloadedItems) {
                    await mediaMeta.setMeta(item.platform, String(item.id), {
                        downloadData,
                    });
                }

                playlistManager.addMusicToPlaylist(
                    downloadedItems.map(({ item }) => item),
                    DOWNLOADED_PLAYLIST_ID,
                );
            }
        } catch (e) {
            console.error('[LegacyMigration] Failed to restore download data:', e);
        }

        // ── 4. 迁移星标歌单、播放队列、最近播放 ──

        const prefDB = await openLegacyDB(LEGACY_USER_PREF_DB);
        if (prefDB) {
            try {
                // 星标歌单（旧版存储了完整 IPlaylistItem 对象）
                const starredPlaylists = await readPrefValue<IMusic.IPlaylistItem[]>(
                    prefDB,
                    'starredMusicSheets',
                );
                if (starredPlaylists?.length) {
                    for (const sheet of starredPlaylists) {
                        if (sheet?.platform && sheet?.id != null) {
                            try {
                                await playlistManager.starPlaylist({
                                    ...sheet,
                                    id: String(sheet.id),
                                } as IMusic.IPlaylistItem);
                            } catch {
                                // 单条失败不中断
                            }
                        }
                    }
                }

                // 播放队列
                const playList = await readPrefValue<IMusic.IMusicItem[]>(prefDB, 'playList');
                if (playList?.length) {
                    const cleanedPlayList = playList
                        .map(sanitizeMusicItem)
                        .filter((it): it is IMusic.IMusicItem => it !== null);
                    if (cleanedPlayList.length > 0) {
                        await playQueueBridge.set(cleanedPlayList);
                    }
                }

                // 最近播放
                const recentlyPlayList = await readPrefValue<IMusic.IMusicItem[]>(
                    prefDB,
                    'recentlyPlayList',
                );
                if (recentlyPlayList?.length) {
                    const cleanedRecent = recentlyPlayList
                        .map(sanitizeMusicItem)
                        .filter((it): it is IMusic.IMusicItem => it !== null);
                    if (cleanedRecent.length > 0) {
                        await asyncKV.set('recentlyPlayed', cleanedRecent);
                    }
                }
            } finally {
                prefDB.close();
            }
        }

        return {
            success: true,
            sheetsImported: backupSheets.length,
            songsImported: totalSongs,
        };
    } catch (e) {
        return {
            success: false,
            retryable: !writeStarted,
            sheetsImported: 0,
            songsImported: 0,
            error: e instanceof Error ? e.message : String(e),
        };
    }
}

// ─── 修正 1.0.0 迁移的歌单顺序 ───

/**
 * 1.0.0 迁移时歌单按旧版顺序（旧 → 新）追加，和新版的新 → 旧相反。
 * 以仍保留的旧版 musicSheetDB 为依据，把能对应上的歌单交给主进程修正：
 * 只动迁移时导入的那批行，且仅当它们的相对顺序和旧版完全一致（用户没手动排过）。
 *
 * @returns 是否全部处理完（旧数据或某个歌单读写失败时返回 false，下次启动再试；修正可重复执行）
 */
export async function fixMigratedPlaylistOrder(): Promise<boolean> {
    const { default: playlistManager } = await import('@infra/playlist/renderer');
    const { fixLegacyOrder, matchLegacySheets } =
        await import('@infra/playlist/renderer/legacyOrderFix');

    const opened = await openLegacyDBWithStatus(LEGACY_MUSIC_SHEET_DB);
    // 没有旧数据：没有需要修正的歌单
    if ('absent' in opened) return true;
    if ('error' in opened) {
        console.error('[LegacyMigration] Failed to open legacy DB:', opened.error);
        return false;
    }

    let legacySheets: any[];
    try {
        legacySheets = await readAllFromStore<any>(opened.db, STORE_SHEETS);
    } catch (e) {
        console.error('[LegacyMigration] Failed to read legacy sheets:', e);
        return false;
    } finally {
        opened.db.close();
    }

    const matches = matchLegacySheets(
        legacySheets,
        playlistManager.getAllPlaylists(),
        DEFAULT_FAVORITE_PLAYLIST_ID,
    );
    const entries = [...matches].map(([playlistId, sheet]) => ({
        playlistId,
        legacyKeys: (sheet.musicList ?? [])
            .filter((ref: any) => ref?.platform != null && ref?.id != null)
            .map((ref: any) => ({ platform: String(ref.platform), id: String(ref.id) })),
    }));
    if (!entries.length) return true;
    try {
        await fixLegacyOrder(entries);
        return true;
    } catch (e) {
        console.error('[LegacyMigration] Failed to fix playlist order:', e);
        return false;
    }
}

// ─── 入口 ───

/**
 * 启动后检测旧版数据并弹窗引导迁移。
 * 由 postBootstrap 调用，不阻塞 UI。
 */
export async function checkLegacyMigration(): Promise<void> {
    // 已完成过迁移（无论选择导入或跳过），不再检测；1.0.0 迁移的歌单顺序修正一次
    if (isMigrationCompleted()) {
        await fixOrderOnce(fixMigratedPlaylistOrder);
        return;
    }

    try {
        const result = await detectLegacyData();
        if (!result) {
            // 无旧数据，静默标记完成
            markMigrationCompleted();
            return;
        }

        // 弹窗让用户确认
        showModal('LegacyMigrationModal', { detectResult: result });
    } catch (e) {
        console.error('[LegacyMigration] Detection failed:', e);
    }
}
