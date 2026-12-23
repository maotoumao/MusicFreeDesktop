/**
 * pluginManager — 启动时读取已安装的插件
 *
 * 代码没变的插件用缓存里的探测结果，不执行；新增或改动过的才探测。
 */

import fs from 'fs';
import path from 'path';
import { compare } from 'compare-versions';
import { PluginRuntimeError } from '@infra/pluginHost/main/host/runtimeErrors';
import type { LoadedPlugin, RuntimePool } from '@infra/pluginHost/main/host/runtimePool';
import { computeHash, createLoadedPlugin, type ILoadedPlugin } from './loadedPlugin';
import { writeFileAtomicSync } from './dataFile';

/** 正在写、还没改名的插件文件 */
export const TEMP_SUFFIX = '.js.tmp';

/** 缓存格式版本：探测取哪些字段、认哪些方法变了就加一，旧缓存作废后全部重新探测 */
const CACHE_VERSION = 1;

/** 缓存里的探测结果：hash → 结果 */
type ProbeCache = Record<string, LoadedPlugin>;

interface IInstalledPlugins {
    plugins: ILoadedPlugin[];
    /** 与 plugins 里某个同 platform 而落选的 */
    losers: ILoadedPlugin[];
    /** 没有插件因为超时、运行时故障而这次没认出来 */
    isComplete: boolean;
}

export async function readInstalledPlugins(
    dir: string,
    runtime: Pick<RuntimePool, 'call' | 'probe'>,
    cache: ProbeCache,
    isReserved: (platform: string) => boolean,
): Promise<IInstalledPlugins> {
    const names = await fs.promises.readdir(dir);
    let isComplete = true;
    const seen = new Set<string>();

    const read = async (name: string): Promise<ILoadedPlugin | null> => {
        const filePath = path.join(dir, name);
        try {
            const code = await fs.promises.readFile(filePath, 'utf-8');
            const hash = computeHash(code);
            // 内容相同的文件只认一个
            if (seen.has(hash)) return null;
            seen.add(hash);
            const cached = isProbeResult(cache[hash]) ? cache[hash] : undefined;
            const probed = cached ?? (await runtime.probe(code));
            const plugin = createLoadedPlugin(runtime, probed, hash, filePath);
            if (!isReserved(plugin.instance.platform)) return plugin;
            console.error(`[PluginManager] ${name} uses a reserved platform`);
        } catch (err) {
            const isBroken = err instanceof PluginRuntimeError && err.code === 'SOURCE_ERROR';
            if (!isBroken) isComplete = false;
            console.error(`[PluginManager] Failed to load plugin file ${name}:`, err);
        }
        return null;
    };

    for (const name of names)
        if (name.endsWith(TEMP_SUFFIX))
            await fs.promises.rm(path.join(dir, name), { force: true }).catch(console.error);
    const found = await Promise.all(names.filter((name) => name.endsWith('.js')).map(read));

    // 更新到一半被杀会留下新旧两份，用户也可能手工放进来一份：留版本高的，分不出高低时留缓存里已有的
    const winners = new Map<string, ILoadedPlugin>();
    const losers: ILoadedPlugin[] = [];
    for (const plugin of found) {
        if (!plugin) continue;
        const { platform } = plugin.instance;
        const rival = winners.get(platform);
        if (rival && !isBetter(plugin, rival, cache)) {
            losers.push(plugin);
            continue;
        }
        if (rival) losers.push(rival);
        winners.set(platform, plugin);
    }
    return { plugins: [...winners.values()], losers, isComplete };
}

function isBetter(plugin: ILoadedPlugin, rival: ILoadedPlugin, cache: ProbeCache): boolean {
    const [version, rivalVersion] = [plugin.instance.version, rival.instance.version];
    try {
        if (compare(version, rivalVersion, '>')) return true;
        if (compare(version, rivalVersion, '<')) return false;
    } catch {
        // 缺版本号或写得不规范
    }
    return !!cache[plugin.hash] && !cache[rival.hash];
}

const isProbeResult = (it?: LoadedPlugin): boolean =>
    typeof it?.meta?.platform === 'string' && Array.isArray(it.supportedMethods);

/** 正式加载前读源码；登记之后文件被换过的不能用，用户变量和存储是给原来那份的 */
export async function readPluginSource({ hash, instance }: ILoadedPlugin): Promise<string> {
    const code = await fs.promises.readFile(instance._path, 'utf-8');
    if (computeHash(code) !== hash) throw new Error('Plugin file has changed');
    return code;
}

/** 缓存随时可以重建：读不出来、格式不对都当作没有 */
export function readProbeCache(cachePath: string): ProbeCache {
    try {
        const { version, probes } = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
        return version === CACHE_VERSION ? (probes ?? {}) : {};
    } catch {
        return {};
    }
}

/** plugins 供 preload 首帧渲染，probes 供下次启动 */
export function writePluginCache(cachePath: string, loaded: ILoadedPlugin[]): void {
    const probes: ProbeCache = {};
    for (const { hash, probed } of loaded) if (probed) probes[hash] = probed;
    writeFileAtomicSync(
        cachePath,
        JSON.stringify({
            version: CACHE_VERSION,
            plugins: loaded.map((it) => it.delegate),
            probes,
        }),
    );
}
