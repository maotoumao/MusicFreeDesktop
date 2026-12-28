import { useTranslation } from 'react-i18next';
import { useAtomValue } from 'jotai/react';
import { RequestStatus } from '@common/constant';
import { StatusPlaceholder } from '../../../components/ui/StatusPlaceholder';
import { scanProgressAtom } from '../store';

/** 没有本地音乐时的占位；正在扫描时说明歌曲会陆续出现 */
export function LocalMusicEmpty() {
    const { t } = useTranslation();
    const isScanning = useAtomValue(scanProgressAtom) !== null;

    return (
        <StatusPlaceholder
            status={RequestStatus.Done}
            isEmpty
            emptyTitle={t(isScanning ? 'local_music.scanning_title' : 'local_music.empty_title')}
            emptyDescription={t(
                isScanning ? 'local_music.scanning_desc' : 'local_music.empty_desc',
            )}
        />
    );
}
