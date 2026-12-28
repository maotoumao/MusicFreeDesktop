/**
 * 扫描任务的调度：逐个文件夹交给子进程，全局同一时刻只有一个扫描在进行。
 *
 * 停止扫描就是结束子进程。已入库的歌保留，下次扫描按差异接着来，不需要另外记录进度。
 */

import path from 'path';
import { utilityProcess } from 'electron';
import type {
    IScanFolder,
    IScanProgress,
    IScanRequest,
    IScanResult,
    ScanEvent,
} from '@appTypes/infra/localMusic';
import logger from '@infra/logger/main';

type BatchEvent = Extract<ScanEvent, { type: 'batch' }>;
type DoneEvent = Extract<ScanEvent, { type: 'done' }>;

interface IScannerHost {
    createRequest(folder: IScanFolder): IScanRequest;
    commitBatch(folder: IScanFolder, batch: BatchEvent): void;
    commitDone(folder: IScanFolder, result: DoneEvent): void;
    onProgress(progress: IScanProgress): void;
}

interface ISession {
    folders: IScanFolder[];
    silent: boolean;
    cancelled: boolean;
    child: Electron.UtilityProcess | null;
    /** 最近一次的进度 */
    progress: IScanProgress;
    result: Promise<IScanResult>;
}

class LibraryScanner {
    private session: ISession | null = null;

    constructor(private readonly host: IScannerHost) {}

    /**
     * 扫描这些文件夹。正在扫描的文件夹没有变化时并入当前这次，否则停掉当前的重新开始
     * （已入库的会被跳过，不会重复解析）。
     */
    public start(folders: IScanFolder[], silent: boolean): Promise<IScanResult> {
        const current = this.session;
        if (current && isSameFolders(current.folders, folders)) {
            if (current.silent && !silent) {
                current.silent = false;
                // 自动扫描时页面没有显示进度，补发一次
                this.report(current, current.progress);
            }
            return current.result;
        }
        this.cancel();

        const session: ISession = {
            folders,
            silent,
            cancelled: false,
            child: null,
            progress: { phase: 'discovering', scanned: 0, total: 0 },
            result: Promise.resolve(null as never),
        };
        this.session = session;
        session.result = this.run(session);
        return session.result;
    }

    public cancel() {
        const session = this.session;
        if (!session) return;
        this.session = null;
        session.cancelled = true;
        session.child?.kill();
        this.host.onProgress({ phase: 'done', scanned: 0, total: 0 });
    }

    private report(session: ISession, progress: IScanProgress) {
        session.progress = progress;
        this.host.onProgress({ ...progress, silent: session.silent });
    }

    private async run(session: ISession): Promise<IScanResult> {
        const startTime = Date.now();
        const result: IScanResult = { added: 0, updated: 0, removed: 0, unchanged: 0, elapsed: 0 };
        // 前面的文件夹已经处理的数量，让进度跨文件夹累计
        const finished = { scanned: 0, total: 0 };
        let failure: unknown = null;

        this.report(session, session.progress);
        for (const folder of session.folders) {
            if (session.cancelled) break;
            let last = { scanned: 0, total: 0 };
            const onBatch = (batch: BatchEvent) => {
                last = batch.progress;
                this.host.commitBatch(folder, batch);
                this.report(session, {
                    phase: batch.progress.phase,
                    scanned: finished.scanned + last.scanned,
                    total: finished.total + last.total,
                });
            };
            try {
                // 子进程意外退出时重试一次：已入库的会跳过
                const done =
                    (await this.scanFolder(session, folder, onBatch)) ??
                    (await this.scanFolder(session, folder, onBatch));
                if (session.cancelled) break;
                if (!done) throw new Error('scan process exited unexpectedly');
                this.host.commitDone(folder, done);
                result.added += done.added;
                result.updated += done.updated;
                result.removed += done.removed.length;
                result.unchanged += done.unchanged;
            } catch (error) {
                // 一个文件夹出错不影响其他的
                logger.error('Scan local music failed', error);
                failure = error;
            }
            finished.scanned += last.scanned;
            finished.total += last.total;
        }

        result.elapsed = Date.now() - startTime;
        if (session.cancelled) return result;
        this.session = null;
        this.host.onProgress({ phase: 'done', scanned: 0, total: 0 });
        if (failure) throw failure;
        return result;
    }

    /** 扫描一个文件夹；停止扫描或子进程意外退出时返回 null */
    private scanFolder(
        session: ISession,
        folder: IScanFolder,
        onBatch: (batch: BatchEvent) => void,
    ): Promise<DoneEvent | null> {
        if (session.cancelled) return Promise.resolve(null);
        return new Promise((resolve, reject) => {
            const child = utilityProcess.fork(path.resolve(__dirname, 'localMusicWorker.js'), [], {
                serviceName: 'LocalMusicScanner',
                // 默认只有 4 个 I/O 线程，列目录、取文件信息的并发会被卡住
                env: { ...process.env, UV_THREADPOOL_SIZE: '16' },
            });
            session.child = child;
            const finish = (settle: () => void) => {
                if (session.child === child) session.child = null;
                child.kill();
                settle();
            };

            child.once('spawn', () => {
                // 还没启动好就停止了，那时 kill 不起作用
                if (session.cancelled) child.kill();
                else child.postMessage(this.host.createRequest(folder));
            });
            child.on('message', (event: ScanEvent) => {
                // 停止后，已经在路上的结果不再入库
                if (session.cancelled) return;
                try {
                    if (event.type === 'batch') onBatch(event);
                    else if (event.type === 'done') finish(() => resolve(event));
                    else finish(() => reject(new Error(event.message)));
                } catch (error) {
                    finish(() => reject(error));
                }
            });
            // 没人监听的话会在主进程里抛出来；后续由 exit 处理
            child.on('error', (type, location) => {
                logger.error('Local music scan process error', type, location);
            });
            child.once('exit', () => finish(() => resolve(null)));
        });
    }
}

function isSameFolders(a: IScanFolder[], b: IScanFolder[]): boolean {
    const ids = new Set(a.map((folder) => folder.id));
    return a.length === b.length && b.every((folder) => ids.has(folder.id));
}

export default LibraryScanner;
