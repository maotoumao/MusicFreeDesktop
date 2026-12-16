/**
 * downloadManager — 换用新的临时文件从头下载
 *
 * 重新解析出的音源与临时文件里已有的数据可能不是同一个文件（音质变了，或者来源从插件换成了条目自带的音源），
 * 接着用 Range 续传会把两个文件拼在一起。不按 URL 判断：带签名的链接每次都会变
 */
import fsp from 'fs/promises';
import { nanoid } from 'nanoid';
import type Database from 'better-sqlite3';
import type { IDownloadTask } from '@appTypes/infra/downloadManager';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { safeParse } from '@common/safeSerialize';

/**
 * 新解析的音源能否接着上一次的临时文件续传：音质相同，且（有上一次的音源时）来源相同。
 * 上一次的音源没有来源标记（旧版本暂停的任务）时按不同处理
 */
export function isSameSourceKind(
    previousSource: string | null | undefined,
    previousQuality: IMusic.IQualityKey,
    source: IGetMediaSourceResult,
): boolean {
    if (source.quality !== previousQuality) return false;
    if (!previousSource) return true;
    return safeParse<IGetMediaSourceResult>(previousSource)?.origin === source.origin;
}

export function restartTempFile(task: IDownloadTask, setTempPath: Database.Statement): void {
    const oldTempPath = task.tempPath;
    // 文件名与建任务时的临时文件等长（与重试一致）
    task.tempPath = `${task.filePath}.${nanoid(task.id.length)}.downloading`;
    task.downloadedBytes = 0;
    task.totalBytes = 0;
    setTempPath.run(task.tempPath, task.id);
    // 此时本任务没有在执行的下载，旧文件可以直接删；删不掉只会留下一个不再使用的文件
    if (oldTempPath) fsp.unlink(oldTempPath).catch(() => {});
}
