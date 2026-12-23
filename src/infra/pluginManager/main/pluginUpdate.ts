/**
 * pluginManager — 安装、更新时替换插件
 *
 * 先在临时运行时里探测新代码（没有用户变量和已有数据），通过了才提交；新代码下次调用时再正式加载。
 * 插件换了 hash 时把旧 hash 的用户变量、排序和存储交给新 hash；任何一步没成功都退回去，旧版本不受影响。
 */

import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { compare } from 'compare-versions';
import type { RuntimePool } from '@infra/pluginHost/main/host/runtimePool';
import type { IInstallPluginResult, IPluginMetaAll } from '@appTypes/infra/pluginManager';
import { createLoadedPlugin, type ILoadedPlugin } from './loadedPlugin';
import { TEMP_SUFFIX } from './pluginLoader';
import type { PluginStorage } from './pluginStorage';

/** PluginManager 交给替换流程的内部状态 */
export interface IPluginUpdateHost {
    runtime: Pick<RuntimePool, 'probe' | 'drain' | 'call'>;
    /** 已登记的插件，只读；登记走 addPlugin */
    plugins: ReadonlyMap<string, ILoadedPlugin>;
    storage: PluginStorage;
    pluginBasePath: string;
    meta: IPluginMetaAll;
    /** 返回是否写入成功 */
    saveMeta(): boolean;
    skipVersionCheck(): boolean;
    isReserved(platform: string): boolean;
    findPluginByPlatform(platform: string): ILoadedPlugin | undefined;
    /** 登记插件；同 platform 已有时换成这一份 */
    addPlugin(plugin: ILoadedPlugin): void;
}

type IResult = IInstallPluginResult;

/**
 * 安装一份新代码（hash 未安装过）。同 platform 已有插件时，新版本不低于它才替换，
 * 用户变量、排序和存储交给新版本。
 */
export async function installPluginCode(
    host: IPluginUpdateHost,
    code: string,
    hash: string,
): Promise<IResult> {
    const next = await probe(host, code, hash);
    const { platform, version } = next.instance;
    if (host.isReserved(platform)) {
        return { success: false, message: 'Plugin platform is reserved' };
    }

    const existing = host.findPluginByPlatform(platform);
    // 版本比较：已装版本更高时不装（可通过配置跳过）
    if (
        !host.skipVersionCheck() &&
        existing?.instance.version &&
        version &&
        compare(existing.instance.version, version, '>')
    ) {
        return {
            success: false,
            upToDate: true,
            message: `Existing version ${existing.instance.version} > ${version}`,
        };
    }
    if (existing) return replacePlugin(host, existing, next, code);
    // 探测期间另一次安装装好了同一份
    if (host.plugins.has(hash)) return { success: false, upToDate: true };

    writePluginFile(next, code);
    host.addPlugin(next);
    return { success: true };
}

/** 用下载到的新代码替换已登记的插件（newHash 与当前 hash 不同） */
export async function applyPluginUpdate(
    host: IPluginUpdateHost,
    current: ILoadedPlugin,
    newCode: string,
    newHash: string,
): Promise<IResult> {
    const next = await probe(host, newCode, newHash);
    const { platform, version } = next.instance;
    // 更新地址给出的是另一个平台的插件：不当作本插件的新版本
    if (platform !== current.instance.platform) {
        return { success: false, message: 'Plugin platform changed' };
    }

    // 版本比较（如有版本号，可通过配置跳过）
    if (
        !host.skipVersionCheck() &&
        current.instance.version &&
        version &&
        compare(current.instance.version, version, '>=')
    ) {
        return {
            success: false,
            upToDate: true,
            message: `Current ${current.instance.version} >= new ${version}`,
        };
    }
    return replacePlugin(host, current, next, newCode);
}

async function probe(host: IPluginUpdateHost, code: string, hash: string): Promise<ILoadedPlugin> {
    const probed = await host.runtime.probe(code);
    const filePath = path.join(host.pluginBasePath, `${nanoid()}.js`);
    return createLoadedPlugin(host.runtime, probed, hash, filePath);
}

/**
 * 顺序保证在任何一步被杀都不丢插件和数据：新 hash 的数据先落盘，再放新文件，再删旧文件。
 * 中间状态是新旧两份并存且数据都完整，下次启动留一份（见 pluginLoader）。
 */
async function replacePlugin(
    host: IPluginUpdateHost,
    current: ILoadedPlugin,
    next: ILoadedPlugin,
    code: string,
): Promise<IResult> {
    const { storage, meta } = host;
    // 等旧实例写过的存储都收到
    await host.runtime.drain(current.instance.platform);

    // 以下到替换完成都是同步执行。前面等待期间同一份可能已经装好，插件也可能已被卸载或被另一次更新替换
    if (host.plugins.has(next.hash)) return { success: false, upToDate: true };
    if (host.plugins.get(current.hash) !== current) {
        return { success: false, message: 'Plugin not found' };
    }

    const previousMeta = meta[next.hash];
    const rollback = (): void => {
        storage.clearPlugin(next.hash);
        if (previousMeta) meta[next.hash] = previousMeta;
        else delete meta[next.hash];
        host.saveMeta();
        // 删不掉的话下次启动会选中它，到时再接过旧的那份的数据（见 dropDuplicate）
        fs.rmSync(next.instance._path, { force: true });
    };
    try {
        if (!copyPluginData(host, current.hash, next.hash))
            throw new Error('Failed to save plugin data');

        writePluginFile(next, code);
        fs.rmSync(current.instance._path, { force: true });
    } catch (err) {
        rollback();
        throw err;
    }

    storage.clearPlugin(current.hash);
    delete meta[current.hash];
    host.saveMeta();
    host.addPlugin(next);
    return { success: true };
}

/** 把数据整份交给另一个 hash，返回是否都已落盘；对方原有的丢弃，不能混进来 */
function copyPluginData({ storage, meta, saveMeta }: IPluginUpdateHost, from: string, to: string) {
    storage.replaceNamespace(from, to);
    if (meta[from]) meta[to] = { ...meta[from] };
    else delete meta[to];
    return storage.flush() && saveMeta();
}

/**
 * 启动时同 platform 的文件只留一份，删掉落选的。留下的那份没有的存储、用户变量和设置，从落选的接过来
 * （比如用户手工放进来一份新的）；数据没读到、没存成、文件删不掉时先都留着，下次启动再处理
 */
export function dropDuplicate(host: IPluginUpdateHost, loser: ILoadedPlugin): void {
    const { storage, meta } = host;
    const kept = host.findPluginByPlatform(loser.instance.platform)!;
    const isEmpty = (record?: object) => !Object.keys(record ?? {}).length;
    if (isEmpty(storage.getAll(kept.hash))) storage.replaceNamespace(loser.hash, kept.hash);
    if (meta[loser.hash]) {
        const { userVariables, ...own } = meta[kept.hash] ?? {};
        meta[kept.hash] = { ...meta[loser.hash], ...own };
        if (!isEmpty(userVariables)) meta[kept.hash].userVariables = userVariables;
    }
    if (!storage.flush() || !host.saveMeta()) return;
    try {
        fs.rmSync(loser.instance._path, { force: true });
    } catch (err) {
        console.error('[PluginManager] Failed to remove duplicate plugin:', err);
        return;
    }
    storage.clearPlugin(loser.hash);
    delete meta[loser.hash];
    host.saveMeta();
}

/** 先写临时文件再改名：启动时扫描到的 .js 一定是完整的 */
function writePluginFile({ instance }: ILoadedPlugin, code: string): void {
    const tempPath = instance._path.replace(/\.js$/, TEMP_SUFFIX);
    try {
        fs.writeFileSync(tempPath, code, 'utf-8');
        fs.renameSync(tempPath, instance._path);
    } catch (err) {
        fs.rmSync(tempPath, { force: true });
        throw err;
    }
}
