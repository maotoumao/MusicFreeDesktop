/**
 * effectPack — 私有目录 `fx/` 的读写
 *
 * 布局与 Android 端一致：
 *   fx/packs/<id 小写>.mfeffect   原文件（这个包唯一的数据来源，索引丢了可以重建）
 *   fx/packs/<id 小写>.irs.json   这个包引用的 ir（sha1 列表），清理 ir 只认它
 *   fx/ir/<sha1>.wav              脉冲响应，多包共享，按引用清理
 *
 * 一致性：提交 / 删除 / 重建 / 清理在本进程内串行执行；所有写入先写唯一临时名再改名。
 * 包 id 按小写比较（大小写不敏感的文件系统上，只差大小写的 id 是同一个文件 = 同一个包）。
 * 覆盖时引用表先写新旧并集、再换包文件、最后写新表，中途退出也不会让在用的 ir 被清掉。
 */
import path from 'path';
import fsp from 'fs/promises';
import crypto from 'crypto';
import { fileURLToPath, pathToFileURL } from 'url';
import { rewriteIrPaths } from '@common/audioEffect/manifest';
import { buildManifest } from '@common/audioEffect/packBuild';
import { ID_PATTERN, PACK_LIMITS } from '@common/audioEffect/limits';
import type { EffectPreset, EngineSupport, PackManifest } from '@common/audioEffect/types';
import { EFFECT_PACK_EXT } from '@common/constant';
import type {
    IEffectPackExport,
    IEffectPackIndexEntry,
    IInstalledEffectPack,
} from '@appTypes/infra/effectPack';
import { readPack } from './packReader';
import { writeZip, type IZipSource } from './zipWriter';

/** 音效相关文件的根目录（位于 userData 下） */
const FX_DIR_NAME = 'fx';
const REFS_EXT = '.irs.json';
/** 临时文件名：`<目标>.tmp-<uuid>`；只认完整的 uuid 后缀（合法包 id 里也可能有 `.tmp-`） */
const TMP_MARK = '.tmp-';
const TMP_PATTERN = /\.tmp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IR_FILE_PATTERN = /^[0-9a-f]{40}\.wav$/;
const SHA1_PATTERN = /^[0-9a-f]{40}$/;

export const fxRoot = path.resolve(globalThis.globalContext.appPath.userData, FX_DIR_NAME);
export const packsDir = path.join(fxRoot, 'packs');
export const irDir = path.join(fxRoot, 'ir');

// ─── 串行化 ───

let tail: Promise<unknown> = Promise.resolve();

/** 本进程内对 fx/ 的写操作排队执行 */
function serial<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task);
    tail = run.catch(() => {});
    return run;
}

// ─── 路径 ───

/** 包在磁盘上的键：id 小写 */
export function packKey(packId: string): string {
    return packId.toLowerCase();
}

export function packFilePath(packId: string): string | null {
    return ID_PATTERN.test(packId)
        ? path.join(packsDir, `${packKey(packId)}${EFFECT_PACK_EXT}`)
        : null;
}

function refsFilePath(packId: string): string {
    return path.join(packsDir, `${packKey(packId)}${REFS_EXT}`);
}

/** 唯一临时文件名（同目录，便于 rename） */
export function tmpPathOf(target: string): string {
    return `${target}${TMP_MARK}${crypto.randomUUID()}`;
}

export function irUri(sha1: string): string {
    return pathToFileURL(path.join(irDir, `${sha1}.wav`)).href;
}

/** file:// URI → fx/ir 下的绝对路径；不是 fx/ir 下的 `<sha1>.wav` 返回 null */
export function irPathOf(uri: string): string | null {
    if (typeof uri !== 'string' || !uri.startsWith('file:')) return null;
    let filePath: string;
    try {
        filePath = fileURLToPath(uri);
    } catch {
        return null;
    }
    const name = path.basename(filePath);
    if (!IR_FILE_PATTERN.test(name)) return null;
    return path.normalize(path.dirname(filePath)) === path.normalize(irDir) ? filePath : null;
}

async function copyAtomic(src: string, target: string): Promise<void> {
    const tmp = tmpPathOf(target);
    try {
        await fsp.copyFile(src, tmp);
        await fsp.rename(tmp, target);
    } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
    }
}

async function writeAtomic(target: string, text: string): Promise<void> {
    const tmp = tmpPathOf(target);
    try {
        await fsp.writeFile(tmp, text);
        await fsp.rename(tmp, target);
    } catch (e) {
        await fsp.rm(tmp, { force: true }).catch(() => {});
        throw e;
    }
}

async function readDir(dir: string): Promise<string[]> {
    try {
        return await fsp.readdir(dir);
    } catch {
        return [];
    }
}

/** 读目录；不存在视为空，其他读取失败返回 null（调用方据此暂停删 ir） */
async function readDirStrict(dir: string): Promise<string[] | null> {
    try {
        return await fsp.readdir(dir);
    } catch (e) {
        return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : null;
    }
}

async function isFile(filePath: string): Promise<boolean> {
    try {
        return (await fsp.stat(filePath)).isFile();
    } catch {
        return false;
    }
}

const isTmp = (name: string): boolean => TMP_PATTERN.test(name);
const isPackFile = (name: string): boolean => name.endsWith(EFFECT_PACK_EXT) && !isTmp(name);

// ─── ir 引用表 ───

/** 读引用表；缺失、损坏、读不出、有非法元素都返回 null（调用方据此暂停删 ir） */
async function readRefs(file: string): Promise<string[] | null> {
    try {
        const raw: unknown = JSON.parse(await fsp.readFile(file, 'utf-8'));
        if (!Array.isArray(raw)) return null;
        const valid = raw.every((s) => typeof s === 'string' && SHA1_PATTERN.test(s));
        return valid ? (raw as string[]) : null;
    } catch {
        return null;
    }
}

function writeRefs(packId: string, sha1s: Iterable<string>): Promise<void> {
    return writeAtomic(refsFilePath(packId), JSON.stringify([...new Set(sha1s)]));
}

/**
 * 删除没有被任何已安装包引用的 ir（只认磁盘上的引用表，不收外部名单）；
 * 顺带清掉没有包文件的引用表和中断留下的临时文件。
 * 包目录读不出、或有已安装的包读不出引用表时暂停删 ir（等从原包重建写出引用表后再清）。须在 serial 内调用
 */
async function pruneUnsafe(): Promise<void> {
    const keep = new Set<string>();
    const listed = await readDirStrict(packsDir);
    let refsUnknown = listed === null;
    const names = listed ?? [];
    for (const name of names) {
        const full = path.join(packsDir, name);
        if (isTmp(name)) {
            await fsp.rm(full, { force: true }).catch(() => {});
        } else if (isPackFile(name)) {
            const key = name.slice(0, -EFFECT_PACK_EXT.length);
            const refs = await readRefs(path.join(packsDir, `${key}${REFS_EXT}`));
            if (refs) refs.forEach((sha1) => keep.add(`${sha1}.wav`));
            else refsUnknown = true;
        } else if (name.endsWith(REFS_EXT)) {
            const key = name.slice(0, -REFS_EXT.length);
            if (!names.includes(`${key}${EFFECT_PACK_EXT}`)) {
                await fsp.rm(full, { force: true }).catch(() => {});
            }
        }
    }
    for (const name of await readDir(irDir)) {
        const unused = !refsUnknown && IR_FILE_PATTERN.test(name) && !keep.has(name);
        if (isTmp(name) || unused) {
            await fsp.rm(path.join(irDir, name), { force: true }).catch(() => {});
        }
    }
}

/** 启动时清理一次（中断的提交留下的临时文件、孤立的引用表和 ir） */
export function cleanupFx(): Promise<void> {
    return serial(pruneUnsafe);
}

// ─── 包 ───

/** manifest（ir 为包内相对路径）→ 已安装形态（ir 为私有目录 URI） */
export function toInstalledPack(
    manifest: PackManifest,
    irSha1: ReadonlyMap<string, string>,
): IInstalledEffectPack {
    const presets: EffectPreset[] = manifest.presets.map((preset) => ({
        ...preset,
        nodes: rewriteIrPaths(preset.nodes, (rel) => irUri(irSha1.get(rel) ?? '')),
    }));
    const pack: IInstalledEffectPack = { id: manifest.id, name: manifest.name, presets };
    if (manifest.author) pack.author = manifest.author;
    if (manifest.description) pack.description = manifest.description;
    if (manifest.license) pack.license = manifest.license;
    if (manifest.homepage) pack.homepage = manifest.homepage;
    return pack;
}

/** 已安装同 id（大小写不敏感）的包 */
export function packExists(packId: string): Promise<boolean> {
    const file = packFilePath(packId);
    return file ? isFile(file) : Promise.resolve(false);
}

/**
 * 启动核对索引与磁盘是否一致：包的集合相同（id 小写）、每个包的引用表可读，
 * 且索引里每个预设引用的 ir 都在该包的引用表里、文件存在。
 * 不一致（如同 id 覆盖中断：新包已落盘、旧 ir 已删、索引还是旧的）→ 调用方从原包重建
 */
export function checkIndex(entries: IEffectPackIndexEntry[]): Promise<boolean> {
    return serial(async () => {
        const onDisk = (await readDir(packsDir))
            .filter(isPackFile)
            .map((n) => n.slice(0, -EFFECT_PACK_EXT.length));
        const keys = new Set(entries.map((e) => packKey(e.id)));
        if (keys.size !== entries.length || keys.size !== onDisk.length) return false;
        if (!onDisk.every((key) => keys.has(key))) return false;
        for (const entry of entries) {
            const refs = await readRefs(refsFilePath(entry.id));
            if (!refs) return false;
            for (const uri of entry.irUris) {
                const filePath = irPathOf(uri);
                if (!filePath || !refs.includes(path.basename(filePath, '.wav'))) return false;
                if (!(await isFile(filePath))) return false;
            }
        }
        return true;
    });
}

/**
 * 落盘（同 id 覆盖）：暂存目录里的 ir 复制进 fx/ir，原文件存为 fx/packs/<id>.mfeffect，
 * 再清理不再被引用的 ir
 */
export function installStaged(
    packId: string,
    stagedPackFile: string,
    stagedIrDir: string,
    irSha1s: string[],
): Promise<void> {
    return serial(async () => {
        const target = packFilePath(packId);
        if (!target) throw new Error('Invalid pack id');
        await fsp.mkdir(packsDir, { recursive: true });
        await fsp.mkdir(irDir, { recursive: true });
        for (const sha1 of new Set(irSha1s)) {
            if (!SHA1_PATTERN.test(sha1)) throw new Error('Invalid ir');
            const dest = path.join(irDir, `${sha1}.wav`);
            // 同名即同内容：别的包已经装过就跳过
            if (!(await isFile(dest))) {
                await copyAtomic(path.join(stagedIrDir, `${sha1}.wav`), dest);
            }
        }
        const previous = (await readRefs(refsFilePath(packId))) ?? [];
        await writeRefs(packId, [...previous, ...irSha1s]);
        await copyAtomic(stagedPackFile, target);
        await writeRefs(packId, irSha1s);
        await pruneUnsafe();
    });
}

/** 删除音效包（大小写不敏感），再清理不再被引用的 ir */
export function deletePack(packId: string): Promise<void> {
    return serial(async () => {
        const file = packFilePath(packId);
        if (!file) return;
        await fsp.rm(file, { force: true });
        await fsp.rm(refsFilePath(packId), { force: true });
        await pruneUnsafe();
    });
}

/** 读 ir 原始字节（给 decodeAudioData）；不在 fx/ir 下或超限返回 null */
export async function readIr(uri: string): Promise<ArrayBuffer | null> {
    const filePath = irPathOf(uri);
    if (!filePath) return null;
    try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile() || stat.size > PACK_LIMITS.wavBytes) return null;
        const buf = await fsp.readFile(filePath);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    } catch {
        return null;
    }
}

/** 从 fx/packs 下的原文件重建索引（顺带修复引用表）；单个包读失败就跳过 */
export function loadInstalledPacks(support: EngineSupport): Promise<IInstalledEffectPack[]> {
    return serial(async () => {
        const packs: IInstalledEffectPack[] = [];
        for (const name of await readDir(packsDir)) {
            if (!isPackFile(name)) continue;
            const { result, irSha1 } = await readPack(path.join(packsDir, name), irDir, support);
            if (result.ok === false) continue;
            // 文件名与 manifest.id 对不上的不认（删除按 id 定位文件）
            if (`${packKey(result.manifest.id)}${EFFECT_PACK_EXT}` !== name) continue;
            await writeRefs(result.manifest.id, irSha1.values());
            packs.push(toInstalledPack(result.manifest, irSha1));
        }
        await pruneUnsafe();
        return packs;
    });
}

/**
 * 导出为 .mfeffect：ir 改回 `ir/<sha1>.wav` 相对路径。
 * 目标须是以 .mfeffect 结尾的绝对路径、且不是已存在的目录；引用了私有目录以外的 ir 时抛错
 */
export async function exportPack(destPath: string, pack: IEffectPackExport): Promise<void> {
    if (
        typeof destPath !== 'string' ||
        !path.isAbsolute(destPath) ||
        !destPath.toLowerCase().endsWith(EFFECT_PACK_EXT)
    ) {
        throw new Error('Invalid export path');
    }
    const stat = await fsp.stat(destPath).catch((): null => null);
    if (stat && !stat.isFile()) throw new Error('Invalid export path');
    const sources: IZipSource[] = [];
    const added = new Set<string>();
    const presets = pack.presets.map((preset) => ({
        ...preset,
        nodes: rewriteIrPaths(preset.nodes, (uri) => {
            const filePath = irPathOf(uri);
            if (!filePath) throw new Error('Invalid ir');
            const name = `ir/${path.basename(filePath)}`;
            if (!added.has(name)) {
                added.add(name);
                sources.push({ name, path: filePath });
            }
            return name;
        }),
    }));
    const manifest = buildManifest({ ...pack, presets });
    sources.unshift({ name: 'manifest.json', text: JSON.stringify(manifest, null, 2) });
    // 读 ir 期间不能被清理
    await serial(() => writeZip(destPath, sources));
}
