/**
 * localMusic — 扫描子进程
 *
 * 一次扫描一个文件夹：边列目录、边比对、边解析，分批发回主进程。
 * 单独一个进程，解析占用的 CPU 不影响主进程；停止扫描就是结束这个进程。
 */

import type {
    IParsedFile,
    IRefreshedFile,
    IScanProgress,
    IScanRequest,
    ScanEvent,
} from '@appTypes/infra/localMusic';
import { parseAudioMeta } from '../common/parseAudioMeta';
import { discoverAudioFiles, type IFoundFile } from './discover';
import TaskPool from './taskPool';

const DISCOVER_CONCURRENCY = 16;
const PARSE_CONCURRENCY = 4;
/** 第一批尽快发出，让列表马上有内容 */
const FIRST_BATCH_MS = 100;
const BATCH_MS = 250;
const MAX_BATCH_SIZE = 500;

const post = (event: ScanEvent) => process.parentPort.postMessage(event);

/** 攒一批再发，避免每个文件都触发一次入库和界面刷新 */
class BatchSender {
    public readonly progress: Pick<IScanProgress, 'phase' | 'scanned' | 'total'> = {
        phase: 'discovering',
        scanned: 0,
        total: 0,
    };
    private parsed: IParsedFile[] = [];
    private refreshed: IRefreshedFile[] = [];
    private timer: ReturnType<typeof setTimeout> | null = null;
    private isFirst = true;

    public addParsed(file: IParsedFile) {
        this.parsed.push(file);
        this.schedule();
    }

    public addRefreshed(file: IRefreshedFile) {
        this.refreshed.push(file);
        this.schedule();
    }

    public schedule() {
        if (this.parsed.length + this.refreshed.length >= MAX_BATCH_SIZE) {
            this.flush();
        } else if (!this.timer) {
            this.timer = setTimeout(() => this.flush(), this.isFirst ? FIRST_BATCH_MS : BATCH_MS);
        }
    }

    public flush() {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        this.isFirst = false;
        post({
            type: 'batch',
            parsed: this.parsed,
            refreshed: this.refreshed,
            progress: { ...this.progress },
        });
        this.parsed = [];
        this.refreshed = [];
    }
}

async function scan({ folderPath, excludedPaths, known }: IScanRequest) {
    const sender = new BatchSender();
    const { progress } = sender;
    const parsePool = new TaskPool(PARSE_CONCURRENCY);
    const unseen = new Map(known.map((file) => [file.filePath, file]));
    /** 只需重算时长和编码参数的文件，等歌曲都入库后再处理 */
    const toRefresh: IFoundFile[] = [];
    let added = 0;
    let updated = 0;
    let unchanged = 0;

    const parse = async (file: IFoundFile) => {
        const meta = await parseAudioMeta(file.filePath, {
            skipCovers: true,
            skipLyrics: true,
            deferDuration: true,
        });
        // 文件被占用或没有权限：不动已有的数据，下次扫描再试
        if (meta.isUnreadable) {
            progress.scanned++;
            sender.schedule();
            return;
        }
        // 还要补时长的，补完才算处理完
        if (meta.needsDuration) toRefresh.push(file);
        else progress.scanned++;
        sender.addParsed({ ...file, ...meta });
    };

    const onFile = (file: IFoundFile) => {
        const old = unseen.get(file.filePath);
        unseen.delete(file.filePath);

        const isSameFile = old?.size === file.size && old.mtime === file.mtime;
        if (isSameFile && old.hasFormat) {
            unchanged++;
            return;
        }
        progress.total++;
        sender.schedule();
        if (isSameFile) {
            unchanged++;
            toRefresh.push(file);
            return;
        }
        if (old) updated++;
        else added++;
        parsePool.add(() => parse(file));
    };

    sender.schedule();
    const isGone = await discoverAudioFiles(
        folderPath,
        excludedPaths,
        new TaskPool(DISCOVER_CONCURRENCY),
        onFile,
    );
    progress.phase = 'parsing';
    await parsePool.idle();

    progress.phase = 'measuring';
    for (const file of toRefresh) {
        parsePool.add(async () => {
            const { duration, audio, isUnreadable } = await parseAudioMeta(file.filePath, {
                skipCovers: true,
                skipLyrics: true,
            });
            progress.scanned++;
            if (isUnreadable) sender.schedule();
            else sender.addRefreshed({ ...file, duration, audio });
        });
    }
    await parsePool.idle();

    sender.flush();
    const removed = [...unseen.keys()].filter(isGone);
    post({ type: 'done', removed, added, updated, unchanged });
}

process.parentPort.on('message', ({ data }: { data: IScanRequest }) => {
    scan(data).catch((error) => post({ type: 'error', message: String(error?.stack ?? error) }));
});
