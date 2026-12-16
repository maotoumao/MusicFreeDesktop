/**
 * effectPack — 读取并校验一个 .mfeffect（契约 §5.2、§5.3）
 *
 * 只读 manifest.json 和 manifest 引用到的 wav；wav 按内容 sha1 存成 `<irDir>/<sha1>.wav`。
 * 校验与分类交给共用核心的 parseManifest / checkWavHeader / dropPresetsWithBadIr。
 */
import path from 'path';
import fsp from 'fs/promises';
import crypto from 'crypto';
import { dropPresetsWithBadIr, parseManifest } from '@common/audioEffect/manifest';
import { PACK_LIMITS } from '@common/audioEffect/limits';
import { checkWavHeader, WAV_HEADER_BYTES } from '@common/audioEffect/wav';
import type { EngineSupport, ParseManifestResult } from '@common/audioEffect/types';
import { openZip, ZipLimitError, type IZipReader } from './zipReader';

const MANIFEST_ENTRY = 'manifest.json';

export interface IPackReadResult {
    result: ParseManifestResult;
    /** 保留下来的 ir 相对路径 → 内容 sha1 */
    irSha1: Map<string, string>;
}

function fail(error: 'invalid' | 'tooLarge'): IPackReadResult {
    return { result: { ok: false, error, dropped: [] }, irSha1: new Map() };
}

async function fileExists(filePath: string): Promise<boolean> {
    try {
        await fsp.access(filePath);
        return true;
    } catch {
        return false;
    }
}

/** 读出并校验一个 ir；返回 SHA-1、tooLong 或 null。整包解压总量超限时抛 ZipLimitError('total') */
async function extractIr(zip: IZipReader, rel: string, irDir: string): Promise<string | null> {
    if (!zip.entries.has(rel)) return null;
    let bytes: Buffer;
    try {
        bytes = await zip.read(rel, PACK_LIMITS.wavBytes);
    } catch (e) {
        if (e instanceof ZipLimitError && e.scope === 'total') throw e;
        return null;
    }
    const header = checkWavHeader(bytes.subarray(0, WAV_HEADER_BYTES), bytes.length);
    if (header.ok === false) return header.reason === 'tooLong' ? 'tooLong' : null;
    const sha1 = crypto.createHash('sha1').update(bytes).digest('hex');
    const target = path.join(irDir, `${sha1}.wav`);
    if (!(await fileExists(target))) {
        await fsp.mkdir(irDir, { recursive: true });
        const tmp = `${target}.tmp-${crypto.randomUUID()}`;
        await fsp.writeFile(tmp, bytes);
        await fsp.rename(tmp, target);
    }
    return sha1;
}

/** 读取并校验 packFile；引用的 wav 写到 irDir。不会抛错，IO 失败按 invalid 处理 */
export async function readPack(
    packFile: string,
    irDir: string,
    support: EngineSupport,
): Promise<IPackReadResult> {
    try {
        const stat = await fsp.stat(packFile);
        if (!stat.isFile()) return fail('invalid');
        if (stat.size > PACK_LIMITS.compressedBytes) return fail('tooLarge');
    } catch {
        return fail('invalid');
    }

    let zip: IZipReader;
    try {
        zip = await openZip(packFile, {
            maxEntries: PACK_LIMITS.entries,
            maxTotalBytes: PACK_LIMITS.totalBytes,
        });
    } catch (e) {
        return fail(e instanceof ZipLimitError ? 'tooLarge' : 'invalid');
    }

    try {
        if (!zip.entries.has(MANIFEST_ENTRY)) return fail('invalid');
        const manifestBytes = await zip.read(MANIFEST_ENTRY, PACK_LIMITS.manifestBytes);
        const parsed = parseManifest(new TextDecoder('utf-8').decode(manifestBytes), support);
        if (parsed.ok === false) return { result: parsed, irSha1: new Map() };

        const irSha1 = new Map<string, string>();
        const tooLongIrs = new Set<string>();
        for (const rel of parsed.irRefs) {
            const ir = await extractIr(zip, rel, irDir);
            if (ir === 'tooLong') tooLongIrs.add(rel);
            else if (ir) irSha1.set(rel, ir);
        }
        const result = dropPresetsWithBadIr(parsed, (ir) => irSha1.has(ir), tooLongIrs);
        return { result, irSha1 };
    } catch (e) {
        return fail(e instanceof ZipLimitError ? 'tooLarge' : 'invalid');
    } finally {
        zip.close();
    }
}
