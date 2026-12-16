/**
 * pluginManager — 方法标准化器
 *
 * 为每个插件方法定义 beforeCall（输入清洗）、afterCall（输出标准化）、defaultResult（默认返回值）。
 * 替代多处 switch/if 分支，实现统一的调用前后处理。
 */

import {
    cleanMediaInput,
    resetMediaItem as resetMediaItemBase,
    resetMediaItems as resetMediaItemsBase,
} from '../common/mediaUtil';
import {
    legacyCacheControlToMaxAge,
    normalizeEmbeddedSources,
    normalizeMediaSource,
    pickHeaders,
} from './mediaSource';
import { normalizeLyricSource } from './normalizeLyricLines';

/** 盖 platform、剥内部字段（见 common 的 resetMediaItem），并规整内嵌音源 source[q] */
function resetMediaItem<T extends Partial<IMedia.IMediaBase>>(
    item: T | null | undefined,
    platform: string,
): T | null {
    return normalizeEmbeddedSources(resetMediaItemBase(item, platform));
}

/** 批量版 resetMediaItem */
function resetMediaItems<T extends Partial<IMedia.IMediaBase>>(
    items: T[] | null | undefined,
    platform: string,
): T[] {
    return resetMediaItemsBase(items, platform).map(normalizeEmbeddedSources);
}

/**
 * 歌单相关方法的旧名称：手机端起插件协议改用 playlist 命名，旧插件只实现旧名。
 * 桌面端按新名调用；插件没有实现新名时改调对应的旧名。
 */
export const PLAYLIST_METHOD_FALLBACKS = {
    getPlaylistInfo: 'getMusicSheetInfo',
    importPlaylist: 'importMusicSheet',
    getRecommendPlaylistTags: 'getRecommendSheetTags',
    getRecommendPlaylistsByTag: 'getRecommendSheetsByTag',
} as const;

const FALLBACK_TO_METHOD: Record<string, string> = Object.fromEntries(
    Object.entries(PLAYLIST_METHOD_FALLBACKS).map(([method, fallback]) => [fallback, method]),
);

/** 插件方法名 → 桌面端使用的方法名（旧名换成对应新名，其余不变） */
export function toInternalMethodName(name: string): string {
    return FALLBACK_TO_METHOD[name] ?? name;
}

/**
 * 插件按方法名提供的提示文案：只保留字符串数组；旧方法名的键换成新名（插件已提供有效的新名键时不覆盖）
 */
export function toInternalHints(hints: unknown): Record<string, string[]> | undefined {
    if (!hints || typeof hints !== 'object' || Array.isArray(hints)) return undefined;
    const isTextList = (value: unknown): value is string[] =>
        Array.isArray(value) && value.every((item) => typeof item === 'string');
    const source = hints as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(source)) {
        if (!isTextList(value)) continue;
        const name = toInternalMethodName(key);
        if (name === key || !isTextList(source[name])) out[name] = value;
    }
    return out;
}

/** 插件声明的搜索类型 → 桌面端使用的类型（旧插件的 'sheet' 记作 'playlist'），去重 */
export function toInternalSearchTypes(types: unknown): string[] | undefined {
    if (!Array.isArray(types)) return undefined;
    const out: string[] = [];
    for (const type of types) {
        if (typeof type !== 'string') continue;
        const internal = type === 'sheet' ? 'playlist' : type;
        if (!out.includes(internal)) out.push(internal);
    }
    return out;
}

/**
 * 搜索歌单时发给插件的类型：只声明了 'playlist' 的新版插件收到 'playlist'；
 * 其余（声明了 'sheet' 或未声明搜索类型）收到旧插件使用的 'sheet'
 */
export function toPluginSearchType(type: unknown, declared: unknown): unknown {
    if (type !== 'playlist') return type;
    return Array.isArray(declared) && declared.includes('playlist') && !declared.includes('sheet')
        ? 'playlist'
        : 'sheet';
}

/**
 * 方法标准化器定义。
 * - beforeCall: 在调用插件方法前对参数进行清洗/转换。接收原始 args 数组，返回新 args。
 * - afterCall: 在调用插件方法后对返回值进行标准化。接收原始返回值、平台名、原始调用参数及插件实例。
 * - defaultResult: 当插件未实现该方法时的默认返回值工厂。接收原始调用参数。
 */
interface IMethodNormalizer {
    beforeCall?: (args: any[]) => any[];
    afterCall?: (
        result: any,
        platform: string,
        args: any[],
        instance?: IPlugin.IPluginInstance,
    ) => any;
    defaultResult?: (args: any[]) => any;
}

/**
 * 各插件方法的标准化器注册表。
 * 未注册的方法将直接透传。
 */
export const methodNormalizers: Partial<
    Record<keyof IPlugin.IPluginInstanceMethods, IMethodNormalizer>
> = {
    // ─── search ───
    search: {
        afterCall(result, platform) {
            if (!result) return { isEnd: true, data: [] };
            return {
                isEnd: result.isEnd ?? true,
                data: resetMediaItems(result.data, platform),
            };
        },
        defaultResult: () => ({ isEnd: true, data: [] }),
    },

    // ─── getMediaSource ───
    getMediaSource: {
        beforeCall(args) {
            // args: [musicItem, quality]
            return [cleanMediaInput(args[0]), args[1]];
        },
        afterCall(result, _platform, args, instance) {
            // 没有有效 url 时返回 null，表示此音质不可用，adapter 据此跳过重试直接尝试下一音质；
            // 条目自带的内嵌音源 / 直链由 adapter 在所有音质都取不到后再用（与 Android 一致）
            const source = normalizeMediaSource(result, args[1]);
            if (!source) {
                // 旧插件可能只给 headers、url 放在同档 qualities[q].url：把 headers 交给 adapter（见 tryEmbeddedSource）
                const headers = pickHeaders(result);
                return headers ? { headers } : null;
            }
            // 结果没给 maxAge 时按旧的插件级 cacheControl 折算
            source.maxAge ??= legacyCacheControlToMaxAge(instance?.cacheControl);
            if (source.maxAge === undefined) delete source.maxAge;
            return source;
        },
        // 插件未实现时没有音源，adapter 改用条目自带的内嵌音源 / 直链
        defaultResult: () => null,
    },

    // ─── getMusicInfo ───
    getMusicInfo: {
        beforeCall(args) {
            return [cleanMediaInput(args[0])];
        },
        afterCall(result, platform) {
            return resetMediaItem(result, platform);
        },
        defaultResult: () => null,
    },

    // ─── getLyric ───
    getLyric: {
        beforeCall(args) {
            return [cleanMediaInput(args[0])];
        },
        afterCall(result) {
            if (!result) return null;

            // 翻译提升逻辑统一在 getLyricAdapter 中处理，此处只做字段透传与结构化歌词校验
            return normalizeLyricSource(result);
        },
        defaultResult: () => null,
    },

    // ─── getAlbumInfo ───
    getAlbumInfo: {
        beforeCall(args) {
            // args: [albumItem, page]
            return [cleanMediaInput(args[0]), args[1]];
        },
        afterCall(result, platform, args) {
            if (!result) throw new Error();

            const albumItem = args[0] as IAlbum.IAlbumItem;
            const page = args[1] as number;

            // resetMediaItem + 设置 album 字段
            result?.musicList?.forEach((_: any) => {
                resetMediaItem(_, platform);
                _.album = albumItem.title;
            });

            if (page <= 1) {
                // 合并信息；平台与 id 保持原专辑的，翻页按同一专辑请求
                return {
                    albumItem: {
                        ...albumItem,
                        ...(result?.albumItem ?? {}),
                        platform: albumItem.platform,
                        id: albumItem.id,
                    },
                    isEnd: result.isEnd === false ? false : true,
                    musicList: result.musicList,
                };
            } else {
                return {
                    isEnd: result.isEnd === false ? false : true,
                    musicList: result.musicList,
                };
            }
        },
        defaultResult(args) {
            // 插件未实现时，返回 albumItem 自身的 musicList
            const albumItem = args[0] as IAlbum.IAlbumItem;
            return {
                isEnd: true,
                albumItem,
                musicList: (albumItem?.musicList ?? []).map((it: any) =>
                    resetMediaItem(it, albumItem.platform),
                ),
            };
        },
    },

    // ─── getPlaylistInfo ───
    getPlaylistInfo: {
        beforeCall(args) {
            return [cleanMediaInput(args[0]), args[1]];
        },
        afterCall(result, platform, args) {
            if (!result) throw new Error();

            const playlistItem = args[0] as IMusic.IPlaylistItem;
            const page = args[1] as number;

            result?.musicList?.forEach((_: any) => {
                resetMediaItem(_, platform);
            });

            if (page <= 1) {
                return {
                    // 新版插件返回 playlistItem，旧插件返回 sheetItem；平台与 id 保持原歌单的，翻页按同一歌单请求
                    playlistItem: {
                        ...playlistItem,
                        ...(result?.playlistItem ?? result?.sheetItem ?? {}),
                        platform: playlistItem.platform,
                        id: playlistItem.id,
                    },
                    isEnd: result.isEnd === false ? false : true,
                    musicList: result.musicList,
                };
            } else {
                return {
                    isEnd: result.isEnd === false ? false : true,
                    musicList: result.musicList,
                };
            }
        },
        defaultResult(args) {
            const playlistItem = args[0] as IMusic.IPlaylistItem;
            return {
                playlistItem,
                musicList: playlistItem?.musicList ?? [],
                isEnd: true,
            };
        },
    },

    // ─── getArtistWorks ───
    getArtistWorks: {
        beforeCall(args) {
            // args: [artistItem, page, type]
            return [cleanMediaInput(args[0]), args[1], args[2]];
        },
        afterCall(result, platform) {
            if (!result) return { isEnd: true, data: [] };
            return {
                isEnd: result.isEnd ?? true,
                data: resetMediaItems(result.data, platform),
            };
        },
        defaultResult: () => ({ isEnd: true, data: [] }),
    },

    // ─── importPlaylist ───
    importPlaylist: {
        afterCall(result, platform) {
            return resetMediaItems(result, platform);
        },
        defaultResult: () => [],
    },

    // ─── importMusicItem ───
    importMusicItem: {
        afterCall(result, platform) {
            return resetMediaItem(result, platform);
        },
        defaultResult: () => null,
    },

    // ─── getTopLists ───
    // 旧版不对 getTopLists 结果做 resetMediaItem，保持一致
    getTopLists: {
        afterCall(result) {
            if (!result || !Array.isArray(result)) return [];
            return result;
        },
        defaultResult: () => [],
    },

    // ─── getTopListDetail ───
    getTopListDetail: {
        afterCall(result, platform) {
            if (!result) return { isEnd: true, musicList: [] };

            if (result.musicList) {
                result.musicList = resetMediaItems(result.musicList, platform);
            }
            if (result.isEnd !== false) {
                result.isEnd = true;
            }
            return result;
        },
        defaultResult: (args) => ({ isEnd: true, topListItem: args[0], musicList: [] }),
    },

    // ─── getRecommendPlaylistTags ───
    // 旧版不对推荐歌单标签结果做 resetMediaItem，保持一致
    getRecommendPlaylistTags: {
        afterCall(result) {
            if (!result) return { data: [] };
            return result;
        },
        defaultResult: () => ({ data: [] }),
    },

    // ─── getRecommendPlaylistsByTag ───
    getRecommendPlaylistsByTag: {
        afterCall(result, platform) {
            if (!result) return { isEnd: true, data: [] };
            return {
                isEnd: result.isEnd ?? true,
                data: resetMediaItems(result.data, platform),
            };
        },
        defaultResult: () => ({ isEnd: true, data: [] }),
    },

    // ─── getMusicComments ───
    getMusicComments: {
        beforeCall(args) {
            return [cleanMediaInput(args[0]), args[1]];
        },
        afterCall(result) {
            if (!result) return { isEnd: true, data: [] };
            return result;
        },
        defaultResult: () => ({ isEnd: true, data: [] }),
    },
};
