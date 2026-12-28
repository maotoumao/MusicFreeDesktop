/**
 * 共享的音频文件元数据解析函数。
 *
 * 统一 music-metadata 调用 + CJK 编码修正逻辑，
 * 供 localPlugin（主进程）和扫描子进程共同使用。
 */

import type {
    IAudioMetadata,
    ICommonTagsResult,
    IFormat,
    ILyricsTag,
    IPicture,
} from 'music-metadata';
import fsp from 'fs/promises';
import type { IAudioFormat } from '@appTypes/infra/localMusic';
import {
    measureFragmentedMp4,
    measureMpeg,
    measureOgg,
    readMpegHeaderDuration,
    type IAudioDuration,
} from './audioDuration';
import { AudioFile, detectMime, findArtworkRange, getId3v2Size } from './audioFile';

/** 需要特殊处理的编码 */
const SPECIAL_ENCODINGS = new Set(['GB2312', 'GB18030', 'GBK', 'Big5']);

export interface ParseAudioMetaOptions {
    /** 跳过封面提取（扫描场景可设为 true 以提升性能） */
    skipCovers?: boolean;
    /** 跳过歌词提取 */
    skipLyrics?: boolean;
    /** 要读较多数据才能得到时长时先不算，结果里标记 needsDuration */
    deferDuration?: boolean;
}

export interface ParsedAudioMeta {
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
    /** base64 data URI，仅在 skipCovers 为 false 时可能有值 */
    artwork?: string;
    /** 原始歌词文本，仅在 skipLyrics 为 false 时可能有值 */
    rawLrc?: string;
    /** 编码参数 */
    audio?: IAudioFormat;
    /** 时长还没算（仅在 deferDuration 时出现） */
    needsDuration?: boolean;
    /** 文件打不开或读取出错（被占用、没有权限等），其余字段都没有值 */
    isUnreadable?: boolean;
}

/** 编码短名：MP4 的 container 是 ftyp 品牌列表（如 M4A/isom/iso2），按编码区分 AAC / ALAC */
function getCodecName({ container = '', codec = '', trackInfo }: IFormat): string | undefined {
    if (container === 'FLAC') return 'FLAC';
    if (container === 'MPEG') return 'MP3';
    if (container === 'WAVE') return 'WAV';
    if (codec.startsWith('Vorbis')) return 'Vorbis';
    if (container.startsWith('ADTS')) return 'AAC';
    if (container === 'ASF/audio') return 'WMA';
    if (container.startsWith("Monkey's Audio")) return 'APE';
    if (codec === 'ALAC') return 'ALAC';
    if (codec.startsWith('MPEG-4/')) return 'AAC';
    // MP4 里的 FLAC / Opus，解析库只在音轨信息里给出 <fLaC> 这样的名字
    const name = codec || trackInfo?.[0]?.codecName?.replace(/[<>]/g, '') || container;
    if (/^opus$/i.test(name)) return 'Opus';
    if (/^flac$/i.test(name)) return 'FLAC';
    if (name === 'MPEG/L3') return 'MP3';
    return name || undefined;
}

function getAudioFormat(format: IFormat): IAudioFormat {
    const codec = getCodecName(format);
    return {
        codec,
        lossless: format.lossless ?? (codec === 'FLAC' ? true : undefined),
        bitrate: format.bitrate ? Math.round(format.bitrate) : undefined,
        sampleRate: format.sampleRate,
        bitsPerSample: format.bitsPerSample,
        channels: format.numberOfChannels,
    };
}

function getB64Picture(picture: IPicture): string {
    return `data:${picture.format};base64,${Buffer.from(picture.data).toString('base64')}`;
}

/** GB2312 解码后允许出现的非 ASCII 字符：汉字与中文标点 */
const GB2312_NON_ASCII_REG = /^[\u00b7\u2010-\u2027\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]*$/;

/**
 * 按字节结构判断 latin1 字符串（即原始字节）是否为 GB2312 编码的中文：
 * 高位字节必须两两成对且落在 GB2312 区段内。latin1 文本中的重音字母多为单个高位字节，不满足该结构。
 */
function hasGb2312Structure(value: string): boolean {
    let hasHighByte = false;
    for (let i = 0; i < value.length; i++) {
        const lead = value.charCodeAt(i);
        if (lead < 0x80) continue;
        const trail = value.charCodeAt(i + 1);
        if (lead < 0xa1 || lead > 0xf7 || trail < 0xa1 || trail > 0xfe) return false;
        hasHighByte = true;
        i++;
    }
    return hasHighByte;
}

/**
 * 检测并修正 CJK 元数据中的编码问题。
 * 部分音频文件的标签使用 GB2312 等编码写入，但 music-metadata 按 latin1 解析，
 * 导致标题/艺术家/专辑字段乱码，需要检测后重新解码。
 * 单个字段太短时 jschardet 容易误判（如三个字的歌手名），因此合并检测；
 * 仍未识别时按 GB2312 的字节结构判断，且解码结果必须全是汉字或中文标点。
 */
async function fixCJKEncoding(common: ICommonTagsResult): Promise<void> {
    const fields = [common.title, common.artist, common.album].filter((f): f is string => !!f);
    if (fields.length === 0) return;

    const jschardet = await import('jschardet');
    const iconv = await import('iconv-lite');
    const toBytes = (value: string) => Buffer.from(value, 'latin1');

    let bestEncoding: string | null = jschardet.detect(fields.join(' '), {
        minimumThreshold: 0.4,
    }).encoding;

    if (!bestEncoding || !SPECIAL_ENCODINGS.has(bestEncoding)) {
        const highByteFields = fields.filter((f) => /[\x80-\xff]/.test(f));
        const isGb2312 =
            highByteFields.length > 0 &&
            highByteFields.every(
                (f) =>
                    hasGb2312Structure(f) &&
                    GB2312_NON_ASCII_REG.test(
                        iconv.decode(toBytes(f), 'GB2312').replace(/[\x20-\x7e]/g, ''),
                    ),
            );
        if (!isGb2312) return;
        bestEncoding = 'GB2312';
    }

    const encoding = bestEncoding;
    const decode = (value: string) => iconv.decode(toBytes(value), encoding);

    if (common.title) common.title = decode(common.title);
    if (common.artist) common.artist = decode(common.artist);
    if (common.album) common.album = decode(common.album);
    if (common.lyrics) {
        for (const lyric of common.lyrics) {
            if (lyric.text) lyric.text = decode(lyric.text);
            for (const line of lyric.syncText ?? []) {
                line.text = decode(line.text);
            }
        }
    }
}

/** 毫秒 → [mm:ss.xxx] */
function formatLrcTime(ms: number): string {
    const min = String(Math.floor(ms / 60000)).padStart(2, '0');
    const sec = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
    return `[${min}:${sec}]`;
}

interface ILoadedMetadata {
    metadata: IAudioMetadata;
    /** 自行算出的时长和码率，替换解析库给的；null 表示算不出来 */
    measured?: Partial<IAudioDuration> | null;
    needsDuration?: boolean;
}

/** 没有时长信息的 MP3 / ADTS：要读较多数据才能算出来 */
function isMpegStream(format: IFormat): boolean {
    return format.container === 'MPEG' || !!format.container?.startsWith('ADTS');
}

/** 系统报的读写错误（带 syscall），区别于文件内容无法解析 */
function isReadError(error: unknown): boolean {
    return Boolean((error as NodeJS.ErrnoException | undefined)?.syscall);
}

function withMeasured({ metadata, measured }: ILoadedMetadata): IFormat {
    if (measured === undefined) return metadata.format;
    return {
        ...metadata.format,
        duration: measured?.duration,
        bitrate: measured?.bitrate ?? metadata.format.bitrate,
    };
}

async function loadMetadata(
    filePath: string,
    skipCovers: boolean,
    deferDuration: boolean,
): Promise<ILoadedMetadata> {
    const { parseBlob } = await import('music-metadata');
    const handle = await fsp.open(filePath, 'r');
    try {
        const file = await AudioFile.create(handle);
        const id3Size = await getId3v2Size(file);
        file.type = await detectMime(file, filePath, id3Size);
        const parse = (): Promise<IAudioMetadata> =>
            parseBlob(file as unknown as Blob, { skipCovers, duration: false });

        if (file.type === 'audio/mp4') {
            const fragmented = await measureFragmentedMp4(file).catch((error): null => {
                if (isReadError(error)) throw error;
                return null;
            });
            if (fragmented) {
                const { size } = file;
                file.size = fragmented.firstFragment;
                const metadata = await parse();
                const { duration } = fragmented;
                // 有视频时不能按文件大小算音频码率
                const bitrate = metadata.format.hasVideo ? undefined : (size * 8) / duration;
                return { metadata, measured: { duration, bitrate } };
            }
        }

        if (skipCovers && id3Size > 0) {
            const artwork = await findArtworkRange(file, id3Size);
            if (artwork) file.setZeroRange(...artwork);
        }

        const metadata = await parse();
        const { format } = metadata;
        if (isMpegStream(format)) {
            // 解析库只看前 3 帧判断固定码率，它给的时长不可信，以首帧写明的总帧数为准
            const written = await readMpegHeaderDuration(file, id3Size);
            if (written) return { metadata, measured: written };
            if (deferDuration) return { metadata, measured: null, needsDuration: true };
            return { metadata, measured: await measureMpeg(file, id3Size) };
        }
        if (file.type === 'audio/ogg' && !format.duration) {
            return { metadata, measured: await measureOgg(file, format.sampleRate) };
        }
        return { metadata };
    } finally {
        await handle.close();
    }
}

/**
 * 解析音频文件的元数据（标题、艺术家、专辑、时长、封面、歌词）。
 *
 * 内部统一处理 CJK 编码修正。解析失败时返回空对象（由调用方决定 fallback）。
 */
export async function parseAudioMeta(
    filePath: string,
    options?: ParseAudioMetaOptions,
): Promise<ParsedAudioMeta> {
    const { skipCovers = false, skipLyrics = false, deferDuration = false } = options ?? {};

    try {
        const { parseFile, TimestampFormat } = await import('music-metadata');
        const loaded: ILoadedMetadata = await loadMetadata(
            filePath,
            skipCovers,
            deferDuration,
        ).catch(async (error) => {
            if (isReadError(error)) throw error;
            // 按内容解析失败时，退回解析库按扩展名处理的方式
            return { metadata: await parseFile(filePath, { duration: false, skipCovers }) };
        });
        const { common } = loaded.metadata;
        if (!common) return {};

        await fixCJKEncoding(common);

        const result: ParsedAudioMeta = {};

        if (common.title) result.title = common.title;
        if (common.artist) result.artist = common.artist;
        if (common.album) result.album = common.album;
        const format = withMeasured(loaded);
        if (format.duration) result.duration = format.duration;
        result.audio = getAudioFormat(format);
        if (loaded.needsDuration) result.needsDuration = true;

        if (!skipCovers && common.picture?.[0]) {
            result.artwork = getB64Picture(common.picture[0]);
        }

        if (!skipLyrics && common.lyrics?.length) {
            // music-metadata 会把 LRC 格式的歌词标签解析为 syncText，并去掉 text 中的时间戳
            const toLrc = (lyric: ILyricsTag) =>
                lyric.timeStampFormat === TimestampFormat.milliseconds &&
                lyric.syncText?.length &&
                lyric.syncText.every((line) => line.timestamp !== undefined)
                    ? lyric.syncText
                          .map((line) => `${formatLrcTime(line.timestamp!)}${line.text}`)
                          .join('\n')
                    : (lyric.text ?? '');
            const lrc = common.lyrics.map(toLrc).join('');
            if (lrc) result.rawLrc = lrc;
        }

        return result;
    } catch (error) {
        return isReadError(error) ? { isUnreadable: true } : {};
    }
}
