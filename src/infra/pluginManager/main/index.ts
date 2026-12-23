/**
 * pluginManager — 主进程层
 *
 * 管理插件的完整生命周期：
 * - 插件加载：从磁盘读取 .js 文件，在隔离的运行时里执行（见 pluginHost）
 * - 插件安装/卸载/更新：支持 URL 和本地路径
 * - 插件方法调用：统一入口 callPluginMethod，含标准化处理
 * - 插件缓存：生成 .plugin-cache.json 供 preload 首帧渲染，代码没变的插件下次启动不用再执行
 * - 内建插件注册：支持 registerBuiltinPlugin
 *
 * 遵循 infra 模块规范：class 单例 + setup() 幂等初始化。
 */

import fs from 'fs';
import path from 'path';
import { ipcMain } from 'electron';
import axios from 'axios';
import type { RuntimeBridge } from '@infra/pluginHost/main/host/runtimeBridge';
import type { RuntimePool } from '@infra/pluginHost/main/host/runtimePool';
import type { IWindowManager } from '@appTypes/main/windowManager';
import type {
    ICallPluginMethodParams,
    IInstallPluginResult,
    IPluginMetaAll,
    IPluginUpdateResult,
} from '@appTypes/infra/pluginManager';
import {
    IPC_CALL_PLUGIN_METHOD,
    IPC_INSTALL_PLUGIN,
    IPC_UNINSTALL_PLUGIN,
    IPC_UNINSTALL_ALL_PLUGINS,
    IPC_UPDATE_PLUGIN,
    IPC_UPDATE_ALL_PLUGINS,
    IPC_GET_ALL_PLUGINS,
    IPC_SET_PLUGIN_META,
    IPC_BATCH_SET_PLUGIN_META,
    IPC_GET_ALL_PLUGIN_META,
    IPC_PLUGIN_LIST_CHANGED,
    IPC_GET_LYRIC,
    IPC_GET_MEDIA_SOURCE,
    PLUGIN_DIR_NAME,
    PLUGIN_CACHE_FILE_NAME,
    PLUGIN_META_FILE_NAME,
} from '../common/constant';
import { computeHash, extractPluginDelegate, type ILoadedPlugin } from './loadedPlugin';
import {
    readInstalledPlugins,
    readPluginSource,
    readProbeCache,
    writePluginCache,
} from './pluginLoader';
import { createPluginRuntime, withStatus } from './pluginRuntime';
import { PluginStorage } from './pluginStorage';
import { methodNormalizers, toInternalMethodName } from './normalizer';
import type { IAppConfigReader } from '@appTypes/infra/appConfig';
import type { IMediaMetaProvider } from '@appTypes/infra/mediaMeta';
import type { IMusicItemProvider } from '@appTypes/infra/playlist';
import { getLyricAdapter, type IGetLyricParams } from './getLyricAdapter';
import { getMediaSourceAdapter, type IGetMediaSourceAdapterParams } from './getMediaSourceAdapter';
import { importLegacyMeta } from './legacyPluginMeta';
import { searchWithPluginType } from './legacyPlaylistSearch';
import {
    applyPluginUpdate,
    dropDuplicate,
    installPluginCode,
    type IPluginUpdateHost,
} from './pluginUpdate';
import { readRecordSync, writeFileAtomicSync } from './dataFile';

/** 是否为 http(s) 地址（与安装时判断远程地址的方式一致） */
function isHttpUrl(value: string): boolean {
    return value.startsWith('http://') || value.startsWith('https://');
}

class PluginManager {
    private isSetup = false;
    private windowManager: IWindowManager | null = null;
    private pluginStorage: PluginStorage | null = null;
    private runtime!: RuntimePool;
    private appConfigReader: IAppConfigReader | null = null;
    private mediaMeta!: IMediaMetaProvider;
    private musicItemProvider!: IMusicItemProvider;

    /** hash → ILoadedPlugin */
    private plugins = new Map<string, ILoadedPlugin>();

    /** 内建插件注册表：platform → instance */
    private builtinPlugins = new Map<string, IPlugin.IPluginInstance>();

    /** 插件 meta（排序、用户变量） */
    private pluginMeta: IPluginMetaAll = {};
    /** 原有 meta 没读出来时不能写，否则会盖掉全部插件的设置 */
    private canSaveMeta = true;

    /** 插件目录路径 */
    private pluginBasePath = '';

    /** 缓存文件路径 */
    private cachePath = '';

    /** meta 文件路径 */
    private metaPath = '';

    /** 异步加载完成的 Promise */
    private pluginsReadyPromise: Promise<void> | null = null;

    /**
     * 初始化模块。
     * setup 同步注册 IPC handler，loadAllPlugins 异步执行。
     */
    public setup(deps: {
        appConfigReader: IAppConfigReader;
        mediaMeta: IMediaMetaProvider;
        musicItemProvider: IMusicItemProvider;
        runtimeBridge: RuntimeBridge;
        /** 当前播放的歌曲 */
        getCurrentMusic: () => { platform: string } | null | undefined;
        windowManager?: IWindowManager;
    }): void {
        if (this.isSetup) return;

        this.appConfigReader = deps.appConfigReader;
        this.mediaMeta = deps.mediaMeta;
        this.musicItemProvider = deps.musicItemProvider;
        this.windowManager = deps.windowManager ?? null;

        const userDataPath = globalContext.appPath.userData;

        // 初始化路径
        this.pluginBasePath = path.join(userDataPath, PLUGIN_DIR_NAME);
        this.cachePath = path.join(userDataPath, PLUGIN_CACHE_FILE_NAME);
        this.metaPath = path.join(userDataPath, PLUGIN_META_FILE_NAME);

        // 确保插件目录存在
        if (!fs.existsSync(this.pluginBasePath)) {
            fs.mkdirSync(this.pluginBasePath, { recursive: true });
        }

        // 初始化插件存储
        this.pluginStorage = new PluginStorage(userDataPath);
        this.runtime = createPluginRuntime({
            bridge: deps.runtimeBridge,
            storage: this.pluginStorage,
            appConfigReader: deps.appConfigReader,
            findHash: (platform) => this.findPluginByPlatform(platform)?.hash,
            getPlayingPlatform: () => {
                const plugin = this.findPluginByPlatform(deps.getCurrentMusic()?.platform);
                if (!plugin) return undefined;
                const hash = this.resolveSourceRedirectHash(plugin.hash);
                return this.plugins.get(hash)?.instance.platform;
            },
            onStatusChange: () => this.broadcastPlugins(),
        });

        // 加载 meta
        this.loadMeta();

        // 注册 IPC handler
        this.registerIpcHandlers();

        // 异步加载全部插件
        this.pluginsReadyPromise = this.loadAllPlugins();

        this.isSetup = true;
    }

    /** 设置 windowManager（延迟注入） */
    public setWindowManager(windowManager: IWindowManager): void {
        this.windowManager = windowManager;
    }

    /** 等待所有插件加载完成 */
    public async whenReady(): Promise<void> {
        await this.pluginsReadyPromise;
    }

    /**
     * 获取媒体源（主进程内部调用，供 downloadManager 等模块通过 DI 使用）。
     * 包含音质回退、重试和音源重定向逻辑。
     */
    public async getMediaSource(
        musicItem: IMusic.IMusicItem,
        quality: IMusic.IQualityKey,
        qualityOrder: IMusic.IQualityKey[],
        qualityFallbackOrder: 'higher' | 'lower',
    ): Promise<import('@appTypes/infra/pluginManager').IGetMediaSourceResult | null> {
        await this.pluginsReadyPromise;
        const plugin = this.findPluginByPlatform(musicItem.platform);
        // 找不到插件时 hash 为空，adapter 直接按下载规则用条目自带的音源
        const hash = plugin ? this.resolveSourceRedirectHash(plugin.hash) : '';
        return getMediaSourceAdapter(
            { musicItem, quality, qualityOrder, qualityFallbackOrder, hash, downloadable: true },
            (p) => this.callPluginMethod(p),
        );
    }

    /**
     * 注册内建插件。
     * 业务层调用此方法注册本地插件等内建插件。
     * 内建插件不从磁盘加载，hash 和 path 由调用方指定。
     */
    public registerBuiltinPlugin(instance: IPlugin.IPluginInstance, hash: string): void {
        this.builtinPlugins.set(instance.platform, instance);

        const delegate = extractPluginDelegate(instance, hash);
        // 启动期间只登记，等插件都读完再一起发布
        this.pluginsReadyPromise = this.pluginsReadyPromise.then(() => {
            this.plugins.set(hash, { instance, hash, delegate });
            this.onPluginListChanged();
        });
    }

    /** 应用退出时调用 */
    public dispose(): void {
        this.pluginStorage?.flush();
    }

    // ─── 安装/卸载/更新 ───

    /**
     * 安装插件：支持 URL（http/https）、本地 .js 文件、或包含 plugins 数组的 .json 文件。
     * JSON 格式：{ plugins: [{ url: "https://..." }, ...] }
     */
    public async installPlugin(urlOrPath: string): Promise<IInstallPluginResult> {
        // JSON 批量安装支持（扩展名不区分大小写，和安装弹窗识别插件文件的规则一致）
        if (urlOrPath.toLowerCase().endsWith('.json')) {
            return this.installPluginsFromJson(urlOrPath);
        }

        return this.installSinglePlugin(urlOrPath);
    }

    // ─── IPC 注册 ───

    private registerIpcHandlers(): void {
        // 调用插件方法（需等待插件加载完成）
        ipcMain.handle(IPC_CALL_PLUGIN_METHOD, async (_evt, params: ICallPluginMethodParams) => {
            await this.pluginsReadyPromise;
            return this.callPluginMethod(params);
        });

        // 安装插件（需等待插件加载完成，以正确判断重复/版本）
        ipcMain.handle(IPC_INSTALL_PLUGIN, async (_evt, urlOrPath: string) => {
            await this.pluginsReadyPromise;
            return this.installPlugin(urlOrPath);
        });

        // 卸载插件
        ipcMain.handle(IPC_UNINSTALL_PLUGIN, async (_evt, hash: string) => {
            await this.pluginsReadyPromise;
            return this.uninstallPlugin(hash);
        });

        // 卸载全部非内建插件
        ipcMain.handle(IPC_UNINSTALL_ALL_PLUGINS, async () => {
            await this.pluginsReadyPromise;
            return this.uninstallAllPlugins();
        });

        // 更新插件
        ipcMain.handle(IPC_UPDATE_PLUGIN, async (_evt, hash: string) => {
            await this.pluginsReadyPromise;
            return this.updatePlugin(hash);
        });

        // 批量更新
        ipcMain.handle(IPC_UPDATE_ALL_PLUGINS, async () => {
            await this.pluginsReadyPromise;
            return this.updateAllPlugins();
        });

        // 获取所有插件 delegate（需等待加载完成以返回完整列表）
        ipcMain.handle(IPC_GET_ALL_PLUGINS, async () => {
            await this.pluginsReadyPromise;
            return this.getAllPluginDelegates();
        });

        // 设置插件 meta
        ipcMain.handle(
            IPC_SET_PLUGIN_META,
            (_evt, hash: string, meta: Partial<IPlugin.IPluginMeta>) => {
                this.setPluginMeta(hash, meta);
            },
        );

        // 批量设置插件 meta（单次落盘）
        ipcMain.handle(
            IPC_BATCH_SET_PLUGIN_META,
            (_evt, updates: Array<{ hash: string; meta: Partial<IPlugin.IPluginMeta> }>) => {
                this.batchSetPluginMeta(updates);
            },
        );

        // 获取所有插件 meta
        ipcMain.handle(IPC_GET_ALL_PLUGIN_META, async () => {
            await this.pluginsReadyPromise;
            return this.pluginMeta;
        });

        // getLyric 适配器（主进程处理，含本地 .lrc 文件读取）
        ipcMain.handle(IPC_GET_LYRIC, async (_evt, params: IGetLyricParams) => {
            await this.pluginsReadyPromise;
            return getLyricAdapter(
                params,
                (p) => this.callPluginMethod(p as any),
                this.mediaMeta,
                this.musicItemProvider,
            );
        });

        // getMediaSource 适配器（主进程处理，含音质回退、重试和音源重定向）
        ipcMain.handle(IPC_GET_MEDIA_SOURCE, async (_evt, params: IGetMediaSourceAdapterParams) => {
            await this.pluginsReadyPromise;
            const resolvedHash = this.resolveSourceRedirectHash(params.hash);
            return getMediaSourceAdapter({ ...params, hash: resolvedHash }, (p) =>
                this.callPluginMethod(p),
            );
        });
    }

    // ─── 插件加载 ───

    /** 登记磁盘上的全部插件；代码没变的不执行 */
    private async loadAllPlugins(): Promise<void> {
        try {
            const { plugins, losers, isComplete } = await readInstalledPlugins(
                this.pluginBasePath,
                this.runtime,
                readProbeCache(this.cachePath),
                (platform) => this.builtinPlugins.has(platform),
            );
            for (const plugin of plugins) this.addPlugin(plugin);
            for (const plugin of losers) dropDuplicate(this.updateHost, plugin);

            console.log(`[PluginManager] Loaded ${this.plugins.size} plugins`);

            importLegacyMeta(
                this.pluginMeta,
                this.plugins.values(),
                () => this.saveMeta(),
                this.appConfigReader,
                isComplete,
            );
            // 为没有 order 的插件分配默认值，避免更新后 hash 变化导致顺序乱掉
            this.assignDefaultOrder();

            // 更新缓存
            this.updateCache();
        } catch (err) {
            console.error('[PluginManager] Failed to load plugins:', err);
        }
    }

    /** 登记插件，不执行；同 platform 已有时换成这一份 */
    private addPlugin(plugin: ILoadedPlugin): void {
        const { hash, instance } = plugin;
        const current = this.findPluginByPlatform(instance.platform);
        if (current) this.plugins.delete(current.hash);
        this.plugins.set(hash, plugin);
        this.runtime.register({
            platform: instance.platform,
            hash,
            readSource: () => readPluginSource(plugin),
            getUserVariables: () => this.pluginMeta[hash]?.userVariables ?? {},
        });
    }

    // ─── 插件调用核心 ───

    /**
     * 统一的插件方法调用入口。
     * 1. 通过 hash 或 platform 查找插件实例
     * 2. beforeCall 清洗参数
     * 3. 调用插件方法
     * 4. afterCall 标准化返回值
     */
    private async callPluginMethod(params: ICallPluginMethodParams): Promise<any> {
        const { hash, platform, args } = params;
        // 按旧方法名调用时换成对应的新名
        const method = toInternalMethodName(params.method) as ICallPluginMethodParams['method'];

        // 支持通过 hash 或 platform 查找
        let loaded: ILoadedPlugin | undefined;
        if (hash) {
            loaded = this.plugins.get(hash);
        } else if (platform) {
            loaded = this.findPluginByPlatform(platform);
        }

        if (!loaded) {
            throw new Error(`[PluginManager] Plugin not found: ${hash ?? platform}`);
        }

        const { instance } = loaded;
        const pluginPlatform = instance.platform;
        const normalizer = methodNormalizers[method];

        // 检查插件是否实现了该方法（只实现旧名的，运行时已换成新名）
        const methodFn = (instance as any)[method];
        if (typeof methodFn !== 'function') {
            // 使用默认返回值（如有）
            if (normalizer?.defaultResult) {
                return normalizer.defaultResult(args);
            }
            throw new Error(
                `[PluginManager] Method ${method} not implemented by ${pluginPlatform}`,
            );
        }

        // beforeCall：清洗输入参数
        let processedArgs: any[] = [...args];
        if (normalizer?.beforeCall) {
            processedArgs = normalizer.beforeCall(processedArgs);
        }

        // 调用插件方法
        const invoke = (...it: unknown[]) => methodFn.apply(instance, it);
        let result = await (method === 'search'
            ? searchWithPluginType(instance, processedArgs, invoke)
            : invoke(...processedArgs));

        // afterCall：标准化输出
        if (normalizer?.afterCall) {
            result = normalizer.afterCall(result, pluginPlatform, args, instance);
        }

        return result;
    }

    /** JSON 批量安装 */
    private async installPluginsFromJson(jsonUrlOrPath: string): Promise<IInstallPluginResult> {
        try {
            let jsonText: string;
            const isRemote = isHttpUrl(jsonUrlOrPath);

            if (isRemote) {
                const resp = await axios.get(this.addRandomHash(jsonUrlOrPath), {
                    timeout: 15000,
                    responseType: 'text',
                });
                jsonText = resp.data;
            } else {
                jsonText = fs.readFileSync(jsonUrlOrPath, 'utf-8');
            }

            const jsonData = JSON.parse(jsonText);
            // 网络上的插件列表只能指向网络地址，不能借它读取本机文件
            const entries: unknown[] = jsonData?.plugins ?? [];
            const pluginUrls: string[] = entries
                .map((p: any) => p?.url)
                .filter(
                    (url: unknown): url is string =>
                        typeof url === 'string' && url !== '' && (!isRemote || isHttpUrl(url)),
                );

            if (pluginUrls.length === 0) {
                return {
                    success: false,
                    failed: entries.length,
                    message: 'No plugin URLs found in JSON',
                };
            }

            let installed = 0;
            let failed = 0;
            let upToDate = 0;
            for (const url of pluginUrls) {
                const result = await this.installSinglePlugin(url);
                if (result.success) {
                    installed++;
                } else {
                    failed++;
                    if (result.upToDate) upToDate++;
                }
            }

            // 地址为空或不允许的条目没有安装，也算失败；已是最新的不算
            const realFailed = failed - upToDate + (entries.length - pluginUrls.length);
            return {
                success: installed > 0,
                upToDate: realFailed === 0 && upToDate === pluginUrls.length,
                installed,
                failed: realFailed,
                message: `Installed: ${installed}, Up to date: ${upToDate}, Failed: ${realFailed}`,
            };
        } catch (err: any) {
            return { success: false, message: err?.message ?? 'Failed to parse JSON' };
        }
    }

    /** 安装单个插件 */
    private async installSinglePlugin(urlOrPath: string): Promise<IInstallPluginResult> {
        try {
            let code: string;

            if (urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')) {
                // 远程下载（添加随机参数防止缓存）
                const resp = await axios.get(this.addRandomHash(urlOrPath), {
                    timeout: 15000,
                    responseType: 'text',
                });
                code = resp.data;
            } else {
                // 本地文件
                code = fs.readFileSync(urlOrPath, 'utf-8');
            }

            const hash = computeHash(code);
            if (!hash) {
                return { success: false, message: 'Empty plugin code' };
            }

            // 检查是否已安装相同哈希的插件
            if (this.plugins.has(hash)) {
                return { success: false, upToDate: true, message: 'Plugin already installed' };
            }

            const result = await installPluginCode(this.updateHost, code, hash);
            if (result.success) this.onPluginListChanged();
            return result;
        } catch (err: any) {
            console.error('[PluginManager] Install failed:', err);
            return { success: false, message: err?.message ?? 'Unknown error' };
        }
    }

    /** 卸载插件 */
    private async uninstallPlugin(hash: string): Promise<{ success: boolean; message?: string }> {
        const loaded = this.plugins.get(hash);
        if (!loaded) {
            return { success: false, message: 'Plugin not found' };
        }

        this.removePlugin(loaded);
        this.saveMeta();
        this.onPluginListChanged();
        return { success: true };
    }

    /** 卸载全部非内建插件，返回卸载数量；只在最后保存一次 meta、广播一次列表变化 */
    private uninstallAllPlugins(): number {
        const targets = [...this.plugins.values()].filter(
            (loaded) => !this.builtinPlugins.has(loaded.instance.platform),
        );
        for (const loaded of targets) {
            this.removePlugin(loaded);
        }
        if (targets.length > 0) {
            this.saveMeta();
            this.onPluginListChanged();
        }
        return targets.length;
    }

    /** 停掉插件，删除它的文件和全部数据（不保存 meta、不广播） */
    private removePlugin(loaded: ILoadedPlugin): void {
        this.runtime.remove(loaded.instance.platform);
        this.removePluginFile(loaded);
        this.pluginStorage?.clearPlugin(loaded.hash);
        delete this.pluginMeta[loaded.hash];
        this.plugins.delete(loaded.hash);
    }

    /** 更新单个插件：先下载验证新版本，成功后再替换旧版本 */
    private async updatePlugin(hash: string): Promise<IPluginUpdateResult> {
        const loaded = this.plugins.get(hash);
        if (!loaded) {
            return { success: false, message: 'Plugin not found' };
        }

        const srcUrl = loaded.instance.srcUrl;
        if (!srcUrl) {
            return { success: false, message: 'Plugin has no srcUrl for update' };
        }

        try {
            // 先下载并验证新版本
            const resp = await axios.get(this.addRandomHash(srcUrl), {
                timeout: 15000,
                responseType: 'text',
            });
            const newCode = resp.data as string;
            const newHash = computeHash(newCode);

            if (!newHash || newHash === hash) {
                return { success: false, upToDate: true, message: 'No update available' };
            }

            const result = await applyPluginUpdate(this.updateHost, loaded, newCode, newHash);
            if (result.success) this.onPluginListChanged();
            return result;
        } catch (err: any) {
            console.error('[PluginManager] Update failed:', err);
            return { success: false, message: err?.message ?? 'Unknown error' };
        }
    }

    /** 批量更新全部插件 */
    private async updateAllPlugins(): Promise<{ updated: number; failed: number }> {
        let updated = 0;
        let failed = 0;

        // 收集需要更新的插件（有 srcUrl 的非内建插件）
        const updatable: ILoadedPlugin[] = [];
        for (const loaded of this.plugins.values()) {
            if (loaded.instance.srcUrl && !this.builtinPlugins.has(loaded.instance.platform)) {
                updatable.push(loaded);
            }
        }

        for (const loaded of updatable) {
            const result = await this.updatePlugin(loaded.hash);
            if (result.success) {
                updated++;
            } else {
                failed++;
            }
        }

        return { updated, failed };
    }

    // ─── 查询 ───

    /** 获取所有插件的 delegate 列表 */
    private getAllPluginDelegates(): IPlugin.IPluginDelegate[] {
        return [...this.plugins.values()].map(({ delegate }) => withStatus(delegate, this.runtime));
    }

    /** 通过 platform 查找插件 */
    private findPluginByPlatform(platform: string): ILoadedPlugin | undefined {
        for (const loaded of this.plugins.values()) {
            if (loaded.instance.platform === platform) {
                return loaded;
            }
        }
        return undefined;
    }

    /**
     * 解析音源重定向：检查源插件是否设置了 sourceRedirectPlatform，
     * 如果目标插件存在且支持 getMediaSource，则返回目标插件的 hash。
     * 只做一层重定向（不递归），避免循环。
     */
    private resolveSourceRedirectHash(sourceHash: string): string {
        const meta = this.pluginMeta[sourceHash];
        const redirectPlatform = meta?.sourceRedirectPlatform;
        if (!redirectPlatform) return sourceHash;

        const target = this.findPluginByPlatform(redirectPlatform);
        if (!target) return sourceHash;

        // 目标插件必须支持 getMediaSource
        if (typeof target.instance.getMediaSource !== 'function') return sourceHash;

        // 避免重定向到自身
        if (target.hash === sourceHash) return sourceHash;

        return target.hash;
    }

    // ─── Meta 管理 ───

    /** 设置插件 meta */
    private setPluginMeta(hash: string, meta: Partial<IPlugin.IPluginMeta>): void {
        this.pluginMeta[hash] = {
            ...this.pluginMeta[hash],
            ...meta,
        };
        this.saveMeta();
        this.syncRuntime(hash, meta);
    }

    /** 批量设置插件 meta（单次落盘） */
    private batchSetPluginMeta(
        updates: Array<{ hash: string; meta: Partial<IPlugin.IPluginMeta> }>,
    ): void {
        for (const { hash, meta } of updates) {
            this.pluginMeta[hash] = {
                ...this.pluginMeta[hash],
                ...meta,
            };
        }
        this.saveMeta();
        for (const { hash, meta } of updates) this.syncRuntime(hash, meta);
    }

    /** meta 变了，让已加载的插件跟上 */
    private syncRuntime(hash: string, changed: Partial<IPlugin.IPluginMeta>): void {
        const platform = this.plugins.get(hash)?.instance.platform;
        if (platform === undefined) return;
        if (changed.userVariables) this.runtime.pushUserVariables(platform);
        if (changed.enabled !== undefined) this.runtime.setEnabled(platform, changed.enabled);
    }

    /** 安装、更新时替换插件要用到的内部状态（见 pluginUpdate） */
    private get updateHost(): IPluginUpdateHost {
        return {
            runtime: this.runtime,
            plugins: this.plugins,
            storage: this.pluginStorage!,
            pluginBasePath: this.pluginBasePath,
            meta: this.pluginMeta,
            saveMeta: () => this.saveMeta(),
            skipVersionCheck: () =>
                this.appConfigReader?.getConfigByKey('plugin.notCheckPluginVersion') ?? false,
            isReserved: (platform) => this.builtinPlugins.has(platform),
            findPluginByPlatform: (platform) => this.findPluginByPlatform(platform),
            addPlugin: (plugin) => this.addPlugin(plugin),
        };
    }

    /** 加载 meta */
    private loadMeta(): void {
        const meta = readRecordSync<IPlugin.IPluginMeta>(this.metaPath);
        this.pluginMeta = meta ?? {};
        this.canSaveMeta = meta !== null;
    }

    /** 保存 meta，返回是否写入成功 */
    private saveMeta(): boolean {
        if (!this.canSaveMeta) return false;
        try {
            writeFileAtomicSync(this.metaPath, JSON.stringify(this.pluginMeta));
            return true;
        } catch (err) {
            console.error('[PluginManager] Failed to save plugin meta:', err);
            return false;
        }
    }

    /** 为没有 order 的插件分配默认值（按加载顺序递增） */
    private assignDefaultOrder(): void {
        let maxOrder = -1;
        for (const meta of Object.values(this.pluginMeta)) {
            if (meta?.order !== undefined && meta.order > maxOrder) {
                maxOrder = meta.order;
            }
        }

        let needSave = false;
        for (const loaded of this.plugins.values()) {
            if (this.pluginMeta[loaded.hash]?.order === undefined) {
                maxOrder++;
                this.pluginMeta[loaded.hash] = {
                    ...this.pluginMeta[loaded.hash],
                    order: maxOrder,
                };
                needSave = true;
            }
        }

        if (needSave) {
            this.saveMeta();
        }
    }

    // ─── 缓存 ───

    /** 更新插件缓存文件（plugins 供 preload 首帧渲染，probes 供下次启动） */
    private updateCache(): void {
        try {
            writePluginCache(this.cachePath, [...this.plugins.values()]);
        } catch (err) {
            console.error('[PluginManager] Failed to update cache:', err);
        }
    }

    // ─── 内部工具 ───

    /** 删除插件文件 */
    private removePluginFile(loaded: ILoadedPlugin): void {
        const filePath = loaded.instance._path;
        if (filePath) {
            try {
                fs.unlinkSync(filePath);
            } catch (err) {
                console.error(`[PluginManager] Failed to remove plugin file ${filePath}:`, err);
            }
        }
    }

    /** 插件列表变更时的统一处理 */
    private onPluginListChanged(): void {
        this.updateCache();
        this.broadcastPlugins();
    }

    private broadcastPlugins(): void {
        // 广播到所有渲染进程；meta 一起带上（安装、更新会把 meta 迁到新 hash）
        const delegates = this.getAllPluginDelegates();
        this.windowManager?.broadcast(IPC_PLUGIN_LIST_CHANGED, delegates, this.pluginMeta);
    }

    /** 在 URL 后添加随机参数，防止 CDN/浏览器缓存 */
    private addRandomHash(url: string): string {
        try {
            const urlObj = new URL(url);
            urlObj.searchParams.set('_t', Date.now().toString());
            return urlObj.toString();
        } catch {
            // 非法 URL，原样返回
            return url;
        }
    }
}

const pluginManager = new PluginManager();
export default pluginManager;
