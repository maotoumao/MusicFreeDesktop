import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, RotateCcw } from 'lucide-react';
import { graphicEqNode, normalizeGraphicGains } from '@common/audioEffect/compose';
import { GRAPHIC_EQ } from '@common/audioEffect/limits';
import { nodesResponseDb } from '@common/audioEffect/response';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { useEqPresets, useEqualizer } from '@renderer/mainWindow/core/audioEffect/hooks';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Chip } from '@renderer/mainWindow/components/ui/Chip';
import { useExportEffectPack } from '../hooks/useExportEffectPack';
import { freqLabel, presetLabel } from '../lib/presetLabel';
import { BandSlider } from './BandSlider';
import { ResponseCurve } from './ResponseCurve';
import { SectionCard } from './SectionCard';

const ZERO_GAINS = GRAPHIC_EQ.freqs.map(() => 0);

interface EqualizerCardProps {
    /** 引擎不可用：整块不可操作 */
    disabled: boolean;
}

/**
 * EqualizerCard — 均衡器：预设选择、频响曲线、10 段滑块
 *
 * 选着音效包里的均衡预设（参数均衡）时，滑块停用并显示预设曲线在各频段的增益；选「自定义」才能逐段调。
 */
export function EqualizerCard({ disabled }: EqualizerCardProps) {
    const { t } = useTranslation();
    const eq = useEqualizer();
    const presets = useEqPresets();
    const exportPack = useExportEffectPack();

    const selected = eq.presetId ? presets.find((p) => p.id === eq.presetId) : undefined;
    const isPackPreset = selected?.packId !== undefined;

    const curveNodes = useMemo(
        () => (selected && isPackPreset ? selected.nodes : [graphicEqNode(eq.gains)]),
        [selected, isPackPreset, eq.gains],
    );

    const sliderGains = useMemo(
        () =>
            isPackPreset
                ? normalizeGraphicGains(nodesResponseDb(curveNodes, GRAPHIC_EQ.freqs))
                : eq.gains,
        [isPackPreset, curveNodes, eq.gains],
    );

    const handleExport = () => {
        const defaultName = selected
            ? presetLabel(t, selected)
            : t('audio_effect.custom_export_name');
        exportPack(defaultName, (destPath, name) => audioEffect.exportCurrentEq(destPath, name));
    };

    return (
        <SectionCard
            title={t('audio_effect.equalizer')}
            actions={
                <>
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCcw width={14} height={14} />}
                        disabled={disabled}
                        onClick={() => audioEffect.setEqGains(ZERO_GAINS)}
                    >
                        {t('audio_effect.reset')}
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={<FileDown width={14} height={14} />}
                        disabled={disabled}
                        onClick={handleExport}
                    >
                        {t('audio_effect.export')}
                    </Button>
                </>
            }
        >
            <div className="p-audio-effect__chips">
                <Chip
                    label={t('audio_effect.custom')}
                    active={!eq.presetId}
                    disabled={disabled}
                    onClick={() => audioEffect.selectEqPreset(null)}
                />
                {presets.map((preset) => {
                    const name = presetLabel(t, preset);
                    return (
                        <Chip
                            key={preset.id}
                            label={name}
                            title={name}
                            className="p-audio-effect__chip"
                            active={preset.id === eq.presetId}
                            disabled={disabled}
                            onClick={() => audioEffect.selectEqPreset(preset.id)}
                        />
                    );
                })}
            </div>

            <div className="p-audio-effect__eq">
                <ResponseCurve nodes={curveNodes} label={t('audio_effect.curve')} />
                <div className="p-audio-effect__bands">
                    {GRAPHIC_EQ.freqs.map((freq, i) => (
                        <BandSlider
                            key={freq}
                            value={sliderGains[i] ?? 0}
                            min={GRAPHIC_EQ.minGain}
                            max={GRAPHIC_EQ.maxGain}
                            caption={freqLabel(freq)}
                            label={t('audio_effect.band', { freq: `${freqLabel(freq)}Hz` })}
                            disabled={disabled || isPackPreset}
                            onChange={(db) => audioEffect.setEqBandGain(i, db)}
                            onCommit={() => audioEffect.commitEq()}
                        />
                    ))}
                </div>
            </div>

            {isPackPreset && (
                <div className="p-audio-effect__hint">{t('audio_effect.pack_preset_hint')}</div>
            )}
        </SectionCard>
    );
}
