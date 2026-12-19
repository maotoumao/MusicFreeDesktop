/**
 * 启动后一次性低功耗巡检已下载文件是否仍存在：
 * - 延迟启动，避开应用初始化与首屏加载峰值
 * - 逐条 stat（不读文件内容），每批主动让出事件循环，降低磁盘与 CPU 占用
 * - 仅在路径明确不存在（ENOENT / ENOTDIR）或不再是文件时清理记录，权限/IO 异常跳过
 * - 清理前二次核对路径，避免误删巡检期间重新下载的新文件
 */
import fsp from 'fs/promises';
import delay from '@common/delay';

export interface IDownloadedRecord {
    platform: string;
    musicId: string;
    path: string;
}

export interface IVerifyDownloadedDeps {
    getAllDownloaded: () => IDownloadedRecord[];
    getDownloadData: (platform: string, musicId: string) => { path: string } | null;
    removeDownload: (platform: string, musicId: string) => Promise<void>;
    isFileMissing?: (filePath: string) => Promise<boolean>;
}

export interface IVerifyDownloadedOptions {
    /** 启动后延迟多久开始巡检（毫秒） */
    initialDelayMs?: number;
    /** 每检查多少条让出一次事件循环 */
    batchSize?: number;
    /** 批次间休眠时长（毫秒） */
    yieldDelayMs?: number;
}

const DEFAULT_INITIAL_DELAY_MS = 15_000;
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_YIELD_DELAY_MS = 50;

export async function defaultIsFileMissing(filePath: string): Promise<boolean> {
    try {
        const stat = await fsp.stat(filePath);
        return !stat.isFile();
    } catch (err: any) {
        return err?.code === 'ENOENT' || err?.code === 'ENOTDIR';
    }
}

export async function verifyDownloadedFiles(
    deps: IVerifyDownloadedDeps,
    isCancelled: () => boolean,
    options?: Pick<IVerifyDownloadedOptions, 'batchSize' | 'yieldDelayMs'>,
): Promise<number> {
    if (isCancelled()) return 0;

    const batchSize = options?.batchSize ?? DEFAULT_BATCH_SIZE;
    const yieldDelayMs = options?.yieldDelayMs ?? DEFAULT_YIELD_DELAY_MS;
    const checkMissing = deps.isFileMissing ?? defaultIsFileMissing;

    let items: IDownloadedRecord[];
    try {
        items = deps.getAllDownloaded();
    } catch {
        return 0;
    }

    let removed = 0;
    for (let i = 0; i < items.length; i++) {
        if (isCancelled()) break;

        if (i > 0 && i % batchSize === 0 && yieldDelayMs > 0) {
            await delay(yieldDelayMs);
            if (isCancelled()) break;
        }

        const item = items[i];
        let missing = false;
        try {
            missing = await checkMissing(item.path);
        } catch {
            continue;
        }

        if (!missing || isCancelled()) continue;

        try {
            const current = deps.getDownloadData(item.platform, item.musicId);
            if (!current || current.path !== item.path) continue;
            await deps.removeDownload(item.platform, item.musicId);
            removed++;
        } catch {
            // 单条清理失败跳过，继续检查剩余记录
        }
    }

    return removed;
}

/**
 * 调度一次性的后台巡检任务；返回取消函数供 dispose() 调用。
 */
export function scheduleVerifyDownloaded(
    deps: IVerifyDownloadedDeps,
    options?: IVerifyDownloadedOptions,
): () => void {
    let cancelled = false;
    const initialDelayMs = options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;

    const timer = setTimeout(() => {
        if (cancelled) return;
        verifyDownloadedFiles(deps, () => cancelled, options).catch((err) => {
            console.error('[DownloadManager] Verify downloaded files failed:', err);
        });
    }, initialDelayMs);
    timer.unref?.();

    return () => {
        cancelled = true;
        clearTimeout(timer);
    };
}
