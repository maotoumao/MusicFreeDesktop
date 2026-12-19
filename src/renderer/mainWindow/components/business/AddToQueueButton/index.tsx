import { ListPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { IMusicItemSlim } from '@appTypes/infra/playlist';
import { addToQueue } from '@renderer/mainWindow/core/addToQueue';
import { Button } from '../../ui/Button';

interface AddToQueueButtonProps {
    /** 要加入播放队列的歌（与同页「播放全部」取同一份） */
    musicItems: (IMusic.IMusicItem | IMusicItemSlim)[];
}

/**
 * AddToQueueButton — 歌曲工具栏上的「添加到播放列表」
 *
 * 追加到播放队列末尾，已在队列里的歌跳过，不自动播放。放在 SongToolbar 的插槽里；
 * 没有可加的歌（空歌单、页内搜索无结果）时禁用。
 */
export function AddToQueueButton({ musicItems }: AddToQueueButtonProps) {
    const { t } = useTranslation();
    return (
        <Button
            variant="secondary"
            size="md"
            icon={<ListPlus size={16} />}
            disabled={musicItems.length === 0}
            onClick={() => addToQueue(musicItems)}
        >
            {t('playback.add_to_queue')}
        </Button>
    );
}
