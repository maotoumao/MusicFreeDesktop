import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, FolderPlus, Trash2 } from 'lucide-react';
import { EFFECT_PACK_EXT } from '@common/constant';
import systemUtil from '@infra/systemUtil/renderer';
import type { IInstalledEffectPack } from '@appTypes/infra/effectPack';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { useInstalledEffectPacks } from '@renderer/mainWindow/core/audioEffect/hooks';
import { Badge } from '@renderer/mainWindow/components/ui/Badge';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { showModal } from '@renderer/mainWindow/components/ui/Modal/modalManager';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import { useExportEffectPack } from '../hooks/useExportEffectPack';
import { SectionCard } from './SectionCard';

interface PackCardProps {
    /** 引擎不可用：不能导入（已安装的仍可删除） */
    disabled: boolean;
}

/**
 * PackCard — 音效包：导入、已安装列表、删除、导出包内预设
 *
 * 导入只负责选文件并发起 requestImport，确认弹窗由 pendingImport 驱动（任何页面都会弹）。
 */
export function PackCard({ disabled }: PackCardProps) {
    const { t } = useTranslation();
    const packs = useInstalledEffectPacks();
    const exportPack = useExportEffectPack();
    const [importing, setImporting] = useState(false);

    const handleImport = async () => {
        const result = await systemUtil.showOpenDialog({
            filters: [
                {
                    name: t('audio_effect.import_file_filter'),
                    extensions: [EFFECT_PACK_EXT.slice(1), 'txt'],
                },
            ],
            properties: ['openFile'],
        });
        const path = result.filePaths[0];
        if (result.canceled || !path) return;
        setImporting(true);
        try {
            // 不是 .mfeffect 的一律按 Equalizer APO 参数文本处理
            await audioEffect.requestImport(
                path.toLowerCase().endsWith(EFFECT_PACK_EXT) ? { path } : { apoPath: path },
            );
        } catch {
            showToast(t('audio_effect.import_failed'), { type: 'error' });
        } finally {
            setImporting(false);
        }
    };

    const handleDelete = (pack: IInstalledEffectPack) => {
        showModal('ConfirmModal', {
            title: t('audio_effect.delete_pack'),
            message: t('audio_effect.delete_pack_confirm', { name: pack.name }),
            confirmText: t('common.delete'),
            confirmDanger: true,
            onConfirm: async () => {
                try {
                    await audioEffect.deletePack(pack.id);
                } catch {
                    showToast(t('audio_effect.delete_failed'), { type: 'error' });
                }
            },
        });
    };

    return (
        <SectionCard
            title={t('audio_effect.pack')}
            subtitle={t('audio_effect.import_hint')}
            actions={
                <Button
                    variant="secondary"
                    size="sm"
                    icon={<FolderPlus width={14} height={14} />}
                    loading={importing}
                    disabled={disabled}
                    onClick={handleImport}
                >
                    {t('audio_effect.import')}
                </Button>
            }
        >
            {packs.length === 0 ? (
                <div className="p-audio-effect__hint">{t('audio_effect.pack_empty')}</div>
            ) : (
                <div className="p-audio-effect__packs">
                    {packs.map((pack) => (
                        <div key={pack.id} className="p-audio-effect__pack">
                            <div className="p-audio-effect__pack-header">
                                <div className="p-audio-effect__pack-info">
                                    <span className="p-audio-effect__pack-name" title={pack.name}>
                                        {pack.name}
                                    </span>
                                    <span className="p-audio-effect__pack-meta">
                                        {pack.author
                                            ? `${pack.author} · ${t('audio_effect.preset_count', { count: pack.presets.length })}`
                                            : t('audio_effect.preset_count', {
                                                  count: pack.presets.length,
                                              })}
                                    </span>
                                </div>
                                <Button
                                    variant="icon"
                                    size="sq"
                                    danger
                                    title={t('audio_effect.delete_pack')}
                                    aria-label={t('audio_effect.delete_pack')}
                                    icon={<Trash2 width={16} height={16} />}
                                    onClick={() => handleDelete(pack)}
                                />
                            </div>
                            <div className="p-audio-effect__pack-presets">
                                {pack.presets.map((preset) => {
                                    const fullId = `${pack.id}/${preset.id}`;
                                    const exportTitle = t('audio_effect.export_preset', {
                                        name: preset.name,
                                    });
                                    return (
                                        <div key={fullId} className="p-audio-effect__pack-preset">
                                            <Badge>
                                                {preset.kind === 'eq'
                                                    ? t('audio_effect.kind_eq')
                                                    : t('audio_effect.kind_effect')}
                                            </Badge>
                                            <span
                                                className="p-audio-effect__pack-preset-name"
                                                title={preset.name}
                                            >
                                                {preset.name}
                                            </span>
                                            <Button
                                                variant="icon"
                                                size="sq"
                                                title={exportTitle}
                                                aria-label={exportTitle}
                                                icon={<FileDown width={14} height={14} />}
                                                onClick={() =>
                                                    exportPack(preset.name, (destPath, name) =>
                                                        audioEffect.exportPreset(
                                                            fullId,
                                                            destPath,
                                                            name,
                                                        ),
                                                    )
                                                }
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </SectionCard>
    );
}
