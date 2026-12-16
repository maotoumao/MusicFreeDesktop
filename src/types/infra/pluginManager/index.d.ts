/**
 * Plugin Manager 模块类型定义
 *
 * 管理插件的安装、卸载、加载、调用等全生命周期。
 */

/** 插件状态码 */
export const enum PluginStateCode {
    /** 未加载 */
    NotLoaded = 'not-loaded',
    /** 加载中 */
    Loading = 'loading',
    /** 已就绪 */
    Ready = 'ready',
    /** 加载失败 */
    Error = 'error',
}

/** 调用插件方法的参数 */
export interface ICallPluginMethodParams<
    T extends keyof IPlugin.IPluginInstanceMethods = keyof IPlugin.IPluginInstanceMethods,
> {
    /** 插件 hash（标识唯一插件实例）。hash 和 platform 二选一。 */
    hash?: string;
    /** 插件 platform 名称。hash 和 platform 二选一。 */
    platform?: string;
    /** 要调用的方法名 */
    method: T;
    /** 传递给方法的参数列表 */
    args: Parameters<IPlugin.IPluginInstanceMethods[T]>;
}

/** getMediaSource adapter 所需的参数 */
export interface IGetMediaSourceParams {
    /** 音乐项 */
    musicItem: IMusic.IMusicItem;
    /** 初始请求的音质 */
    quality: IMusic.IQualityKey;
    /** 音质偏好顺序（从高到低） */
    qualityOrder: IMusic.IQualityKey[];
    /** 回退策略：higher=向高音质回退, lower=向低音质回退 */
    qualityFallbackOrder: 'higher' | 'lower';
}

/** getMediaSource adapter 的返回值 */
export interface IGetMediaSourceResult extends IPlugin.IMediaSourceResult {
    /** 实际获取到的音质 */
    quality: IMusic.IQualityKey;
    /** 实际音质与请求的不同（音质回退）：与「歌曲 + 请求音质」不精确对应，不进 URL 缓存 */
    approximate?: boolean;
    /** 来源（内部标记，不属于插件协议）：插件 getMediaSource / 条目自带的内嵌音源或直链 */
    origin?: 'plugin' | 'embedded';
}

/** 插件缓存数据（供首帧渲染使用） */
export interface IPluginCacheData {
    /** 所有已安装插件的 delegate 列表 */
    plugins: IPlugin.IPluginDelegate[];
}

/**
 * 安装插件的结果。upToDate 表示没有安装是因为已装有内容完全相同的插件，或已装版本高于新版本
 * （版本相同但内容不同时照常安装）；installed / failed 为插件列表（.json）中安装成功 / 真正安装失败的数量
 * （failed 不含 upToDate）。
 */
export interface IInstallPluginResult {
    success: boolean;
    upToDate?: boolean;
    installed?: number;
    failed?: number;
    message?: string;
}

/** 单个插件更新结果；upToDate 表示没有可用的新版本，其余失败（下载、解析等）不带此标记 */
export interface IPluginUpdateResult {
    success: boolean;
    upToDate?: boolean;
    message?: string;
}

/** 插件元信息存储结构 */
export type IPluginMetaAll = Record<string, IPlugin.IPluginMeta>;
