/**
 * 音频时长计算。
 *
 * music-metadata 遇到文件头没写时长的 MP3 / AAC，会逐帧读完整个文件：100 MB 要十秒左右，
 * 而且只看前 3 帧就认定是固定码率，开头安静的歌时长会差几倍。这里整块读取、一次处理多帧，
 * 大文件只抽样。
 */

import type { AudioFile } from './audioFile';

interface IAudioDuration {
    /** 秒 */
    duration: number;
    /** 平均码率（bps） */
    bitrate?: number;
}

// ─── MP3 / ADTS 帧 ───

/** 帧头至少要这么多字节（ADTS 7 字节） */
const FRAME_HEADER_SIZE = 7;
const MPEG1_BITRATES = [
    [],
    [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // Layer III
    [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384], // Layer II
    [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // Layer I
];
const MPEG2_LOW_BITRATES = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const MPEG2_BITRATES = [
    [],
    MPEG2_LOW_BITRATES,
    MPEG2_LOW_BITRATES,
    [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
];
const MPEG_SAMPLE_RATES = [44100, 48000, 32000];
const ADTS_SAMPLE_RATES = [
    96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

interface IFrame {
    length: number;
    /** 秒 */
    duration: number;
    /** kbps；ADTS 帧长不固定，记 0 */
    bitrate: number;
    /** 同一条音轨里不变的部分，用来判断相邻两帧是不是同一条音轨 */
    kind: number;
}

/** 解析 offset 处的帧头；不是合法帧头时返回 null */
function readFrame(data: Buffer, offset: number): IFrame | null {
    if (data[offset] !== 0xff) return null;
    const b1 = data[offset + 1];
    const b2 = data[offset + 2];

    if ((b1 & 0xf6) === 0xf0) {
        const rateIndex = (b2 >> 2) & 0xf;
        const sampleRate = ADTS_SAMPLE_RATES[rateIndex];
        const length =
            ((data[offset + 3] & 3) << 11) | (data[offset + 4] << 3) | (data[offset + 5] >> 5);
        if (!sampleRate || length <= FRAME_HEADER_SIZE) return null;
        const blocks = (data[offset + 6] & 3) + 1;
        return { length, duration: (1024 * blocks) / sampleRate, bitrate: 0, kind: rateIndex };
    }

    if ((b1 & 0xe0) !== 0xe0) return null;
    const version = (b1 >> 3) & 3; // 0 = MPEG 2.5，2 = MPEG 2，3 = MPEG 1
    const layer = (b1 >> 1) & 3; // 1 = III，2 = II，3 = I
    const bitrateIndex = b2 >> 4;
    const rateIndex = (b2 >> 2) & 3;
    if (version === 1 || layer === 0 || rateIndex === 3) return null;
    if (bitrateIndex === 0 || bitrateIndex === 15) return null;

    const isMpeg1 = version === 3;
    const bitrate = (isMpeg1 ? MPEG1_BITRATES : MPEG2_BITRATES)[layer][bitrateIndex - 1];
    const sampleRate = MPEG_SAMPLE_RATES[rateIndex] / (isMpeg1 ? 1 : version === 2 ? 2 : 4);
    const samples = layer === 3 ? 384 : layer === 1 && !isMpeg1 ? 576 : 1152;
    const slotSize = layer === 3 ? 4 : 1;
    const padding = (b2 >> 1) & 1;
    const slots = Math.floor(((samples / 8) * bitrate * 1000) / sampleRate / slotSize) + padding;
    return {
        length: slots * slotSize,
        duration: samples / sampleRate,
        bitrate,
        kind: 0x100 | (version << 4) | (layer << 2) | rateIndex,
    };
}

/** offset 处是不是真的帧：后面紧跟着的两帧也要对得上（数据到头时至少一帧） */
function isRealFrame(data: Buffer, offset: number, frame: IFrame): boolean {
    let next = offset + frame.length;
    for (let i = 0; i < 2; i++) {
        if (next + FRAME_HEADER_SIZE > data.length) return i > 0;
        const following = readFrame(data, next);
        if (following?.kind !== frame.kind) return false;
        next += following.length;
    }
    return true;
}

/** 逐帧累加时长 */
class FrameCounter {
    public duration = 0;
    public bytes = 0;
    public readonly bitrates = new Set<number>();
    private kind = -1;

    /** 返回处理到的位置；剩下的不足一帧，要接上后面的数据再处理。片段之间不连续时传 isStart */
    public count(data: Buffer, isStart: boolean): number {
        let offset = 0;
        let synced = !isStart;
        while (offset + FRAME_HEADER_SIZE <= data.length) {
            const frame = readFrame(data, offset);
            const matches = frame !== null && (this.kind < 0 || frame.kind === this.kind);
            if (!matches || (!synced && !isRealFrame(data, offset, frame))) {
                synced = false;
                offset = data.indexOf(0xff, offset + 1);
                if (offset < 0) return data.length;
                continue;
            }
            synced = true;
            this.kind = frame.kind;
            this.duration += frame.duration;
            this.bytes += frame.length;
            this.bitrates.add(frame.bitrate);
            offset += frame.length;
        }
        return Math.min(offset, data.length);
    }
}

const PROBE_COUNT = 16;
const PROBE_SIZE = 8 * 1024;
/** 不超过这个大小就直接整个读完：顺序读这些数据，和跳着读十几处差不多快 */
const SMALL_FILE_SIZE = 8 * 1024 * 1024;
/** 码率不固定时，不超过这个大小就整个读完，时长准确 */
const FULL_READ_LIMIT = 32 * 1024 * 1024;
const FULL_READ_CHUNK = 1024 * 1024;
const SAMPLE_COUNT = 128;
const SAMPLE_SIZE = 16 * 1024;

/** 音频数据的范围：去掉开头的 ID3v2，以及末尾的 ID3v1 和 APE 标签 */
async function getMpegRange(file: AudioFile, id3Size: number): Promise<[number, number]> {
    let end = file.size;
    const id3v1 = await file.read(end - 128, end);
    if (id3v1.toString('latin1', 0, 3) === 'TAG') end -= 128;
    const ape = await file.read(end - 32, end);
    if (ape.length === 32 && ape.toString('latin1', 0, 8) === 'APETAGEX') {
        // 长度含尾部、不含头部；标志位最高位表示有头部
        end -= ape.readUInt32LE(12) + (ape[23] & 0x80 ? 32 : 0);
    }
    return [id3Size, Math.max(id3Size, end)];
}

/**
 * 计算没有写明时长的 MP3 / ADTS：
 * 固定码率的大文件按大小换算；其余不太大的逐帧累加；更大的均匀取样，误差一般在 1.5% 以内。
 */
async function measureMpeg(file: AudioFile, id3Size: number): Promise<IAudioDuration | null> {
    const [start, end] = await getMpegRange(file, id3Size);
    const total = end - start;

    const sample = async (count: number, size: number) => {
        const counter = new FrameCounter();
        for (let i = 0; i < count; i++) {
            const position = start + Math.floor(((total - size) * i) / (count - 1));
            counter.count(await file.readDirect(position, size), true);
        }
        return counter;
    };
    const estimate = ({ duration, bytes }: FrameCounter): IAudioDuration | null =>
        bytes > 0
            ? { duration: (duration / bytes) * total, bitrate: (bytes * 8) / duration }
            : null;

    if (total > SMALL_FILE_SIZE) {
        const probe = await sample(PROBE_COUNT, PROBE_SIZE);
        if (probe.bitrates.size === 1 && !probe.bitrates.has(0)) return estimate(probe);
    }
    if (total > FULL_READ_LIMIT) return estimate(await sample(SAMPLE_COUNT, SAMPLE_SIZE));

    const counter = new FrameCounter();
    let rest = Buffer.alloc(0);
    for (let position = start; position < end; position += FULL_READ_CHUNK) {
        const chunk = await file.readDirect(position, Math.min(FULL_READ_CHUNK, end - position));
        if (chunk.length === 0) break;
        const data = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk;
        rest = Buffer.from(data.subarray(counter.count(data, position === start)));
    }
    if (counter.bytes === 0) return null;
    return { duration: counter.duration, bitrate: (counter.bytes * 8) / counter.duration };
}

/** 读取 MP3 首帧里写明的总帧数（Xing / Info / VBRI），没有时返回 null */
async function readMpegHeaderDuration(
    file: AudioFile,
    id3Size: number,
): Promise<IAudioDuration | null> {
    const data = await file.read(id3Size, id3Size + 16 * 1024);
    for (let offset = data.indexOf(0xff); offset >= 0; offset = data.indexOf(0xff, offset + 1)) {
        if (offset + 200 > data.length) return null;
        const frame = readFrame(data, offset);
        if (!frame || !isRealFrame(data, offset, frame)) continue;
        if (frame.bitrate === 0) return null; // ADTS 没有这种信息

        // 位置取决于版本和声道数，直接在首帧的边信息之后找
        const tag = data.toString('latin1', offset + 4, offset + 56).search(/Xing|Info|VBRI/);
        if (tag < 0) return null;
        const at = offset + 4 + tag;
        const isVbri = data[at] === 0x56;
        const hasFrames = isVbri || (data[at + 7] & 1) === 1;
        const frames = data.readUInt32BE(at + (isVbri ? 14 : 8));
        if (!hasFrames || frames === 0) return null;
        return { duration: frames * frame.duration };
    }
    return null;
}

// ─── 分片 MP4 ───

interface IBox {
    type: string;
    /** 内容起点 */
    start: number;
    end: number;
}

function* iterateBoxes(data: Buffer, start: number, end: number): Generator<IBox> {
    while (start + 8 <= end) {
        let size = data.readUInt32BE(start);
        let headerSize = 8;
        if (size === 1 && start + 16 <= end) {
            size = Number(data.readBigUInt64BE(start + 8));
            headerSize = 16;
        }
        if (size < headerSize || start + size > end) return;
        const type = data.toString('latin1', start + 4, start + 8);
        yield { type, start: start + headerSize, end: start + size };
        start += size;
    }
}

function findBox(data: Buffer, parent: IBox | undefined, ...types: string[]): IBox | undefined {
    let box = parent;
    for (const type of types) {
        if (!box) return undefined;
        let found: IBox | undefined;
        for (const child of iterateBoxes(data, box.start, box.end)) {
            if (child.type === type) {
                found = child;
                break;
            }
        }
        box = found;
    }
    return box;
}

interface IAudioTrack {
    id: number;
    timescale: number;
    /** 分片里没写每个采样的时长时用它 */
    defaultSampleDuration: number;
}

function readAudioTrack(moov: Buffer): IAudioTrack | null {
    const root: IBox = { type: 'moov', start: 8, end: moov.length };
    for (const trak of iterateBoxes(moov, root.start, root.end)) {
        if (trak.type !== 'trak') continue;
        const handler = findBox(moov, trak, 'mdia', 'hdlr');
        const header = findBox(moov, trak, 'tkhd');
        const media = findBox(moov, trak, 'mdia', 'mdhd');
        if (!handler || !header || !media) continue;
        if (moov.toString('latin1', handler.start + 8, handler.start + 12) !== 'soun') continue;

        // 首字节是版本号：1 用 64 位时间，后面的字段要多跳 8 字节
        const id = moov.readUInt32BE(header.start + (moov[header.start] ? 20 : 12));
        const timescale = moov.readUInt32BE(media.start + (moov[media.start] ? 20 : 12));
        if (timescale === 0) return null;
        let defaultSampleDuration = 0;
        const extend = findBox(moov, root, 'mvex');
        if (extend) {
            for (const box of iterateBoxes(moov, extend.start, extend.end)) {
                if (box.type === 'trex' && moov.readUInt32BE(box.start + 4) === id) {
                    defaultSampleDuration = moov.readUInt32BE(box.start + 12);
                }
            }
        }
        return { id, timescale, defaultSampleDuration };
    }
    return null;
}

/** 分片在音轨里的结束时间（按 timescale 计）；不含这条音轨时返回 null */
function readFragmentEnd(data: Buffer, moof: IBox, track: IAudioTrack): number | null {
    for (const traf of iterateBoxes(data, moof.start, moof.end)) {
        if (traf.type !== 'traf') continue;
        const header = findBox(data, traf, 'tfhd');
        const time = findBox(data, traf, 'tfdt');
        if (!header || !time || data.readUInt32BE(header.start + 4) !== track.id) continue;

        const headerFlags = data.readUInt32BE(header.start) & 0xffffff;
        let offset = header.start + 8;
        if (headerFlags & 0x1) offset += 8;
        if (headerFlags & 0x2) offset += 4;
        const sampleDuration =
            headerFlags & 0x8 ? data.readUInt32BE(offset) : track.defaultSampleDuration;

        let end = data[time.start]
            ? Number(data.readBigUInt64BE(time.start + 4))
            : data.readUInt32BE(time.start + 4);
        for (const run of iterateBoxes(data, traf.start, traf.end)) {
            if (run.type !== 'trun') continue;
            const flags = data.readUInt32BE(run.start) & 0xffffff;
            const count = data.readUInt32BE(run.start + 4);
            if (!(flags & 0x100)) {
                end += count * sampleDuration;
                continue;
            }
            const entries = run.start + 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
            const fields = [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length;
            for (let i = 0; i < count; i++) end += data.readUInt32BE(entries + i * fields * 4);
        }
        return end;
    }
    return null;
}

const MAX_TOP_BOXES = 16;
const MAX_MOOV_SIZE = 32 * 1024 * 1024;
const TAIL_SIZE = 256 * 1024;
const MAX_TAIL_SIZE = 16 * 1024 * 1024;

/**
 * 分片 MP4（.m4s 等）的时长：最后一个分片的起始时间加上它自己的长度。
 * 挨个遍历的话，两小时的文件有上千个分片。
 * 不是分片 MP4，或者结构不认识时返回 null，由解析库处理。
 *
 * @returns firstFragment — 第一个分片的位置，标签和参数都在它前面
 */
async function measureFragmentedMp4(
    file: AudioFile,
): Promise<{ duration: number; firstFragment: number } | null> {
    let track: IAudioTrack | null = null;
    let firstFragment = -1;
    let position = 0;
    for (let i = 0; i < MAX_TOP_BOXES; i++) {
        const header = await file.read(position, position + 8);
        if (header.length < 8) return null;
        const size = header.readUInt32BE(0);
        const type = header.toString('latin1', 4, 8);
        if (type === 'moof') {
            firstFragment = position;
            break;
        }
        // 普通 MP4；size 为 0 / 1（到文件末尾 / 64 位长度）只会出现在 mdat
        if (type === 'mdat' || size < 8) return null;
        if (type === 'moov') {
            if (size > MAX_MOOV_SIZE) return null;
            track = readAudioTrack(await file.read(position, position + size));
        }
        position += size;
    }
    if (!track || firstFragment < 0) return null;

    for (let size = TAIL_SIZE; ; size *= 8) {
        const tailSize = Math.min(size, MAX_TAIL_SIZE, file.size - firstFragment);
        const tail = await file.readDirect(file.size - tailSize, tailSize);
        for (let at = tail.lastIndexOf('moof'); at >= 4; at = tail.lastIndexOf('moof', at - 1)) {
            // 音频数据里也可能碰巧出现 moof 四个字节，后面跟着 mfhd 才算
            const end = at - 4 + tail.readUInt32BE(at - 4);
            if (end > tail.length || tail.toString('latin1', at + 8, at + 12) !== 'mfhd') continue;
            const fragmentEnd = readFragmentEnd(tail, { type: 'moof', start: at + 4, end }, track);
            if (fragmentEnd) return { duration: fragmentEnd / track.timescale, firstFragment };
        }
        if (tailSize < size || tailSize >= MAX_TAIL_SIZE) return null;
    }
}

// ─── Ogg ───

/** Ogg 时长：最后一页记录的采样位置。Opus 固定按 48 kHz 计，还要去掉开头的预热部分 */
async function measureOgg(file: AudioFile, sampleRate?: number): Promise<IAudioDuration | null> {
    const head = await file.read(0, 64);
    if (head.length < 32 || head.toString('latin1', 0, 4) !== 'OggS') return null;
    const serial = head.readUInt32LE(14);
    const packet = 27 + head[26];
    const isOpus = head.toString('latin1', packet, packet + 8) === 'OpusHead';
    const rate = isOpus ? 48000 : sampleRate;
    if (!rate) return null;
    const preSkip = isOpus ? head.readUInt16LE(packet + 10) : 0;

    for (let size = 64 * 1024; size <= MAX_TAIL_SIZE; size *= 8) {
        const tailSize = Math.min(size, file.size);
        const tail = await file.readDirect(file.size - tailSize, tailSize);
        for (let at = tail.lastIndexOf('OggS'); at >= 0; at = tail.lastIndexOf('OggS', at - 1)) {
            if (at + 27 <= tail.length && tail[at + 4] === 0) {
                const position = tail.readBigInt64LE(at + 6);
                if (tail.readUInt32LE(at + 14) === serial && position > 0n) {
                    const duration = Math.max(0, Number(position) - preSkip) / rate;
                    if (duration === 0) return null;
                    return { duration, bitrate: (file.size * 8) / duration };
                }
            }
            if (at === 0) break;
        }
        if (tailSize < size) return null;
    }
    return null;
}

export { measureFragmentedMp4, measureMpeg, measureOgg, readMpegHeaderDuration };
export type { IAudioDuration };
