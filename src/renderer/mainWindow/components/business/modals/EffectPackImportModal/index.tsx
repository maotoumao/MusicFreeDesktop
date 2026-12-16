import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import type { DroppedPreset, PresetDropReason } from '@common/audioEffect/types';
import type { EffectPackImportError } from '@appTypes/infra/effectPack';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { usePendingEffectImport } from '@renderer/mainWindow/core/audioEffect/hooks';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Badge } from '@renderer/mainWindow/components/ui/Badge';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import './index.scss';

interface EffectPackImportModalProps {
    close: () => void;
}

const ERROR_KEYS: Record<EffectPackImportError, string> = {
    invalid: 'audio_effect.import_error_invalid',
    maybeNeedsUpdate: 'audio_effect.import_error_may_need_update',
    tooLarge: 'audio_effect.import_error_too_large',
    irTooLong: 'audio_effect.import_error_ir_too_long',
    missingIr: 'audio_effect.import_error_missing_ir',
    downloadFailed: 'audio_effect.import_error_download_failed',
    engineUnavailable: 'audio_effect.import_error_engine_unavailable',
};

const DROP_REASON_KEYS: Record<PresetDropReason, string> = {
    invalid: 'audio_effect.drop_reason_invalid',
    maybeNeedsUpdate: 'audio_effect.drop_reason_may_need_update',
    missingIr: 'audio_effect.drop_reason_missing_ir',
    irTooLong: 'audio_effect.drop_reason_ir_too_long',
};

/**
 * EffectPackImportModal — 音效包导入确认（业务弹窗）
 *
 * 内容来自 pendingImport（拖入、打开方式、深链、音效页的导入按钮都汇到这里），
 * 由 useEffectPackImportPrompt 在任何页面弹出；pendingImport 清空即关闭。
 * 成功的预览：包名、作者、许可证、预设、被丢弃项、是否覆盖，确认后落盘；失败的预览：只说明原因。
 */
export default function EffectPackImportModal({ close }: EffectPackImportModalProps) {
    const { t } = useTranslation();
    const pending = usePendingEffectImport();
    const [confirming, setConfirming] = useState(false);

    // 确认时门面会先清空 pendingImport：确认完成前继续展示最后一份预览
    const lastRef = useRef(pending);
    if (pending) lastRef.current = pending;
    const preview = pending ?? lastRef.current;

    useEffect(() => {
        if (!pending && !confirming) close();
    }, [pending, confirming, close]);

    const handleClose = () => {
        if (confirming) return;
        if (pending) audioEffect.dismissPendingImport().catch(() => {});
        else close();
    };

    const handleConfirm = async () => {
        if (!preview?.ok) return;
        const name = preview.pack.name;
        setConfirming(true);
        try {
            const ok = await audioEffect.confirmImport(preview.token);
            if (ok) showToast(t('audio_effect.imported', { name }), { type: 'success' });
            else showToast(t('audio_effect.import_expired'), { type: 'warn' });
        } catch {
            showToast(t('audio_effect.import_failed'), { type: 'error' });
        } finally {
            setConfirming(false);
        }
    };

    if (!preview) return null;

    const droppedName = (d: DroppedPreset) =>
        d.name || d.id || t('audio_effect.import_dropped_index', { index: d.index + 1 });

    const droppedList = preview.dropped.length > 0 && (
        <div className="b-effect-pack-import-modal__section">
            <div className="b-effect-pack-import-modal__label">
                {t('audio_effect.import_dropped')}
            </div>
            <ul className="b-effect-pack-import-modal__list">
                {preview.dropped.map((d, i) => (
                    // 缺 ir 的项 index 都是 -1，带上下标免得 key 重复
                    <li key={`${d.index}-${i}`} className="b-effect-pack-import-modal__item">
                        <span className="b-effect-pack-import-modal__item-name">
                            {droppedName(d)}
                        </span>
                        <span className="b-effect-pack-import-modal__item-reason">
                            {t(DROP_REASON_KEYS[d.reason])}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );

    if (preview.ok === false) {
        return (
            <Modal
                open
                onClose={handleClose}
                title={t('audio_effect.import')}
                size="sm"
                footer={
                    <Button variant="secondary" onClick={handleClose}>
                        {t('common.close')}
                    </Button>
                }
            >
                <div className="b-effect-pack-import-modal">
                    <p className="b-effect-pack-import-modal__error">
                        {t(ERROR_KEYS[preview.error] ?? 'audio_effect.import_failed')}
                    </p>
                    {droppedList}
                </div>
            </Modal>
        );
    }

    const { pack } = preview;

    return (
        <Modal
            open
            onClose={handleClose}
            title={t('audio_effect.import')}
            size="md"
            footer={
                <>
                    <Button variant="secondary" onClick={handleClose} disabled={confirming}>
                        {t('common.cancel')}
                    </Button>
                    <Button variant="primary" onClick={handleConfirm} loading={confirming}>
                        {t('audio_effect.import_confirm')}
                    </Button>
                </>
            }
        >
            <div className="b-effect-pack-import-modal">
                <div className="b-effect-pack-import-modal__section">
                    <div className="b-effect-pack-import-modal__name">{pack.name}</div>
                    {pack.author && (
                        <div className="b-effect-pack-import-modal__meta">
                            {t('audio_effect.import_author', { name: pack.author })}
                        </div>
                    )}
                    {pack.license && (
                        <div className="b-effect-pack-import-modal__meta">
                            {t('audio_effect.import_license', { name: pack.license })}
                        </div>
                    )}
                    {preview.sourceUrl && (
                        <div className="b-effect-pack-import-modal__meta">
                            {t('audio_effect.import_source', { url: preview.sourceUrl })}
                        </div>
                    )}
                    {pack.description && (
                        <p className="b-effect-pack-import-modal__description">
                            {pack.description}
                        </p>
                    )}
                </div>

                <div className="b-effect-pack-import-modal__section">
                    <div className="b-effect-pack-import-modal__label">
                        {t('audio_effect.import_presets', { count: pack.presets.length })}
                    </div>
                    <ul className="b-effect-pack-import-modal__list">
                        {pack.presets.map((preset) => (
                            <li key={preset.id} className="b-effect-pack-import-modal__item">
                                <Badge>
                                    {preset.kind === 'eq'
                                        ? t('audio_effect.kind_eq')
                                        : t('audio_effect.kind_effect')}
                                </Badge>
                                <span className="b-effect-pack-import-modal__item-name">
                                    {preset.name}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>

                {droppedList}

                {preview.overwrites && (
                    <div className="b-effect-pack-import-modal__warn">
                        <TriangleAlert width={14} height={14} />
                        <span>{t('audio_effect.import_overwrites')}</span>
                    </div>
                )}
            </div>
        </Modal>
    );
}
