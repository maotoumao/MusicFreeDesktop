/**
 * effectPack — 写 zip（yazl）：导出音效包、把 APO 文本转成音效包
 */
import fsp from 'fs/promises';
import crypto from 'crypto';
import { createWriteStream } from 'fs';
import { ZipFile } from 'yazl';

export interface IZipSource {
    /** 包内路径 */
    name: string;
    /** 二选一：磁盘文件 / 文本内容 */
    path?: string;
    text?: string;
}

/**
 * 写到 destPath（先写唯一临时文件再改名，失败不留半个文件）。
 * 源文件读不到（如导出时 ir 被删）时 yazl 在 ZipFile 上发 error：转成 reject，不挂起、不抛未捕获异常
 */
export async function writeZip(destPath: string, sources: IZipSource[]): Promise<void> {
    const tmp = `${destPath}.tmp-${crypto.randomUUID()}`;
    const zip = new ZipFile();
    const out = createWriteStream(tmp);
    // 写流关闭（文件句柄已释放）之后才能可靠地删掉临时文件：打开可能晚于出错
    const closed = new Promise<void>((resolve) => out.once('close', () => resolve()));
    try {
        await new Promise<void>((resolve, reject) => {
            const fail = (err: Error) => {
                zip.outputStream.unpipe(out);
                out.destroy();
                reject(err);
            };
            zip.on('error', fail);
            zip.outputStream.on('error', fail);
            out.on('error', fail);
            closed.then(() => resolve());
            zip.outputStream.pipe(out);
            for (const source of sources) {
                if (source.path !== undefined) zip.addFile(source.path, source.name);
                else zip.addBuffer(Buffer.from(source.text ?? '', 'utf-8'), source.name);
            }
            zip.end();
        });
        await fsp.rename(tmp, destPath);
    } catch (e) {
        out.destroy();
        await closed;
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
    }
}
