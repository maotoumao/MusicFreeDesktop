/** 插件运行时池的桌面装配：接上插件宿主、环境信息、存储和日志 */

import { app } from 'electron';
import type { IAppConfigReader } from '@appTypes/infra/appConfig';
import type { PluginRuntimeErrorCode } from '@infra/pluginHost/main/host/runtimeErrors';
import type { RuntimeBridge } from '@infra/pluginHost/main/host/runtimeBridge';
import { RuntimePool } from '@infra/pluginHost/main/host/runtimePool';
import type { PluginStorage } from './pluginStorage';

/** 告诉插件「返回这些新字段宿主会读」；静态只读，缺失的插件按不支持处理 */
const HOST_CAPABILITIES = {
    /** getLyric 返回的结构化歌词（`lines`）会被读取 */
    structuredLyric: true,
};

interface IPluginRuntimeDeps {
    bridge: RuntimeBridge;
    storage: PluginStorage;
    appConfigReader: IAppConfigReader;
    /** 存储按插件 hash 分，运行时池按 platform 认插件 */
    findHash(platform: string): string | undefined;
    getPlayingPlatform(): string | undefined;
    onRefuse(): void;
}

export function createPluginRuntime(deps: IPluginRuntimeDeps): RuntimePool {
    const { bridge, storage, appConfigReader, findHash, getPlayingPlatform, onRefuse } = deps;
    const pool = new RuntimePool({
        bridge,
        store: {
            read: (platform) => storage.getAll(findHash(platform)!),
            set: (platform, key, value) => storage.setItem(findHash(platform)!, key, value),
            remove: (platform, key) => storage.removeItem(findHash(platform)!, key),
            clear: (platform) => storage.clearPlugin(findHash(platform)!),
        },
        getHostInfo: () => ({
            appVersion: globalContext.appVersion,
            os: process.platform,
            lang: appConfigReader.getConfigByKey('normal.language') ?? '',
            capabilities: HOST_CAPABILITIES,
            verbose: !app.isPackaged,
        }),
        getPlayingPlatform,
        onRefuse,
        onLog: (platform, level, args) => console[level](`[plugin:${platform ?? '?'}]`, ...args),
    });
    appConfigReader.onConfigUpdated((patch) => {
        if ('normal.language' in patch) pool.pushLang();
    });
    return pool;
}

const UNAVAILABLE: Partial<Record<PluginRuntimeErrorCode, IPlugin.PluginUnavailableReason>> = {
    SOURCE_ERROR: 'parseError',
    PLUGIN_SUSPENDED: 'suspended',
};

/** 本次启动内不再加载的插件，附上给界面看的原因 */
export function withStatus(
    delegate: IPlugin.IPluginDelegate,
    refusal: PluginRuntimeErrorCode | undefined,
): IPlugin.IPluginDelegate {
    return refusal ? { ...delegate, unavailable: UNAVAILABLE[refusal] ?? 'loadFailed' } : delegate;
}
