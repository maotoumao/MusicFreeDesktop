/**
 * 旧插件兼容 — 没声明 supportedSearchType 时搜歌单
 *
 * 歌单的搜索类型旧版叫 'sheet'，新版叫 'playlist'，没声明的插件不知道认哪个：先发 'playlist'，
 * 返回空、抛错或其实是单曲再试 'sheet'；哪个拿到可信的歌单就记住，本次运行期间直接发它。
 * 规则与手机版的 legacyCompat.ts 相同，改动时两边一起改。
 */
import { toPluginSearchType } from './normalizer';

/** 改发 'sheet' 那一次最多等多久；超时按没结果处理，不让本来能立即返回的空页一直转圈 */
export const SHEET_PROBE_TIMEOUT_MS = 5000;

type PlaylistSearchType = 'playlist' | 'sheet';

/** 按插件实例记住认哪个；更新或重装后是新实例，重新判断 */
const confirmedTypes = new WeakMap<object, PlaylistSearchType>();

/** 搜索的类型名换成插件认得的那个再调用；其余参数原样 */
export async function searchWithPluginType(
    instance: IPlugin.IPluginDefine,
    [query, page, type]: unknown[],
    call: (...args: unknown[]) => Promise<unknown>,
): Promise<unknown> {
    const declared = instance.supportedSearchType;
    const search = (it: unknown) => call(query, page, it);
    return type === 'playlist' && !Array.isArray(declared)
        ? searchUndeclaredPlaylist(instance, search)
        : search(toPluginSearchType(type, declared));
}

export async function searchUndeclaredPlaylist(
    instance: object,
    search: (type: PlaylistSearchType) => Promise<unknown>,
    timeoutMs = SHEET_PROBE_TIMEOUT_MS,
): Promise<unknown> {
    const confirmed = confirmedTypes.get(instance);
    if (confirmed) return search(confirmed);
    /** 只认第一个结论：并发搜索里迟到的一方不得改掉已经确认的选择 */
    const confirm = (type: PlaylistSearchType) => {
        if (!confirmedTypes.has(instance)) confirmedTypes.set(instance, type);
    };

    let first: unknown;
    let firstError: { error: unknown } | undefined;
    try {
        first = await search('playlist');
    } catch (error) {
        // 按类型查表分派的旧插件收到不认识的 'playlist' 会直接抛错
        firstError = { error };
    }
    if (hasPlaylists(first)) {
        confirm('playlist');
        return first;
    }

    /** 不回退时交还第一次的结果或错误；单曲页不能当歌单显示，换成空页 */
    const settleFirst = (): unknown => {
        if (firstError) throw firstError.error;
        return looksLikeMusicPage(first) ? emptyPage() : first;
    };
    // 等待期间并发的另一次搜索已确认插件认 'playlist'：这次的空就是真的没有
    if (confirmedTypes.get(instance) === 'playlist') return settleFirst();

    let second: unknown;
    try {
        second = await withTimeout(search('sheet'), timeoutMs);
    } catch {
        // 试探性的第二次调用出错或超时，不该盖掉第一次的结果
        return settleFirst();
    }
    if (hasPlaylists(second)) {
        confirm('sheet');
        return second;
    }
    // 'playlist' 抛错而 'sheet' 正常返回了空页：这就是真的没有结果，不该报搜索失败
    if (firstError && isRecord(second) && Array.isArray(second.data)) {
        return looksLikeMusicPage(second) ? emptyPage() : second;
    }
    return settleFirst();
}

const emptyPage = () => ({ isEnd: true, data: [] as unknown[] });

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 带有效 id 的条目，与手机版的 hasValidId 相同；没有有效 id 的歌单打不开，不算数 */
function validItemsOf(page: unknown): Record<string, unknown>[] {
    if (!isRecord(page) || !Array.isArray(page.data)) return [];
    return page.data.filter(
        (item) =>
            isRecord(item) &&
            (typeof item.id === 'string' ? item.id !== '' : Number.isFinite(item.id)),
    );
}

/**
 * 这一页其实是单曲：旧插件遇到不认识的类型名常走默认分支搜歌。
 * 单曲带专辑或时长，歌单带播放量 / 曲目数——只看字段在不在，不看值
 */
function looksLikeMusicPage(page: unknown): boolean {
    const items = validItemsOf(page);
    return (
        items.length > 0 &&
        items.every(
            (item) =>
                ('album' in item || 'duration' in item) &&
                !('playCount' in item) &&
                !('worksNum' in item),
        )
    );
}

function hasPlaylists(page: unknown): boolean {
    return validItemsOf(page).length > 0 && !looksLikeMusicPage(page);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
