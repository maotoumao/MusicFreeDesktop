/**
 * playlist — 侧栏歌单拖动排序（渲染进程部分）
 *
 * 先乐观更新侧栏顺序，再交给主进程写库（见 main/playlistOrder）；写入失败时从主进程重新读取，
 * 读不到就恢复成排序前的顺序。返回是否保存成功，由界面提示失败。
 */
import { getDefaultStore } from 'jotai';
import type { ILocalPlaylistMeta, IStarredPlaylistItem } from '@appTypes/infra/playlist';
import { compositeKey } from '@common/mediaKey';
import { CONTEXT_BRIDGE_KEY, DEFAULT_FAVORITE_PLAYLIST_ID } from '../common/constant';
import { applyRequestedOrder } from '../common/playlistOrder';
import { playlistsAtom, starredPlaylistsAtom } from './index';

const mod = window[CONTEXT_BRIDGE_KEY as any] as unknown as {
    getAllPlaylists(): Promise<ILocalPlaylistMeta[]>;
    getStarredPlaylists(): Promise<IStarredPlaylistItem[]>;
    setPlaylistOrder(orderedIds: string[]): Promise<void>;
    setStarredOrder(orderedKeys: IMedia.IMediaBase[]): Promise<void>;
};

const store = getDefaultStore();

const starredKeyOf = (item: IMedia.IMediaBase) => compositeKey(item.platform, String(item.id));

/** 按 keys 的顺序重排 list：未出现的接在后面，规则与主进程写库一致 */
function reorder<T>(list: T[], keyOf: (item: T) => string, requested: string[]): T[] {
    const byKey = new Map(list.map((item) => [keyOf(item), item]));
    return applyRequestedOrder([...byKey.keys()], requested).map((key) => byKey.get(key)!);
}

/**
 * 重排「我的歌单」。orderedIds 是「我喜欢」之外的歌单的新顺序；「我喜欢」始终在最前。
 */
export async function setPlaylistOrder(orderedIds: string[]): Promise<boolean> {
    const previous = store.get(playlistsAtom);
    const pinned = previous.filter((p) => p.id === DEFAULT_FAVORITE_PLAYLIST_ID);
    const sortable = previous.filter((p) => p.id !== DEFAULT_FAVORITE_PLAYLIST_ID);
    store.set(playlistsAtom, [...pinned, ...reorder(sortable, (p) => p.id, orderedIds)]);
    try {
        await mod.setPlaylistOrder(orderedIds);
        return true;
    } catch {
        store.set(playlistsAtom, await mod.getAllPlaylists().catch(() => previous));
        return false;
    }
}

/** 重排「收藏歌单」。orderedKeys 是 compositeKey(platform, id) 的新顺序 */
export async function setStarredOrder(orderedKeys: string[]): Promise<boolean> {
    const previous = store.get(starredPlaylistsAtom);
    const next = reorder(previous, starredKeyOf, orderedKeys);
    store.set(starredPlaylistsAtom, next);
    try {
        await mod.setStarredOrder(next.map(({ platform, id }) => ({ platform, id })));
        return true;
    } catch {
        store.set(starredPlaylistsAtom, await mod.getStarredPlaylists().catch(() => previous));
        return false;
    }
}
