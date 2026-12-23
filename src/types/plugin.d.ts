declare namespace IPlugin {
    /** 单音质音源：getMediaSource 返回值，也是 IMusicItem.source[音质] 的内嵌形态（字段与 Android MediaSource 一致） */
    export interface IMediaSourceResult {
        headers?: Record<string, string>;
        /** 兜底播放 */
        url?: string;
        /** UA */
        userAgent?: string;
        /** 音质 */
        quality?: IMusic.IQualityKey;
        /** 文件大小 */
        size?: number;
        /** URL 复用时长（秒）：< 0 或 Infinity 永久，0 不缓存，不填默认 10 分钟；替代插件级 cacheControl */
        maxAge?: number;
        /**
         * 积分响度（LUFS，ITU-R BS.1770 门限积分，整首）：这条 url 解码后、任何播放增益与音效之前的测量值。
         * 拿不到就不填，不用 0 占位；接收范围 −70 ~ 0，越界按未知处理
         */
        loudness?: number;
        /**
         * 峰值（dBFS）：全部声道、整首的最大绝对峰值，最好是 true peak，sample peak 也可以。
         * 可单独提供；0 表示满幅而非未知；接收范围 −60 ~ +6，越界按未知处理
         */
        peak?: number;
    }

    export interface ISearchResult<T extends IMedia.SupportMediaType> {
        isEnd?: boolean;
        data: IMedia.SupportMediaItem[T][];
    }

    export type ISearchResultType = IMedia.SupportMediaType;

    type ISearchFunc = <T extends IMedia.SupportMediaType>(
        query: string,
        page: number,
        type: T,
    ) => Promise<ISearchResult<T>>;

    type IGetArtistWorksFunc = <T extends IArtist.ArtistMediaType>(
        artistItem: IArtist.IArtistItem,
        page: number,
        type: T,
    ) => Promise<ISearchResult<T>>;

    interface IUserVariable {
        /** 变量键名 */
        key: string;
        /** 变量名 */
        name?: string;
        /** 提示文案 */
        hint?: string;
    }

    interface IAlbumInfoResult {
        isEnd?: boolean;
        albumItem?: IAlbum.IAlbumItem;
        musicList?: IMusic.IMusicItem[];
    }

    interface IPlaylistInfoResult {
        isEnd?: boolean;
        sheetItem?: IMusic.IPlaylistItem;
        /** 新版插件（playlist 协议）返回的歌单信息，与 sheetItem 含义相同 */
        playlistItem?: IMusic.IPlaylistItem;
        musicList?: IMusic.IMusicItem[];
    }

    interface ITopListInfoResult {
        isEnd?: boolean;
        topListItem?: IMusic.IPlaylistItem;
        musicList?: IMusic.IMusicItem[];
    }

    interface IGetRecommendPlaylistTagsResult {
        // 固定的tag
        pinned?: IMusic.IPlaylistItem[];
        data?: IMusic.IPlaylistGroupItem[];
    }

    interface IGetCommentResult {
        isEnd?: boolean;
        data?: IComment.IComment[];
    }

    interface IPluginDefine {
        /** 来源名 */
        platform: string;
        /** 匹配的版本号 */
        appVersion?: string;
        /** 插件版本 */
        version?: string;
        /** 远程更新的url */
        srcUrl?: string;
        /** 主键，会被存储到mediameta中 */
        primaryKey?: string[];
        /** 默认搜索类型 */
        defaultSearchType?: IMedia.SupportMediaType;
        /** 有效搜索类型 */
        supportedSearchType?: ICommon.SupportMediaType[];
        /** @deprecated 插件缓存控制，改用 getMediaSource 结果的 maxAge */
        cacheControl?: 'cache' | 'no-cache' | 'no-store';
        /** 插件作者 */
        author?: string;
        /** 插件说明（支持 Markdown） */
        description?: string;
        /** 用户自定义输入 */
        userVariables?: IUserVariable[];
        /** 提示文本 */
        hints?: Record<string, string[]>;
        /** 搜索 */
        search?: ISearchFunc;
        /** 获取根据音乐信息获取url */
        getMediaSource?: (
            musicItem: IMusic.IMusicItemPartial,
            quality: IMusic.IQualityKey,
        ) => Promise<IMediaSourceResult | null>;
        /** 根据主键去查询歌曲信息 */
        getMusicInfo?: (musicBase: IMedia.IMediaBase) => Promise<Partial<IMusic.IMusicItem> | null>;
        /** 获取歌词 */
        getLyric?: (musicItem: IMusic.IMusicItemPartial) => Promise<ILyric.ILyricSource | null>;
        /** 获取专辑信息，里面的歌曲分页 */
        getAlbumInfo?: (
            albumItem: IAlbum.IAlbumItem,
            page: number,
        ) => Promise<IAlbumInfoResult | null>;
        /** 获取歌单信息，有分页 */
        getMusicSheetInfo?: (
            sheetItem: IMusic.IPlaylistItem,
            page: number,
        ) => Promise<IPlaylistInfoResult | null>;
        /** 获取作品，有分页 */
        getArtistWorks?: IGetArtistWorksFunc;
        /** 导入歌单 */
        // todo: 数据结构应该是IMusicSheetItem
        importMusicSheet?: (urlLike: string) => Promise<IMusic.IMusicItem[] | null>;
        /** 导入单曲 */
        importMusicItem?: (urlLike: string) => Promise<IMusic.IMusicItem | null>;
        /** 获取榜单 */
        getTopLists?: () => Promise<IMusic.IPlaylistGroupItem[]>;
        /** 获取榜单详情 */
        getTopListDetail?: (
            topListItem: IMusic.IPlaylistItem,
            page: number,
        ) => Promise<ITopListInfoResult>;
        /** 获取热门歌单tag */
        getRecommendSheetTags?: () => Promise<IGetRecommendPlaylistTagsResult>;
        /** 歌单列表 */
        getRecommendSheetsByTag?: (
            tag: ICommon.IUnique,
            page?: number,
        ) => Promise<ICommon.PaginationResponse<IMusic.IPlaylistItem>>;
        /** playlist 协议的新名，与上面对应的旧名含义相同；插件实现了新名时优先调用 */
        getPlaylistInfo?: IPluginDefine['getMusicSheetInfo'];
        importPlaylist?: IPluginDefine['importMusicSheet'];
        getRecommendPlaylistTags?: IPluginDefine['getRecommendSheetTags'];
        getRecommendPlaylistsByTag?: IPluginDefine['getRecommendSheetsByTag'];
        /** 歌曲评论 */
        getMusicComments?: (
            musicItem: IMusic.IMusicItem,
            page?: number,
        ) => Promise<IGetCommentResult>;
    }

    export interface IPluginInstance extends IPluginDefine {
        /** 内部属性 */
        /** 插件路径 */
        _path: string;
    }

    /** 旧插件的歌单方法名：只作为调用回退，应用内一律按新名调用和判断能力 */
    type ISheetMethodFallback =
        | 'getMusicSheetInfo'
        | 'importMusicSheet'
        | 'getRecommendSheetTags'
        | 'getRecommendSheetsByTag';
    type R = Required<Omit<IPluginInstance, ISheetMethodFallback>>;
    export type IPluginInstanceMethods = {
        [K in keyof R as R[K] extends (...args: any) => any ? K : never]: R[K];
    };

    /** 插件其他属性 */
    export type IPluginMeta = {
        order?: number;
        userVariables?: Record<string, string>;
        enabled?: boolean;
        /** 音源重定向：目标插件的 platform 名，null/undefined 表示不重定向 */
        sourceRedirectPlatform?: string | null;
    };

    /** 插件用不了的原因 */
    export type PluginUnavailableReason = 'loadFailed' | 'parseError';

    export type IPluginDelegate = {
        // 除去函数
        [K in keyof R as R[K] extends (...args: any) => any ? never : K]: R[K];
    } & {
        supportedMethod: string[];
        hash: string;
        path: string;
        unavailable?: PluginUnavailableReason;
        /** 连着卡死、弄崩运行时的次数，有一次调用成功就清零；只作提示，插件照常可用 */
        failureStreak?: number;
    };
}
