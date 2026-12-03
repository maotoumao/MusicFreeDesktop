/**
 * pluginManager — 安装、更新时替换插件
 *
 * 插件换了 hash 时把旧 hash 的用户变量、排序和存储交给新 hash。
 * 更新时先把旧数据复制到新 hash 再加载新代码，新代码加载时就能读到；没通过就清掉新 hash，旧版本不受影响。
 * 写盘失败只记日志（与其他 meta、存储写入一致），不让安装、更新失败。
 */

import fs from 'fs';
import path from 'path';
import { nanoid } from 'nanoid';
import { compare } from 'compare-versions';
import type { IInstallPluginResult, IPluginMetaAll } from '@appTypes/infra/pluginManager';
import { executePluginCode, extractPluginDelegate, type ISandboxOptions } from './pluginSandbox';
import type { PluginStorage } from './pluginStorage';

/** 已加载的插件记录 */
export interface ILoadedPlugin {
    /** 插件实例（含方法） */
    instance: IPlugin.IPluginInstance;
    /** 插件代码哈希 */
    hash: string;
    /** 可序列化的代理对象 */
    delegate: IPlugin.IPluginDelegate;
}

/** PluginManager 交给替换流程的内部状态 */
export interface IPluginUpdateHost {
    plugins: Map<string, ILoadedPlugin>;
    storage: PluginStorage;
    pluginBasePath: string;
    meta: IPluginMetaAll;
    saveMeta(): void;
    skipVersionCheck(): boolean;
    buildSandboxOptions(hash: string): ISandboxOptions;
    findPluginByPlatform(platform: string): ILoadedPlugin | undefined;
    removePluginFile(loaded: ILoadedPlugin): void;
}

type IResult = IInstallPluginResult;

/**
 * 安装一份新代码（hash 未安装过）。同 platform 已有插件时，新版本更高才替换，
 * 用户变量、排序和存储交给新版本（旧数据优先）。
 */
export function installPluginCode(host: IPluginUpdateHost, code: string, hash: string): IResult {
    const { storage, meta } = host;
    const filePath = path.join(host.pluginBasePath, `${nanoid()}.js`);
    let installed = false;
    try {
        // 写入文件，在沙箱中执行（使用真实路径，避免重复执行）
        fs.writeFileSync(filePath, code, 'utf-8');
        const instance = executePluginCode(
            code,
            hash,
            storage,
            filePath,
            host.buildSandboxOptions(hash),
        );
        if (!instance) {
            return { success: false, message: 'Failed to parse plugin' };
        }
        const delegate = extractPluginDelegate(instance, hash);

        // 检查是否有同平台的旧版插件
        const existing = host.findPluginByPlatform(instance.platform);
        if (existing) {
            // 版本比较：仅在新版本更高时安装（可通过配置跳过）
            if (
                !host.skipVersionCheck() &&
                existing.instance.version &&
                instance.version &&
                compare(existing.instance.version, instance.version, '>')
            ) {
                return {
                    success: false,
                    upToDate: true,
                    message: `Existing version ${existing.instance.version} >= ${instance.version}`,
                };
            }
        }
        installed = true;

        if (existing) {
            // 存储并入新 hash（旧数据优先）；meta 整份沿用正在用的插件的，
            // 新 hash 下残留的旧 meta 丢弃（缺省字段即默认值，不能被残留的 enabled 等补上）
            storage.copyNamespace(existing.hash, hash);
            storage.clearPlugin(existing.hash);
            if (meta[existing.hash]) {
                meta[hash] = meta[existing.hash];
            } else {
                delete meta[hash];
            }
            delete meta[existing.hash];
            host.saveMeta();

            host.removePluginFile(existing);
            host.plugins.delete(existing.hash);
        }

        host.plugins.set(hash, { instance, hash, delegate });
        return { success: true };
    } finally {
        if (!installed) {
            // 没装上：删掉文件和新代码加载时写下的存储（这个 hash 没有已加载的插件在用）
            storage.clearPlugin(hash);
            removeFileQuietly(filePath);
        }
    }
}

/**
 * 用下载到的新代码替换已加载的插件（newHash 与当前 hash 不同）。
 * 新版本加载前先把 meta 和存储复制到新 hash，它加载时就能读到旧数据；没通过就清掉新 hash。
 */
export function applyPluginUpdate(
    host: IPluginUpdateHost,
    loaded: ILoadedPlugin,
    newCode: string,
    newHash: string,
): IResult {
    const { storage, meta } = host;
    const hash = loaded.hash;
    // 下载期间插件可能已被卸载或被另一次更新替换
    if (host.plugins.get(hash) !== loaded) {
        return { success: false, message: 'Plugin not found' };
    }

    // 新代码与另一个已安装的插件相同：不能把本插件的数据并到别人名下
    if (host.plugins.has(newHash)) {
        return { success: false, message: 'Plugin already installed' };
    }

    // 以下到替换完成都是同步执行，不会和其他调用交错
    const previousMeta = meta[newHash];
    storage.copyNamespace(hash, newHash);
    if (meta[hash]) {
        meta[newHash] = JSON.parse(JSON.stringify(meta[hash]));
    }

    const filePath = path.join(host.pluginBasePath, `${nanoid()}.js`);
    let updated = false;
    try {
        const instance = executePluginCode(
            newCode,
            newHash,
            storage,
            filePath,
            host.buildSandboxOptions(newHash),
        );
        if (!instance) {
            return { success: false, message: 'Failed to parse new plugin version' };
        }

        // 更新地址给出的是另一个平台的插件：不当作本插件的新版本
        if (instance.platform !== loaded.instance.platform) {
            return { success: false, message: 'Plugin platform changed' };
        }

        // 版本比较（如有版本号，可通过配置跳过）
        if (
            !host.skipVersionCheck() &&
            loaded.instance.version &&
            instance.version &&
            compare(loaded.instance.version, instance.version, '>=')
        ) {
            return {
                success: false,
                upToDate: true,
                message: `Current ${loaded.instance.version} >= new ${instance.version}`,
            };
        }

        const delegate = extractPluginDelegate(instance, newHash);
        fs.writeFileSync(filePath, newCode, 'utf-8');
        updated = true;

        // 新版本已基于复制过去的数据加载，删掉旧 hash 的数据
        storage.clearPlugin(hash);
        delete meta[hash];
        host.saveMeta();

        host.removePluginFile(loaded);
        host.plugins.delete(hash);
        host.plugins.set(newHash, { instance, hash: newHash, delegate });
        return { success: true };
    } finally {
        if (!updated) {
            storage.clearPlugin(newHash);
            if (previousMeta) {
                meta[newHash] = previousMeta;
            } else {
                delete meta[newHash];
            }
            removeFileQuietly(filePath);
        }
    }
}

/** 删除文件，不存在或删不掉时忽略 */
function removeFileQuietly(filePath: string): void {
    try {
        fs.rmSync(filePath, { force: true });
    } catch {
        /* ignore */
    }
}
