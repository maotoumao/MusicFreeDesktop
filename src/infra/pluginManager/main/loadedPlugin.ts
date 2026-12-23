/**
 * pluginManager — 已登记的插件
 *
 * 插件代码在隔离的运行时里执行（见 pluginHost），这里只有它的静态字段，方法都是转发到运行时的代理。
 */

import crypto from 'crypto';
import type { LoadedPlugin, RuntimePool } from '@infra/pluginHost/main/host/runtimePool';
import { toInternalHints, toInternalMethodName, toInternalSearchTypes } from './normalizer';

/** 已登记的插件记录 */
export interface ILoadedPlugin {
    /** 插件的静态字段和方法 */
    instance: IPlugin.IPluginInstance;
    /** 插件代码哈希 */
    hash: string;
    /** 可序列化的代理对象 */
    delegate: IPlugin.IPluginDelegate;
    /** 探测时取到的原始结果，写进缓存，下次启动不用再执行；内建插件没有 */
    probed?: LoadedPlugin;
}

/** 计算代码的 SHA256 哈希 */
export function computeHash(code: string): string {
    return crypto.createHash('sha256').update(code).digest('hex');
}

/** 用探测结果建插件记录；首次调用方法时才真正加载 */
export function createLoadedPlugin(
    runtime: Pick<RuntimePool, 'call'>,
    probed: LoadedPlugin,
    hash: string,
    filePath: string,
): ILoadedPlugin {
    const meta = probed.meta as unknown as IPlugin.IPluginDefine;
    const { platform, userVariables } = meta;
    const methods = probed.supportedMethods.map((method) => [
        method,
        (...args: unknown[]) => runtime.call(platform, hash, method, args),
    ]);
    const instance: IPlugin.IPluginInstance = {
        ...meta,
        // 只保留有 key 的项
        ...(Array.isArray(userVariables) && {
            userVariables: userVariables.filter((it) => it?.key),
        }),
        ...Object.fromEntries(methods),
        _path: filePath,
    };
    return { instance, hash, delegate: extractPluginDelegate(instance, hash), probed };
}

/**
 * 从插件实例中提取 delegate（序列化安全的纯数据对象）。
 * delegate 不包含函数，可安全传递到渲染进程。
 *
 * @param instance 插件实例
 * @param hash 插件代码哈希
 */
export function extractPluginDelegate(
    instance: IPlugin.IPluginInstance,
    hash: string,
): IPlugin.IPluginDelegate {
    // 提取支持的方法名列表（旧插件的歌单方法名换成对应的新名）
    const supportedMethod: string[] = [];
    for (const key of Object.keys(instance)) {
        const name = toInternalMethodName(key);
        if (typeof (instance as any)[key] === 'function' && !supportedMethod.includes(name)) {
            supportedMethod.push(name);
        }
    }

    // 深拷贝纯数据部分
    const raw: Record<string, any> = {};
    for (const key of Object.keys(instance)) {
        if (typeof (instance as any)[key] !== 'function') {
            raw[key] = (instance as any)[key];
        }
    }

    const data = JSON.parse(JSON.stringify(raw));
    const delegate: IPlugin.IPluginDelegate = {
        ...data,
        hints: toInternalHints(data.hints),
        supportedSearchType: toInternalSearchTypes(raw.supportedSearchType),
        supportedMethod,
        hash,
        path: instance._path,
    };

    return delegate;
}
