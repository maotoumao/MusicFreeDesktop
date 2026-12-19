import { useTranslation } from 'react-i18next';
import { FileDown } from 'lucide-react';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { useEqPresets, useEqualizer } from '@renderer/mainWindow/core/audioEffect/hooks';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { useExportEffectPack } from '../hooks/useExportEffectPack';
import { presetLabel } from '@renderer/mainWindow/core/audioEffect/presetLabel';

interface EqExportButtonProps {
    /** 引擎不可用：不可操作 */
    disabled: boolean;
}

/** EqExportButton — 页头的「导出」：导出当前均衡（选着预设导出预设，否则导出自定义曲线） */
export function EqExportButton({ disabled }: EqExportButtonProps) {
    const { t } = useTranslation();
    const eq = useEqualizer();
    const presets = useEqPresets();
    const exportPack = useExportEffectPack();

    const handleExport = () => {
        const selected = eq.presetId ? presets.find((p) => p.id === eq.presetId) : undefined;
        const defaultName = selected
            ? presetLabel(t, selected)
            : t('audio_effect.custom_export_name');
        exportPack(defaultName, (destPath, name) => audioEffect.exportCurrentEq(destPath, name));
    };

    return (
        <Button
            variant="secondary"
            size="sm"
            icon={<FileDown width={14} height={14} />}
            disabled={disabled}
            onClick={handleExport}
        >
            {t('audio_effect.export')}
        </Button>
    );
}
