/**
 * localMusic — 主进程层
 *
 * 职责：
 * - 扫描文件夹管理（增删改查）
 * - 扫描结果入库（扫描本身在子进程，见 libraryScanner.ts 和 ../worker/）
 * - IPC 注册（handle + broadcast）
 * - local_music → IMusicItem 转换（含 folder 字段，供渲染进程客户端聚合）
 * - 启动后 60s 空闲静默 rescan
 */

import { ipcMain, shell } from 'electron';
import { nanoid } from 'nanoid';
import path from 'path';
import type Database from 'better-sqlite3';
import type { IWindowManager } from '@appTypes/main/windowManager';
import type { IDatabaseProvider } from '@appTypes/infra/database';
import type { IAppConfigReader } from '@appTypes/infra/appConfig';
import type {
    IAudioFormat,
    ILocalMusicItem,
    IKnownFile,
    ILibraryPatch,
    IParsedFile,
    IRefreshedFile,
    IScanFolder,
    IScanProgress,
    IScanResult,
} from '@appTypes/infra/localMusic';
import type { IMediaMetaProvider } from '@appTypes/infra/mediaMeta';
import type { IAudioTagWriter } from '@appTypes/infra/audioTag';
import { LOCAL_PLUGIN_NAME, INTERNAL_SLIM_KEY } from '@common/constant';
import { pathToFileURL } from 'url';
import { createHash } from 'crypto';
import { IPC } from '../common/constant';
import LibraryScanner from './libraryScanner';

// ─── Prepared Statements ───

interface ILocalMusicQueries {
    getAllScanFolders: Database.Statement;
    insertScanFolder: Database.Statement;
    deleteScanFolder: Database.Statement;
    updateScanFolderLastScan: Database.Statement;

    upsertLocalMusic: Database.Statement;
    deleteLocalMusic: Database.Statement;
    deleteLocalMusicByScanFolder: Database.Statement;
    deleteLocalMusicByKey: Database.Statement;
    getFilePathByMusicKey: Database.Statement;
    getLocalMusicByScanFolder: Database.Statement;

    getAllMusic: Database.Statement;
    getMusicByPath: Database.Statement;

    /** 更新本地歌曲的标题/艺术家/专辑 */
    updateMusicMeta: Database.Statement;
    /** 只更新时长和编码列，不触碰用户编辑过的标签 */
    updateAudioInfo: Database.Statement;
}

/** 数据库行 → 编码参数；尚未解析（升级后未重新扫描）时为 undefined */
function toAudioFormat(row: ILocalMusicItem): IAudioFormat | undefined {
    if (!row.codec) return undefined;
    return {
        codec: row.codec,
        lossless: row.lossless === null ? undefined : row.lossless === 1,
        bitrate: row.bitrate ?? undefined,
        sampleRate: row.sampleRate ?? undefined,
        bitsPerSample: row.bitsPerSample ?? undefined,
        channels: row.channels ?? undefined,
    };
}

/** 编码参数 → 编码列；未识别出编码时 codec 存空字符串，避免每次扫描重复补录 */
function toAudioColumns(
    audio: IAudioFormat | undefined,
): Pick<
    ILocalMusicItem,
    'codec' | 'lossless' | 'bitrate' | 'sampleRate' | 'bitsPerSample' | 'channels'
> {
    return {
        codec: audio?.codec ?? '',
        lossless: audio?.lossless === undefined ? null : Number(audio.lossless),
        bitrate: audio?.bitrate ?? null,
        sampleRate: audio?.sampleRate ?? null,
        bitsPerSample: audio?.bitsPerSample ?? null,
        channels: audio?.channels ?? null,
    };
}

const MUSIC_COLUMNS = `
    file_path AS filePath, platform, music_id AS id, title, artist, album,
    duration, artwork, folder, file_size AS fileSize, file_mtime AS fileMtime,
    scan_folder_id AS scanFolderId, created_at AS createdAt,
    codec, lossless, bitrate, sample_rate AS sampleRate,
    bits_per_sample AS bitsPerSample, channels`;

function createQueries(db: Database.Database): ILocalMusicQueries {
    return {
        // ─── scan_folders ───
        getAllScanFolders: db.prepare(
            'SELECT id, folder_path AS folderPath, last_scan_at AS lastScanAt, created_at AS createdAt FROM scan_folders ORDER BY created_at ASC',
        ),
        insertScanFolder: db.prepare(
            'INSERT INTO scan_folders (id, folder_path, created_at) VALUES (@id, @folderPath, @createdAt)',
        ),
        deleteScanFolder: db.prepare('DELETE FROM scan_folders WHERE id = ?'),
        updateScanFolderLastScan: db.prepare(
            'UPDATE scan_folders SET last_scan_at = @lastScanAt WHERE id = @id',
        ),

        // ─── local_music CRUD ───
        upsertLocalMusic: db.prepare(`
            INSERT INTO local_music
                (file_path, platform, music_id, title, artist, album, duration, artwork,
                 folder, file_size, file_mtime, scan_folder_id, created_at,
                 codec, lossless, bitrate, sample_rate, bits_per_sample, channels)
            VALUES
                (@filePath, @platform, @id, @title, @artist, @album, @duration, @artwork,
                 @folder, @fileSize, @fileMtime, @scanFolderId, @createdAt,
                 @codec, @lossless, @bitrate, @sampleRate, @bitsPerSample, @channels)
            ON CONFLICT(file_path) DO UPDATE SET
                platform = excluded.platform,
                music_id = excluded.music_id,
                title = excluded.title,
                artist = excluded.artist,
                album = excluded.album,
                duration = excluded.duration,
                artwork = COALESCE(excluded.artwork, artwork),
                folder = excluded.folder,
                file_size = excluded.file_size,
                file_mtime = excluded.file_mtime,
                scan_folder_id = excluded.scan_folder_id,
                codec = excluded.codec,
                lossless = excluded.lossless,
                bitrate = excluded.bitrate,
                sample_rate = excluded.sample_rate,
                bits_per_sample = excluded.bits_per_sample,
                channels = excluded.channels
        `),
        deleteLocalMusic: db.prepare('DELETE FROM local_music WHERE file_path = ?'),
        deleteLocalMusicByScanFolder: db.prepare(
            'DELETE FROM local_music WHERE scan_folder_id = ?',
        ),
        deleteLocalMusicByKey: db.prepare(
            'DELETE FROM local_music WHERE platform = ? AND music_id = ?',
        ),
        getFilePathByMusicKey: db.prepare(
            'SELECT file_path AS filePath FROM local_music WHERE platform = ? AND music_id = ?',
        ),
        getLocalMusicByScanFolder: db.prepare(
            'SELECT file_path, file_size, file_mtime, codec FROM local_music WHERE scan_folder_id = ?',
        ),

        // ─── 全量查歌曲列表 ───
        getAllMusic: db.prepare(`SELECT ${MUSIC_COLUMNS} FROM local_music ORDER BY title`),
        getMusicByPath: db.prepare(`SELECT ${MUSIC_COLUMNS} FROM local_music WHERE file_path = ?`),

        // ─── 更新元数据 ───
        updateMusicMeta: db.prepare(`
            UPDATE local_music SET title = @title, artist = @artist, album = @album
            WHERE file_path = @filePath
        `),
        updateAudioInfo: db.prepare(`
            UPDATE local_music SET duration = COALESCE(@duration, duration), file_mtime = @fileMtime,
                codec = @codec, lossless = @lossless, bitrate = @bitrate,
                sample_rate = @sampleRate, bits_per_sample = @bitsPerSample, channels = @channels
            WHERE file_path = @filePath
        `),
    };
}

// ─── LocalMusicManager ───

class LocalMusicManager {
    private isSetup = false;
    private db!: IDatabaseProvider;
    private windowManager!: IWindowManager;
    private appConfig!: IAppConfigReader;
    private mediaMeta!: IMediaMetaProvider;
    private audioTag!: IAudioTagWriter;
    private queries!: ILocalMusicQueries;
    private scanner!: LibraryScanner;
    private idleRescanTimer: ReturnType<typeof setTimeout> | undefined;

    public setup(deps: {
        db: IDatabaseProvider;
        windowManager: IWindowManager;
        appConfig: IAppConfigReader;
        mediaMeta: IMediaMetaProvider;
        audioTag: IAudioTagWriter;
    }) {
        if (this.isSetup) return;
        this.db = deps.db;
        this.windowManager = deps.windowManager;
        this.appConfig = deps.appConfig;
        this.mediaMeta = deps.mediaMeta;
        this.audioTag = deps.audioTag;

        const db = deps.db.getDatabase();
        this.queries = createQueries(db);
        this.scanner = new LibraryScanner({
            createRequest: (folder) => ({
                folderPath: folder.folderPath,
                excludedPaths: this.appConfig.getConfigByKey('localMusic.excludedPaths') ?? [],
                known: this.getKnownFiles(folder.id),
            }),
            commitBatch: (folder, { parsed, refreshed }) =>
                this.commitFiles(folder.id, parsed, refreshed),
            commitDone: (folder, { removed }) => {
                this.removeFiles(removed);
                this.queries.updateScanFolderLastScan.run({
                    id: folder.id,
                    lastScanAt: Date.now(),
                });
            },
            onProgress: (progress) => this.broadcastProgress(progress),
        });

        this.registerIpcHandlers();

        // 启动后 60s 空闲静默 rescan
        this.idleRescanTimer = setTimeout(() => {
            this.idleRescan();
        }, 60_000);

        this.isSetup = true;
    }

    public dispose() {
        clearTimeout(this.idleRescanTimer);
        this.scanner?.cancel();
    }

    private registerIpcHandlers() {
        // ─── 扫描文件夹管理 ───

        ipcMain.handle(IPC.GET_SCAN_FOLDERS, (): IScanFolder[] => {
            return this.queries.getAllScanFolders.all() as IScanFolder[];
        });

        ipcMain.handle(
            IPC.SYNC_SCAN_FOLDERS,
            async (_evt, folderPaths: string[]): Promise<IScanResult> => {
                // 1. 规范化输入路径，并以 lowercase 作为比较键（Windows 不区分大小写）
                const inputNormalized = folderPaths.map((fp) => path.normalize(fp));
                const inputSet = new Map(inputNormalized.map((fp) => [fp.toLowerCase(), fp]));

                // 2. 读取 DB 当前状态
                const dbFolders = this.queries.getAllScanFolders.all() as IScanFolder[];
                const dbMap = new Map(
                    dbFolders.map((f) => [path.normalize(f.folderPath).toLowerCase(), f]),
                );

                // 3. 计算 diff
                const toAdd: string[] = [];
                for (const [key, fp] of inputSet) {
                    if (!dbMap.has(key)) {
                        toAdd.push(fp);
                    }
                }
                const toRemove: IScanFolder[] = [];
                for (const [key, folder] of dbMap) {
                    if (!inputSet.has(key)) {
                        toRemove.push(folder);
                    }
                }

                // 4. 原子提交 DB 增删
                const db = this.db.getDatabase();

                // 用户已经自己扫过（可能又停止了），不再自动扫描
                clearTimeout(this.idleRescanTimer);
                // 移除文件夹时先停掉扫描，避免它的歌曲又被写回来
                if (toRemove.length > 0) this.scanner.cancel();
                const removedPaths = toRemove.flatMap((folder) =>
                    this.getKnownFiles(folder.id).map((file) => file.filePath),
                );

                db.transaction(() => {
                    for (const folder of toRemove) {
                        this.queries.deleteLocalMusicByScanFolder.run(folder.id);
                        this.queries.deleteScanFolder.run(folder.id);
                    }
                    for (const fp of toAdd) {
                        this.queries.insertScanFolder.run({
                            id: nanoid(),
                            folderPath: fp,
                            createdAt: Date.now(),
                        });
                    }
                })();
                if (removedPaths.length > 0) {
                    this.broadcastPatch({ upserts: [], removed: removedPaths });
                }

                // 5. 扫描全部最终文件夹（新增 + 保留）
                return this.scanner.start(
                    this.queries.getAllScanFolders.all() as IScanFolder[],
                    false,
                );
            },
        );

        ipcMain.handle(IPC.CANCEL_SCAN, () => this.scanner.cancel());

        // ─── 获取全量 IMusicItem[]（Preload 缓存用） ───

        ipcMain.handle(IPC.GET_ALL_MUSIC_ITEMS, (): IMusic.IMusicItem[] => {
            const rows = this.queries.getAllMusic.all() as ILocalMusicItem[];
            return this.toMusicItems(rows);
        });

        ipcMain.handle(
            IPC.DELETE_ITEMS,
            async (_evt, musicBases: IMedia.IMediaBase[]): Promise<void> => {
                // 1. 查找对应的文件路径并移至回收站
                const removed: string[] = [];
                for (const base of musicBases) {
                    const rows = this.queries.getFilePathByMusicKey.all(
                        base.platform,
                        String(base.id),
                    ) as Array<{ filePath: string }>;
                    // 同一首歌有多个文件时，下面会删掉全部记录
                    removed.push(...rows.map((row) => row.filePath));
                    if (rows[0]) {
                        try {
                            await shell.trashItem(rows[0].filePath);
                        } catch {
                            // 文件可能已不存在，忽略
                        }
                    }
                }

                // 2. 删除 DB 记录
                const db = this.db.getDatabase();
                db.transaction(() => {
                    for (const base of musicBases) {
                        this.queries.deleteLocalMusicByKey.run(base.platform, String(base.id));
                    }
                })();

                this.broadcastPatch({ upserts: [], removed });
            },
        );

        // ─── 更新本地歌曲元数据 ───
        ipcMain.handle(
            IPC.UPDATE_MUSIC_ITEM,
            async (
                _evt,
                filePath: string,
                meta: { title: string; artist: string; album: string },
            ): Promise<{ fileTagWritten: boolean }> => {
                // 1. 写入文件标签（支持格式才实际写入）
                let fileTagWritten = false;
                if (this.audioTag.canWrite(filePath)) {
                    try {
                        await this.audioTag.write(filePath, meta);
                        fileTagWritten = true;
                    } catch {
                        // 文件写入失败不阻塞 DB 更新
                    }
                }

                // 2. 更新数据库
                this.queries.updateMusicMeta.run({
                    filePath,
                    title: meta.title,
                    artist: meta.artist,
                    album: meta.album,
                });

                this.broadcastPatch({ upserts: this.getMusicItems([filePath]), removed: [] });
                return { fileTagWritten };
            },
        );

        ipcMain.handle(IPC.CAN_WRITE_TAGS, (_evt, filePath: string) =>
            this.audioTag.canWrite(filePath),
        );
    }

    // ─── 扫描结果入库 ───

    private getKnownFiles(scanFolderId: string): IKnownFile[] {
        const rows = this.queries.getLocalMusicByScanFolder.all(scanFolderId) as Array<{
            file_path: string;
            file_size: number | null;
            file_mtime: number | null;
            codec: string | null;
        }>;
        return rows.map((row) => ({
            filePath: row.file_path,
            size: row.file_size,
            mtime: row.file_mtime,
            hasFormat: row.codec !== null,
        }));
    }

    private commitFiles(scanFolderId: string, parsed: IParsedFile[], refreshed: IRefreshedFile[]) {
        if (parsed.length === 0 && refreshed.length === 0) return;

        this.db.getDatabase().transaction(() => {
            for (const file of parsed) {
                // 下载的歌沿用原来的 platform 和 id，其余按路径生成
                const linked = this.mediaMeta.getMetaByDownloadPath(file.filePath);
                const { dir, name } = path.parse(file.filePath);
                this.queries.upsertLocalMusic.run({
                    filePath: file.filePath,
                    platform: linked?.platform ?? LOCAL_PLUGIN_NAME,
                    id: linked?.musicId ?? createHash('md5').update(file.filePath).digest('hex'),
                    title: file.title ?? name,
                    artist: file.artist ?? '',
                    album: file.album ?? '',
                    duration: file.duration ?? null,
                    artwork: null,
                    folder: dir,
                    fileSize: file.size,
                    fileMtime: file.mtime,
                    scanFolderId,
                    createdAt: Date.now(),
                    ...toAudioColumns(file.audio),
                    // codec 留空表示时长还没补，中途停止后下次扫描会接着补
                    ...(file.needsDuration && { codec: null }),
                });
            }
            for (const file of refreshed) {
                this.queries.updateAudioInfo.run({
                    filePath: file.filePath,
                    duration: file.duration ?? null,
                    fileMtime: file.mtime,
                    ...toAudioColumns(file.audio),
                });
            }
        })();

        this.broadcastPatch({
            upserts: this.getMusicItems([...parsed, ...refreshed].map((file) => file.filePath)),
            removed: [],
        });
    }

    private removeFiles(filePaths: string[]) {
        if (filePaths.length === 0) return;
        this.db.getDatabase().transaction(() => {
            for (const filePath of filePaths) this.queries.deleteLocalMusic.run(filePath);
        })();
        this.broadcastPatch({ upserts: [], removed: filePaths });
    }

    // ─── local_music → IMusicItem 转换 ───

    /** 已不在库里的路径会被跳过 */
    private getMusicItems(filePaths: string[]): IMusic.IMusicItem[] {
        const rows = filePaths.map((filePath) => this.queries.getMusicByPath.get(filePath));
        return this.toMusicItems(rows.filter(Boolean) as ILocalMusicItem[]);
    }

    private toMusicItems(rows: ILocalMusicItem[]): IMusic.IMusicItem[] {
        return rows.map((row) => this.toMusicItem(row));
    }

    /**
     * 将 local_music 行转为 IMusicItem。
     *
     * - 纯本地歌（platform = '本地'）→ url = file://path，不设 $slim
     * - App 下载的歌 → $slim: true 保护已有 raw，不写 url
     */
    private toMusicItem(row: ILocalMusicItem): IMusic.IMusicItem {
        if (row.platform === LOCAL_PLUGIN_NAME) {
            return {
                platform: row.platform,
                id: row.id,
                title: row.title,
                artist: row.artist,
                album: row.album,
                duration: row.duration ?? undefined,
                artwork: row.artwork ?? undefined,
                url: pathToFileURL(row.filePath).toString(),
                localPath: row.filePath,
                folder: row.folder,
                fileSize: row.fileSize,
                audioFormat: toAudioFormat(row),
            } as IMusic.IMusicItem;
        }
        return {
            platform: row.platform,
            id: row.id,
            title: row.title,
            artist: row.artist,
            album: row.album,
            duration: row.duration ?? undefined,
            artwork: row.artwork ?? undefined,
            [INTERNAL_SLIM_KEY]: true,
            folder: row.folder,
            localPath: row.filePath,
            fileSize: row.fileSize,
            audioFormat: toAudioFormat(row),
        } as IMusic.IMusicItem;
    }

    private broadcastProgress(progress: IScanProgress) {
        this.windowManager.broadcast(IPC.SCAN_PROGRESS, progress);
    }

    private broadcastPatch(patch: ILibraryPatch) {
        this.windowManager.broadcast(IPC.LIBRARY_CHANGED, patch);
    }

    /**
     * 空闲 rescan：启动后 60s 扫描所有文件夹。
     */
    private idleRescan() {
        const folders = this.queries.getAllScanFolders.all() as IScanFolder[];
        if (folders.length === 0) return;
        this.scanner.start(folders, true).catch(() => {
            /* 静默扫描失败不影响正常使用 */
        });
    }
}

const localMusic = new LocalMusicManager();
export default localMusic;
