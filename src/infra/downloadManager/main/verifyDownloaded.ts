/**
 * 启动后一次性低功耗巡检已下载文件是否仍存在：
 * - 延迟启动，避开应用初始化与首屏加载峰值
 * - 逐条 stat（不读文件内容），每批主动让出事件循环，降低磁盘与 CPU 占用
 * - 只在「所在目录还在、文件不在」时算失效：外接盘 / 网络盘没挂上、目录被改名时整个目录都不在，不清
 * - 一个目录里的记录全部失效且不少于 MIN_BULK_MISSING 条时，这个目录不清：
 *   固定挂载点没挂上时是空目录（如 Linux fstab 的 /mnt/music），宁可留着
 * - 清理前二次核对路径，避免误删巡检期间重新下载的新文件
 */
import fsp from 'fs/promises';
import path from 'path';
import delay from '@common/delay';

export interface IDownloadedRecord {
    platform: string;
    musicId: string;
    path: string;
}

/** 清理下载记录；巡检固定传 deleteFile = false（文件已不在，只清记录） */
export type IRemoveDownload = (
    platform: string,
    musicId: string,
    deleteFile: boolean,
) => Promise<void>;

/** 下载记录的读取（即 mediaMeta） */
export interface IDownloadedSource {
    getAllDownloaded(): IDownloadedRecord[];
    getDownloadData(platform: string, musicId: string): { path: string } | null;
}

/** 一个下载文件的状态：在 / 确认不在 / 判断不了（目录不在、权限、IO 错误） */
export type IFileState = 'present' | 'missing' | 'unknown';

export interface IVerifyDownloadedOptions {
    /** 启动后延迟多久开始巡检（毫秒） */
    initialDelayMs?: number;
    /** 每检查多少条让出一次事件循环 */
    batchSize?: number;
    /** 批次间休眠时长（毫秒） */
    yieldDelayMs?: number;
    /** 查文件状态（测试替换）；同一次巡检共用 dirCache */
    fileState?: (filePath: string, dirCache: Map<string, Promise<boolean>>) => Promise<IFileState>;
}

const DEFAULT_INITIAL_DELAY_MS = 15_000;
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_YIELD_DELAY_MS = 50;
/** 一个目录里的记录全部失效、且达到这么多条时，这个目录不清 */
const MIN_BULK_MISSING = 10;

async function isDirectory(dir: string): Promise<boolean> {
    try {
        return (await fsp.stat(dir)).isDirectory();
    } catch {
        return false;
    }
}

/** 文件在不在；不在时再看所在目录，目录也不在（盘没挂上、目录改名）就判断不了 */
export async function defaultFileState(
    filePath: string,
    dirCache: Map<string, Promise<boolean>>,
): Promise<IFileState> {
    try {
        return (await fsp.stat(filePath)).isFile() ? 'present' : 'missing';
    } catch (err: any) {
        if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') return 'unknown';
    }
    const dir = path.dirname(filePath);
    let dirOk = dirCache.get(dir);
    if (!dirOk) {
        dirOk = isDirectory(dir);
        dirCache.set(dir, dirOk);
    }
    return (await dirOk) ? 'missing' : 'unknown';
}

export async function verifyDownloadedFiles(
    source: IDownloadedSource,
    removeDownload: IRemoveDownload,
    isCancelled: () => boolean,
    options?: IVerifyDownloadedOptions,
): Promise<number> {
    if (isCancelled()) return 0;

    const batchSize = options?.batchSize ?? DEFAULT_BATCH_SIZE;
    const yieldDelayMs = options?.yieldDelayMs ?? DEFAULT_YIELD_DELAY_MS;
    const fileState = options?.fileState ?? defaultFileState;
    const dirCache = new Map<string, Promise<boolean>>();

    let items: IDownloadedRecord[];
    try {
        items = source.getAllDownloaded();
    } catch {
        return 0;
    }

    const missing: IDownloadedRecord[] = [];
    for (let i = 0; i < items.length; i++) {
        if (isCancelled()) return 0;
        if (i > 0 && i % batchSize === 0 && yieldDelayMs > 0) {
            await delay(yieldDelayMs);
            if (isCancelled()) return 0;
        }
        try {
            if ((await fileState(items[i].path, dirCache)) === 'missing') missing.push(items[i]);
        } catch {
            // 单条检查失败跳过
        }
    }

    // 每个目录的记录数与失效数，找出整个目录都失效的
    const perDir = new Map<string, { total: number; missing: number }>();
    for (const item of items) {
        const dir = path.dirname(item.path);
        const counts = perDir.get(dir) ?? { total: 0, missing: 0 };
        counts.total++;
        perDir.set(dir, counts);
    }
    for (const item of missing) perDir.get(path.dirname(item.path))!.missing++;
    const isBulkMissing = (dir: string) => {
        const c = perDir.get(dir)!;
        return c.missing === c.total && c.missing >= MIN_BULK_MISSING;
    };

    let removed = 0;
    for (const item of missing) {
        if (isCancelled()) break;
        if (isBulkMissing(path.dirname(item.path))) continue;
        try {
            const current = source.getDownloadData(item.platform, item.musicId);
            if (!current || current.path !== item.path) continue;
            await removeDownload(item.platform, item.musicId, false);
            removed++;
        } catch {
            // 单条清理失败跳过，继续清理剩余记录
        }
    }
    return removed;
}

/**
 * 调度一次性的后台巡检任务；返回取消函数供 dispose() 调用。
 */
export function scheduleVerifyDownloaded(
    source: IDownloadedSource,
    removeDownload: IRemoveDownload,
    options?: IVerifyDownloadedOptions,
): () => void {
    let cancelled = false;
    const timer = setTimeout(() => {
        if (cancelled) return;
        verifyDownloadedFiles(source, removeDownload, () => cancelled, options).catch((err) => {
            console.error('[DownloadManager] Verify downloaded files failed:', err);
        });
    }, options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS);
    timer.unref?.();

    return () => {
        cancelled = true;
        clearTimeout(timer);
    };
}
