declare namespace IMedia {
    export type SupportMediaItem = {
        music: IMusic.IMusicItem;
        album: IAlbum.IAlbumItem;
        artist: IArtist.IArtistItem;
        playlist: IMusic.IPlaylistItem;
        lyric: ILyric.ILyricItem;
    };

    export type SupportMediaType = keyof SupportMediaItem;

    interface IUnique {
        /** 唯一id */
        id: string;
        $?: any;
        [k: string | number | symbol]: any;
    }

    /** 基础媒体类型 */
    interface IMediaBase extends IUnique {
        /** 媒体来源平台，如本地等 */
        platform: string;
        [k: string | number | symbol]: any;
    }
}

declare namespace IMusic {
    interface IMusicSource {
        /** 播放的http请求头 */
        headers?: Record<string, string>;
        /** 兜底播放 */
        url?: string;
        /** UA */
        userAgent?: string;
    }

    /** 音乐条目基础显示字段 — 对应数据库 slim 列 */
    interface IMusicItemBase extends IMedia.IMediaBase {
        /** 歌曲标题 */
        title: string;
        /** 作者 */
        artist: string;
        /** 时长(s) */
        duration?: number;
        /** 专辑名 */
        album?: string;
        /** 专辑封面图 */
        artwork?: string;
    }

    interface IMusicItem extends IMusicItemBase {
        /** 默认音源 */
        url?: string;
        /** 按音质内嵌的音源：插件取不到音源时按音质回退顺序使用 */
        source?: Partial<Record<IQualityKey, IPlugin.IMediaSourceResult>>;
        // todo: 格式化
        /** 歌词URL */
        lrc?: string;
        /** 歌词文本 */
        rawLrc?: string;
        // 其他
        [k: string | number | symbol]: any;
    }

    // 音乐的内部数据
    interface IMusicItemInternalData {
        downloadData?: {
            path: string;
            quality: IQualityKey;
        };
    }

    interface IPlaylistItem extends IMedia.IMediaBase {
        /** 封面图 */
        artwork?: string;
        /** 标题 */
        title: string;
        /** 描述 */
        description?: string;
        /** 作品总数 */
        worksNum?: number;
        /** 播放次数 */
        playCount?: number;
        /** 播放列表 */
        musicList?: IMusicItem[];
        /** 歌单创建日期 */
        createAt?: number;
        // 歌单作者
        artist?: string;
    }

    interface ILocalMusicList {
        folder: string;
        musicList: IMusic.IMusicItem[];
    }

    /** 歌单集合 */
    export interface IPlaylistGroupItem {
        title?: string;
        data: Array<IPlaylistItem>;
    }

    // 音质
    export type IQualityKey = 'low' | 'standard' | 'high' | 'super';

    type IMusicItemPartial = Partial<IMusicItem>;
}

declare namespace IAlbum {
    interface IAlbumItem extends IMusic.IPlaylistItem {
        artwork?: string;
        title: string;
        date?: string;
        artist?: string;
        description: string;
        /** 专辑内有多少作品 */
        worksNum?: number;
        musicList?: IMusic.IMusicItem[];
    }
}

declare namespace IArtist {
    interface IArtistItem {
        name: string;
        id: string;
        fans?: number;
        description?: string;
        platform: string;
        avatar: string;
        musicList?: IMusic.IMusicItem[];
        albumList?: IAlbum.IAlbumItem[];
    }

    type ArtistMediaType = 'music' | 'album';
}

declare namespace ILyric {
    interface ILyricItem extends IMusic.IMusicItem {
        /** 歌词（无时间戳） */
        rawLrcTxt?: string;
    }

    /** 一段带时间的文字（逐字 / 逐词）。时间为毫秒，从曲目开头算起的绝对时刻 */
    interface ILyricSegment {
        start: number;
        /** 不知道就不填 */
        end?: number;
        /** 各片段按顺序直接拼接就是完整文本 */
        text: string;
    }

    /** 一段文本：整串字符串，或一组带时间的片段。原文 / 译文 / 音译共用 */
    type ILyricText = string | ILyricSegment[];

    /** 结构化歌词的一行。时间为毫秒，从曲目开头算起的绝对时刻 */
    interface ILyricLine {
        start: number;
        /** 不知道就不填 */
        end?: number;
        /** 原文 */
        original: ILyricText;
        /** 译文 */
        translation?: ILyricText;
        /** 音译（不限于拉丁字母） */
        romanization?: ILyricText;
        /** 演唱者标识：不透明字符串，只表示「相同 / 不同」 */
        voice?: string;
        /** 是否为背景人声（和声、叠句），与 voice 正交 */
        isBackground?: boolean;
    }

    interface ILyricSource {
        /** @deprecated 旧协议的歌词 URL */
        lrc?: string;
        /** 原文：标准行级 LRC 或纯文本 */
        rawLrc?: string;
        /** 译文：标准行级 LRC 或纯文本 */
        translation?: string;
        /** 音译：标准行级 LRC 或纯文本 */
        romanization?: string;
        /** 结构化歌词，有效时优先于 rawLrc */
        lines?: ILyricLine[];
    }
}

declare namespace IComment {
    interface ICommentItem {
        id?: string;
        // 用户名
        nickName: string;
        // 头像
        avatar?: string;
        // 评论内容
        comment: string;
        // 点赞数
        like?: number;
        // 评论时间
        createAt?: number;
        // 地址
        location?: string;
    }

    interface IComment extends ICommentItem {
        // 回复
        replies?: IComment[];
    }
}
