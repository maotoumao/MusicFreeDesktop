/**
 * effectPack — 只读 zip（yauzl lazyEntries）
 *
 * 只按名字读出条目内容，不按条目名写文件系统（防 zip slip）。
 * 字节上限按实际读出的字节计，不信 zip 头里声明的大小。
 * 条目名自己解码（decodeStrings:false）：标了 UTF-8 的按 UTF-8；没标的先试 UTF-8，不合法再按 GBK
 * （Windows 中文系统打的包）。不做 yauzl 默认的反斜杠改斜杠，名字原样精确匹配。
 */
import iconv from 'iconv-lite';
import yauzl from 'yauzl';

/** zip 通用标志位：文件名为 UTF-8 */
const UTF8_FLAG = 0x800;
const utf8Strict = new TextDecoder('utf-8', { fatal: true });

/** 超出体量上限；scope 区分单个条目超限和整包解压总量超限 */
export class ZipLimitError extends Error {
    constructor(public readonly scope: 'entry' | 'total') {
        super(`zip ${scope} limit exceeded`);
    }
}

export interface IZipReader {
    /** 文件条目（不含目录），按解码后的条目名索引 */
    readonly entries: ReadonlyMap<string, yauzl.Entry>;
    /** 读出一个条目；超过 maxBytes 或累计超过总量上限时抛 ZipLimitError */
    read(name: string, maxBytes: number): Promise<Buffer>;
    close(): void;
}

/** 原始条目名字节 → 字符串 */
export function decodeEntryName(raw: Buffer, flags: number): string {
    if (flags & UTF8_FLAG) return raw.toString('utf-8');
    try {
        return utf8Strict.decode(raw);
    } catch {
        return iconv.decode(raw, 'gbk');
    }
}

function openFile(filePath: string): Promise<yauzl.ZipFile> {
    return new Promise((resolve, reject) => {
        const options = { lazyEntries: true, autoClose: false, decodeStrings: false };
        yauzl.open(filePath, options, (err, zipfile) => {
            if (err || !zipfile) reject(err ?? new Error('Failed to open zip'));
            else resolve(zipfile);
        });
    });
}

function collectEntries(zipfile: yauzl.ZipFile): Promise<Map<string, yauzl.Entry>> {
    return new Promise((resolve, reject) => {
        const entries = new Map<string, yauzl.Entry>();
        zipfile.on('error', reject);
        zipfile.on('entry', (entry: yauzl.Entry) => {
            const name = decodeEntryName(
                entry.fileName as unknown as Buffer,
                entry.generalPurposeBitFlag,
            );
            // 目录、含反斜杠或 NUL 的名字不收（manifest 里的引用只会是正斜杠相对路径）
            if (!name.endsWith('/') && !/[\\\0]/.test(name)) {
                // 同名条目有歧义：整包无效
                if (entries.has(name)) {
                    reject(new Error(`Duplicate entry: ${name}`));
                    return;
                }
                entries.set(name, entry);
            }
            zipfile.readEntry();
        });
        zipfile.on('end', () => resolve(entries));
        zipfile.readEntry();
    });
}

/**
 * 打开 zip 并列出条目。条目数超过 maxEntries 抛 ZipLimitError('total')；
 * 不是 zip / 损坏时抛普通 Error。
 */
export async function openZip(
    filePath: string,
    limits: { maxEntries: number; maxTotalBytes: number },
): Promise<IZipReader> {
    const zipfile = await openFile(filePath);
    if (zipfile.entryCount > limits.maxEntries) {
        zipfile.close();
        throw new ZipLimitError('total');
    }
    let entries: Map<string, yauzl.Entry>;
    try {
        entries = await collectEntries(zipfile);
    } catch (e) {
        zipfile.close();
        throw e;
    }
    let totalRead = 0;

    const read = (name: string, maxBytes: number): Promise<Buffer> =>
        new Promise((resolve, reject) => {
            const entry = entries.get(name);
            if (!entry) {
                reject(new Error(`Entry not found: ${name}`));
                return;
            }
            zipfile.openReadStream(entry, (err, stream) => {
                if (err || !stream) {
                    reject(err ?? new Error('Failed to open read stream'));
                    return;
                }
                const chunks: Buffer[] = [];
                let size = 0;
                let failed = false;
                const fail = (error: Error) => {
                    if (failed) return;
                    failed = true;
                    stream.destroy();
                    reject(error);
                };
                stream.on('data', (chunk: Buffer) => {
                    size += chunk.length;
                    totalRead += chunk.length;
                    // 整包超限优先：同一块同时越过两个上限时报 total（整包 tooLarge）
                    if (totalRead > limits.maxTotalBytes) fail(new ZipLimitError('total'));
                    else if (size > maxBytes) fail(new ZipLimitError('entry'));
                    else chunks.push(chunk);
                });
                stream.on('error', fail);
                stream.on('end', () => {
                    if (!failed) resolve(Buffer.concat(chunks));
                });
            });
        });

    return { entries, read, close: () => zipfile.close() };
}
