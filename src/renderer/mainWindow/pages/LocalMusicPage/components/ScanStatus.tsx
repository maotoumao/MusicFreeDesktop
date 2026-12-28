import { useTranslation } from 'react-i18next';
import { useAtomValue } from 'jotai/react';
import { RefreshCw } from 'lucide-react';
import localMusic from '@infra/localMusic/renderer';
import { Button } from '../../../components/ui/Button';
import { scanProgressAtom } from '../store';

/** 标题旁的扫描状态：进度和停止按钮。启动后的自动扫描只显示图标 */
export function ScanStatus() {
    const { t } = useTranslation();
    const progress = useAtomValue(scanProgressAtom);
    if (!progress) return null;

    const { scanned, total, silent } = progress;
    return (
        <>
            <RefreshCw size={20} className="p-local-music__scan-indicator" />
            {!silent && (
                <>
                    <span className="p-local-music__scan-progress">
                        {total > 0
                            ? t('local_music.scan_progress', { scanned, total })
                            : t('local_music.scan_finding')}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => localMusic.cancelScan()}>
                        {t('local_music.stop_scan')}
                    </Button>
                </>
            )}
        </>
    );
}
