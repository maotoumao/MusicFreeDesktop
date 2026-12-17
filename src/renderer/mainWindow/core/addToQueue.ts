/**
 * 把一组歌（整张歌单 / 专辑 / 榜单）加到播放队列末尾，并提示加入了几首
 *
 * 已在队列里的歌跳过、不移动位置；不自动开始播放。空列表不做任何事（与「播放全部」一致）。
 */
import type { IMusicItemSlim } from '@appTypes/infra/playlist';
import i18n from '@infra/i18n/renderer';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import trackPlayer from './trackPlayer';

export function addToQueue(items: (IMusic.IMusicItem | IMusicItemSlim)[]): void {
    if (items.length === 0) return;
    const added = trackPlayer.getPlayQueue().appendNew(items);
    if (added > 0) {
        showToast(i18n.t('playback.added_to_queue', { count: added }), { type: 'success' });
    } else {
        showToast(i18n.t('playback.all_in_queue'), { type: 'info' });
    }
}
