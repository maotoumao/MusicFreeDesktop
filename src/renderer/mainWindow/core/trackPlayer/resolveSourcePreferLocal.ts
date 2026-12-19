/**
 * 解析音源时的本地优先策略（不依赖播放器状态，便于单测）。
 *
 * - 先试本地已下载文件；切换音质时（requireQualityMatch）只接受音质一致的本地文件
 * - 本地不可用时找插件
 * - 切换音质时插件拿不到音源（返回空或出错），且调用方认可（acceptLocalFallback），
 *   退回音质不一致的本地文件，界面显示本地文件的实际音质
 *
 * trackPlayer 的用法：本地文件比正在播的音质更高才接受（取判断时的音质标记——等待插件期间
 * 截断续播可能已换成本地文件；正在播本地文件、或在线音源更好时保持原样）。切换失败不回写切换前的
 * 音质标记，续播换了音源时音质标记跟着实际音源走。
 */
export async function resolveSourcePreferLocal(params: {
    quality: IMusic.IQualityKey;
    requireQualityMatch?: boolean;
    /** 跳过本地已下载文件，直接从插件获取在线音源 */
    skipLocal?: boolean;
    /** 切换音质失败时是否改用这个本地文件；不传时不回退 */
    acceptLocalFallback?: (local: IPlugin.IMediaSourceResult) => boolean;
    tryLocal: (targetQuality?: IMusic.IQualityKey) => Promise<IPlugin.IMediaSourceResult | null>;
    fetchFromPlugin: () => Promise<IPlugin.IMediaSourceResult | null>;
}): Promise<IPlugin.IMediaSourceResult | null> {
    const {
        quality,
        requireQualityMatch,
        skipLocal,
        acceptLocalFallback,
        tryLocal,
        fetchFromPlugin,
    } = params;

    if (skipLocal) return fetchFromPlugin();

    const local = await tryLocal(requireQualityMatch ? quality : undefined);
    if (local) return local;

    if (!requireQualityMatch || !acceptLocalFallback) {
        return fetchFromPlugin();
    }

    let remote: IPlugin.IMediaSourceResult | null = null;
    let pluginFailed = false;
    let pluginError: unknown;
    try {
        remote = await fetchFromPlugin();
    } catch (e) {
        pluginFailed = true;
        pluginError = e;
    }
    if (remote?.url) return remote;

    const anyLocal = await tryLocal();
    if (anyLocal && acceptLocalFallback(anyLocal)) return anyLocal;
    if (pluginFailed) throw pluginError;
    return remote;
}

/**
 * a 的音质是否确定高于 b（按 qualityOrder 从低到高）。
 * 任一方缺失或不在 qualityOrder 里（插件自定义的音质名）时无法比较，返回 false。
 */
export function isHigherQuality(
    a: IMusic.IQualityKey | undefined,
    b: IMusic.IQualityKey | undefined,
    qualityOrder: readonly IMusic.IQualityKey[],
): boolean {
    const ia = a ? qualityOrder.indexOf(a) : -1;
    const ib = b ? qualityOrder.indexOf(b) : -1;
    return ia >= 0 && ib >= 0 && ia > ib;
}
