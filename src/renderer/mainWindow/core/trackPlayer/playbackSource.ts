/**
 * 播放取音源的装配：插件 getMediaSource（原歌曲走 sourceCache）+ 「播放失败时尝试更换音源」（见 similarSource）
 * + 本地已下载文件出错时回退在线（见 localDownloadFallback）
 */
import type { IGetMediaSourceParams, IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { isSameMedia } from '@common/mediaKey';
import appConfig from '@infra/appConfig/renderer';
import downloadManager from '@infra/downloadManager/renderer';
import fsUtil from '@infra/fsUtil/renderer';
import pluginManager from '@infra/pluginManager/renderer';
import { LocalDownloadFallback } from './localDownloadFallback';
import {
    fetchWithSimilarFallback,
    SimilarRetryGuard,
    type ISimilarSourceDeps,
} from './similarSource';
import { sourceCache } from './sourceCache';
import { currentMusicAtom, store } from './store';
import type { IResolveSourceOptions } from './types';

const deps: ISimilarSourceDeps = {
    isEnabled: () => appConfig.getConfigByKey('playMusic.tryChangeSourceWhenPlayFail') ?? false,
    getPlugins: () =>
        pluginManager
            .getSortedSearchablePlugins('music')
            .filter((p) => p.supportedMethod.includes('getMediaSource')),
    search: (hash, query) =>
        pluginManager.callPluginMethod({ hash, method: 'search', args: [query, 1, 'music'] }),
    getOwnSource: (params) => sourceCache.resolve(pluginManager.adapters.getMediaSource, params),
    getMediaSource: (params) => pluginManager.adapters.getMediaSource(params),
};

/**
 * 取插件音源：原歌曲的音源走 sourceCache（缓存与在途去重）；播放时开关开着就在拿不到音源时换其他插件的相似歌。
 * 换源不进 sourceCache 的在途去重，免得别的请求（开关已关、切换音质）复用到换源结果。
 * 切换音质（requireQualityMatch）只换同一首的音质、启动恢复（skipSimilar）还没开始播，都不换歌
 */
export function fetchPlaybackSource(
    opts: IResolveSourceOptions | undefined,
    params: IGetMediaSourceParams & { hash: string },
): Promise<IGetMediaSourceResult | null> {
    return fetchWithSimilarFallback(
        params,
        {
            allowSimilarFallback: !opts?.requireQualityMatch && !opts?.skipSimilar,
            similarOnly: opts?.similarOnly,
            isStale: () => !isSameMedia(store.get(currentMusicAtom), params.musicItem),
        },
        deps,
    );
}

/** 播放出错后用相似歌重试的守门（每次加载最多一次，重试进行中忽略重复报错） */
export const similarRetry = new SimilarRetryGuard(deps.isEnabled);

/** 本地已下载文件播放出错时回退在线（见 localDownloadFallback） */
export const localFallback = new LocalDownloadFallback({
    getDownloaded: (item) => downloadManager.isDownloaded(item),
    toFileUrl: (filePath) => fsUtil.addFileScheme(filePath),
    isFile: (filePath) => fsUtil.isFile(filePath),
    removeRecord: (platform, musicId) => downloadManager.removeDownload(platform, musicId, false),
});
