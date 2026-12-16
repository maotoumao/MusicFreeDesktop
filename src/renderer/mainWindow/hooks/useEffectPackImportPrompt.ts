import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useEffectImporting, usePendingEffectImport } from '../core/audioEffect/hooks';
import { showModal } from '../components/ui/Modal/modalManager';
import { showToast } from '../components/ui/Toast';

/**
 * 有等待确认的音效包导入（拖入、打开方式、深链、音效页导入）时弹出确认框，
 * 不管当前在哪个页面；弹窗自己读 pendingImport，清空后自行关闭。
 * 深链下载音效包期间给一个全局提示。
 */
export function useEffectPackImportPrompt(): void {
    const { t } = useTranslation();
    const pending = usePendingEffectImport();
    const importing = useEffectImporting();
    useEffect(() => {
        if (pending) showModal('EffectPackImportModal');
    }, [pending]);
    useEffect(() => {
        if (importing) showToast(t('audio_effect.import_downloading'));
    }, [importing, t]);
}
