/**
 * 带缓冲的音频文件读取器。
 *
 * music-metadata 自带的文件读取每取一个字段就读一次磁盘，一首歌要几十次；这里合并成几次。
 * 对外长得像 Blob（只实现解析库用到的 size / type / slice），可以直接交给 parseBlob。
 * 不用 fs.openAsBlob：Electron 22（Win7 版）没有。
 */

import type { FileHandle } from 'fs/promises';
import path from 'path';

/** 开头这一段常驻内存：多数格式的标签和参数都在里面 */
const HEAD_SIZE = 64 * 1024;
/** 接着上次的位置读：多读一些，减少次数 */
const SEQUENTIAL_READ = 256 * 1024;
/** 跳到别处读：只为取几个字段，少读一些 */
const RANDOM_READ = 16 * 1024;

const EXT_MIME: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.aac': 'audio/mpeg', // 解析库里 ADTS 与 MP3 是同一个解析器
    '.mp4': 'audio/mp4',
    '.m4s': 'audio/mp4',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.oga': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.wma': 'audio/ms-wma',
    '.ape': 'audio/ape',
    '.webm': 'audio/webm',
    '.weba': 'audio/webm',
    '.mka': 'audio/webm',
};

class AudioFile {
    /** 供解析库选择解析器 */
    public type = '';
    private windowStart = 0;
    private window: Buffer;
    /** 补零区间：不读磁盘，直接给解析库全零数据 */
    private zeroRange: [number, number] | null = null;

    private constructor(
        private readonly handle: FileHandle,
        /** 可以改小，让解析库只看到文件的前半部分 */
        public size: number,
        private readonly head: Buffer,
    ) {
        this.window = head;
    }

    public static async create(handle: FileHandle): Promise<AudioFile> {
        const { size } = await handle.stat();
        const head = await readAt(handle, 0, Math.min(HEAD_SIZE, size));
        return new AudioFile(handle, size, head);
    }

    public setZeroRange(start: number, end: number) {
        this.zeroRange = [start, end];
    }

    /** 读取 [start, end)；超出文件末尾的部分不返回 */
    public async read(start: number, end: number): Promise<Buffer> {
        end = Math.min(end, this.size);
        if (start >= end) return Buffer.alloc(0);

        const zero = this.zeroRange;
        if (!zero || start >= zero[1] || end <= zero[0]) return this.readRaw(start, end);

        const out = Buffer.alloc(end - start);
        if (start < zero[0]) (await this.readRaw(start, zero[0])).copy(out, 0);
        if (end > zero[1]) (await this.readRaw(zero[1], end)).copy(out, zero[1] - start);
        return out;
    }

    /** 直接读一段，不经过缓冲（整块扫描、多点取样时用） */
    public readDirect(start: number, length: number): Promise<Buffer> {
        return readAt(this.handle, start, Math.max(0, Math.min(length, this.size - start)));
    }

    /** Blob.slice：解析库只会接着调用 arrayBuffer() */
    public slice(start: number, end: number) {
        return {
            size: end - start,
            arrayBuffer: async () => {
                const data = await this.read(start, end);
                return data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
            },
        };
    }

    private async readRaw(start: number, end: number): Promise<Buffer> {
        if (end <= this.head.length) return this.head.subarray(start, end);

        const windowEnd = this.windowStart + this.window.length;
        if (start >= this.windowStart && end <= windowEnd) {
            return this.window.subarray(start - this.windowStart, end - this.windowStart);
        }
        const isSequential = start >= this.windowStart && start <= windowEnd;
        const readAhead = isSequential ? SEQUENTIAL_READ : RANDOM_READ;
        const length = Math.min(Math.max(end - start, readAhead), this.size - start);
        this.window = await readAt(this.handle, start, length);
        this.windowStart = start;
        return this.window.subarray(0, end - start);
    }
}

async function readAt(handle: FileHandle, position: number, length: number): Promise<Buffer> {
    if (length <= 0) return Buffer.alloc(0);
    const buffer = Buffer.allocUnsafe(length);
    // 网络盘上一次可能读不满，读到够或文件结尾为止
    let filled = 0;
    while (filled < length) {
        const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
    }
    return buffer.subarray(0, filled);
}

const ascii = (data: Buffer, start: number, end: number) => data.toString('latin1', start, end);

/** ID3v2 的 28 位长度：每字节只用低 7 位 */
function readSyncsafe(data: Buffer, offset: number): number {
    return (
        ((data[offset] & 0x7f) << 21) |
        ((data[offset + 1] & 0x7f) << 14) |
        ((data[offset + 2] & 0x7f) << 7) |
        (data[offset + 3] & 0x7f)
    );
}

/** 开头的 ID3v2 标签占多少字节，没有则为 0 */
async function getId3v2Size(file: AudioFile): Promise<number> {
    const header = await file.read(0, 10);
    if (header.length < 10 || ascii(header, 0, 3) !== 'ID3') return 0;
    return 10 + readSyncsafe(header, 6) + (header[5] & 0x10 ? 10 : 0);
}

/**
 * MP3 标签里第一张封面的数据区间。
 * 解析库就算设了 skipCovers，也会把整个标签连同封面一起读出来。
 * 只处理最常见的写法，其他情况返回 null，照常读取。
 */
async function findArtworkRange(
    file: AudioFile,
    id3Size: number,
): Promise<[number, number] | null> {
    const header = await file.read(0, 10);
    const version = header[3];
    // 整体 unsync 或带扩展头时，帧的位置不能直接推算
    if ((version !== 3 && version !== 4) || header[5] & 0xc0) return null;

    for (let offset = 10; offset + 10 <= Math.min(id3Size, HEAD_SIZE);) {
        const frame = await file.read(offset, offset + 10);
        if (frame.length < 10) return null;
        const id = ascii(frame, 0, 4);
        if (!/^[A-Z][A-Z0-9]{3}$/.test(id)) return null;
        const length = version === 4 ? readSyncsafe(frame, 4) : frame.readUInt32BE(4);
        const end = offset + 10 + length;
        if (end > id3Size) return null;
        if (id === 'APIC') return [offset + 10, end];
        offset = end;
    }
    return null;
}

/** 按内容识别格式；认不出时按扩展名 */
async function detectMime(file: AudioFile, filePath: string, id3Size: number): Promise<string> {
    const byExt = EXT_MIME[path.extname(filePath).toLowerCase()] ?? '';
    const head = await file.read(0, 16);
    const magic = ascii(head, 0, 4);

    if (ascii(head, 4, 8) === 'ftyp') return 'audio/mp4';
    if (magic === 'OggS') return 'audio/ogg';
    if (magic === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return 'audio/wav';
    if (magic === 'MAC ') return 'audio/ape';
    if (head.length >= 4 && head.readUInt32BE(0) === 0x3026b275) return 'audio/ms-wma';
    if (head.length >= 4 && head.readUInt32BE(0) === 0x1a45dfa3) return 'audio/webm';

    // 去掉 ID3v2 标签后的开头
    const body = id3Size > 0 ? await file.read(id3Size, id3Size + 4) : head;
    if (ascii(body, 0, 4) === 'fLaC') return 'audio/flac';
    if (body.length >= 2 && body[0] === 0xff && (body[1] & 0xe0) === 0xe0) return 'audio/mpeg';
    return byExt;
}

export { AudioFile, detectMime, findArtworkRange, getId3v2Size };
