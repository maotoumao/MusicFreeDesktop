/**
 * effectPack — 主窗口 Preload 层
 *
 * .mfeffect 音效包的导入（两步：prepare 校验并暂存 → confirm 落盘 / cancel 丢弃）、
 * 导出、删除、脉冲响应读取，以及深链远程安装的接收。业务编排在 mainWindow/core/audioEffect。
 */
import path from 'path';
import fsp from 'fs/promises';
import { contextBridge, ipcRenderer } from 'electron';
import { nanoid } from 'nanoid';
import { parseApo } from '@common/audioEffect/apo';
import { apoPackId } from '@common/audioEffect/packId';
import { APO_LIMITS, PACK_LIMITS } from '@common/audioEffect/limits';
import type { BuiltinKnobSpec, EngineSupport } from '@common/audioEffect/types';
import type {
    EffectPackImportSource,
    IEffectPackExport,
    IEffectPackImportPreview,
    IEffectEngineSupport,
    IInstalledEffectPack,
} from '@appTypes/infra/effectPack';
import { CONTEXT_BRIDGE_KEY, IPC } from '../common/constant';
import { readPack } from './packReader';
import {
    cleanupFx,
    deletePack,
    exportPack,
    checkIndex,
    installStaged,
    loadInstalledPacks,
    packExists,
    readIr,
    toInstalledPack,
} from './packStore';
import { writeZip } from './zipWriter';

interface IStagedImport {
    dir: string;
    packFile: string;
    pack: IInstalledEffectPack;
    /** 保留下来的预设实际引用的 ir */
    irSha1s: string[];
}

/** 远程下载超时 */
const DOWNLOAD_TIMEOUT_MS = 60_000;

const stagingRoot = path.resolve(globalThis.globalContext.appPath.temp, 'mfeffect-staging');
const staged = new Map<string, IStagedImport>();

// 上次运行没确认也没取消的暂存（如导入确认时退出）直接清掉；fx/ 下中断提交留下的临时文件也清掉
fsp.rm(stagingRoot, { recursive: true, force: true }).catch(() => {});
cleanupFx().catch(() => {});

async function newStagingDir(): Promise<string> {
    const dir = path.join(stagingRoot, nanoid(12));
    await fsp.mkdir(dir, { recursive: true });
    return dir;
}

/** 校验暂存目录里的包文件，成功则登记等待确认，失败清理暂存目录 */
async function stage(
    dir: string,
    packFile: string,
    support: EngineSupport,
): Promise<IEffectPackImportPreview> {
    const { result, irSha1 } = await readPack(packFile, path.join(dir, 'ir'), support);
    if (result.ok === false) {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        return { ok: false, error: result.error, dropped: result.dropped };
    }
    const token = path.basename(dir);
    const pack = toInstalledPack(result.manifest, irSha1);
    const irSha1s = result.manifest.presets.flatMap((preset) =>
        preset.nodes.flatMap((node) => {
            const sha1 = node.type === 'convolver' ? irSha1.get(node.ir) : undefined;
            return sha1 ? [sha1] : [];
        }),
    );
    staged.set(token, { dir, packFile, pack, irSha1s });
    return {
        ok: true,
        token,
        pack,
        dropped: result.dropped,
        overwrites: await packExists(pack.id),
    };
}

async function prepareLocal(
    filePath: string,
    support: EngineSupport,
): Promise<IEffectPackImportPreview> {
    const dir = await newStagingDir();
    const packFile = path.join(dir, 'pack.mfeffect');
    try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) throw new Error('Not a file');
        if (stat.size > PACK_LIMITS.compressedBytes) {
            await fsp.rm(dir, { recursive: true, force: true });
            return { ok: false, error: 'tooLarge', dropped: [] };
        }
        // 先复制一份：确认前原文件被改动或删除也不影响
        await fsp.copyFile(filePath, packFile);
    } catch {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        return { ok: false, error: 'invalid', dropped: [] };
    }
    return stage(dir, packFile, support);
}

/** 下载到暂存目录，超过压缩包上限即中止 */
async function prepareRemote(
    url: string,
    support: EngineSupport,
): Promise<IEffectPackImportPreview> {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return { ok: false, error: 'invalid', dropped: [] };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'invalid', dropped: [] };
    }
    const dir = await newStagingDir();
    const packFile = path.join(dir, 'pack.mfeffect');
    try {
        const resp = await fetch(parsed.href, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
        if (!resp.ok || !resp.body) throw new Error(`Download failed: ${resp.status}`);
        const reader = resp.body.getReader();
        const chunks: Buffer[] = [];
        let total = 0;
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > PACK_LIMITS.compressedBytes) {
                await reader.cancel();
                await fsp.rm(dir, { recursive: true, force: true });
                return { ok: false, error: 'tooLarge', dropped: [] };
            }
            chunks.push(Buffer.from(value));
        }
        await fsp.writeFile(packFile, Buffer.concat(chunks));
    } catch {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        return { ok: false, error: 'downloadFailed', dropped: [] };
    }
    return stage(dir, packFile, support);
}

/** Equalizer APO 参数文本 → 只含一个均衡预设的音效包，再走同一套校验 */
async function prepareApo(
    filePath: string,
    support: EngineSupport,
): Promise<IEffectPackImportPreview> {
    let text: string;
    try {
        const stat = await fsp.stat(filePath);
        if (!stat.isFile()) throw new Error('Not a file');
        if (stat.size > APO_LIMITS.bytes) return { ok: false, error: 'tooLarge', dropped: [] };
        text = await fsp.readFile(filePath, 'utf-8');
    } catch {
        return { ok: false, error: 'invalid', dropped: [] };
    }
    const name = path.basename(filePath, path.extname(filePath));
    const parsed = parseApo(text, { id: apoPackId(text), name });
    if (parsed.ok === false) return { ok: false, error: parsed.error, dropped: [] };
    const dir = await newStagingDir();
    const packFile = path.join(dir, 'pack.mfeffect');
    try {
        await writeZip(packFile, [
            { name: 'manifest.json', text: JSON.stringify(parsed.manifest) },
        ]);
    } catch {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
        return { ok: false, error: 'invalid', dropped: [] };
    }
    return stage(dir, packFile, support);
}

/** 渲染进程传来的引擎能力（数组形态）→ spec 的 EngineSupport（Map）；形状不对返回 null */
function readSupport(raw: IEffectEngineSupport): EngineSupport | null {
    if (!raw || !Number.isInteger(raw.chainVersion) || raw.chainVersion < 1) return null;
    if (!Array.isArray(raw.builtins)) return null;
    const builtins = new Map<string, readonly BuiltinKnobSpec[]>();
    for (const item of raw.builtins) {
        if (item && typeof item.id === 'string' && Array.isArray(item.knobs)) {
            builtins.set(item.id, item.knobs);
        }
    }
    return { chainVersion: raw.chainVersion, builtins };
}

function prepareImport(
    source: EffectPackImportSource,
    rawSupport: IEffectEngineSupport,
): Promise<IEffectPackImportPreview> {
    const support = readSupport(rawSupport);
    if (!support) return Promise.resolve({ ok: false, error: 'engineUnavailable', dropped: [] });
    if (source && typeof (source as { path?: unknown }).path === 'string') {
        return prepareLocal((source as { path: string }).path, support);
    }
    if (source && typeof (source as { url?: unknown }).url === 'string') {
        return prepareRemote((source as { url: string }).url, support);
    }
    if (source && typeof (source as { apoPath?: unknown }).apoPath === 'string') {
        return prepareApo((source as { apoPath: string }).apoPath, support);
    }
    return Promise.resolve({ ok: false, error: 'invalid', dropped: [] });
}

/** 确认导入：落盘并返回已安装形态；token 已失效返回 null */
async function confirmImport(token: string): Promise<IInstalledEffectPack | null> {
    const item = staged.get(token);
    if (!item) return null;
    staged.delete(token);
    try {
        await installStaged(item.pack.id, item.packFile, path.join(item.dir, 'ir'), item.irSha1s);
        return item.pack;
    } finally {
        await fsp.rm(item.dir, { recursive: true, force: true }).catch(() => {});
    }
}

async function cancelImport(token: string): Promise<void> {
    const item = staged.get(token);
    if (!item) return;
    staged.delete(token);
    await fsp.rm(item.dir, { recursive: true, force: true }).catch(() => {});
}

// ─── 暴露 API ───

const mod = {
    prepareImport,
    confirmImport,
    cancelImport,
    loadInstalledPacks: async (
        rawSupport: IEffectEngineSupport,
    ): Promise<IInstalledEffectPack[]> => {
        const support = readSupport(rawSupport);
        return support ? loadInstalledPacks(support) : [];
    },
    exportPack: (destPath: string, pack: IEffectPackExport) => exportPack(destPath, pack),
    deletePack,
    checkIndex,
    readIr,
    takeRemoteInstalls: (): Promise<string[]> => ipcRenderer.invoke(IPC.TAKE_REMOTE_INSTALLS),
    onRemoteInstall: (callback: (url: string) => void) => {
        ipcRenderer.on(IPC.REMOTE_INSTALL, (_evt, url: string) => callback(url));
    },
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
