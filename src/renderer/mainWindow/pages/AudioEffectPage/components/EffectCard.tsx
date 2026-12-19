import { useTranslation } from 'react-i18next';
import { FileDown, RotateCcw } from 'lucide-react';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import {
    useEffectEngine,
    useEffectPresets,
    useEffectSlot,
} from '@renderer/mainWindow/core/audioEffect/hooks';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Chip } from '@renderer/mainWindow/components/ui/Chip';
import { ProgressBar } from '@renderer/mainWindow/components/ui/ProgressBar';
import { useExportEffectPack } from '../hooks/useExportEffectPack';
import { effectIconOf } from '../lib/effectIcon';
import { knobLabel, presetLabel } from '@renderer/mainWindow/core/audioEffect/presetLabel';
import { SectionCard } from './SectionCard';

interface EffectCardProps {
    /** 引擎不可用：整块不可操作 */
    disabled: boolean;
}

/**
 * EffectCard — 音效：内置音效（来自引擎）+ 音效包里的音效，单选（含「无」），chip 前带与 Android 同一套图标；选中项的旋钮
 *
 * 旋钮拖动只预览，松手提交；「恢复默认」把旋钮放回预设默认值。
 */
export function EffectCard({ disabled }: EffectCardProps) {
    const { t } = useTranslation();
    const engine = useEffectEngine();
    const presets = useEffectPresets();
    const slot = useEffectSlot();
    const exportPack = useExportEffectPack();

    const NoneIcon = effectIconOf(null);
    const selected = slot.presetId ? presets.find((p) => p.id === slot.presetId) : undefined;
    const knobValues = selected ? slot.knobs[selected.id] : undefined;

    const handleResetKnobs = () => audioEffect.resetKnobs();

    const handleExport = () => {
        if (!selected) return;
        exportPack(presetLabel(t, selected), (destPath, name) =>
            audioEffect.exportCurrentEffect(destPath, name),
        );
    };

    return (
        <SectionCard
            title={t('audio_effect.effect_section')}
            actions={
                <>
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={<RotateCcw width={14} height={14} />}
                        disabled={disabled || !selected || selected.knobs.length === 0}
                        onClick={handleResetKnobs}
                    >
                        {t('audio_effect.knob_reset')}
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        icon={<FileDown width={14} height={14} />}
                        disabled={disabled || !selected}
                        onClick={handleExport}
                    >
                        {t('audio_effect.export')}
                    </Button>
                </>
            }
        >
            <div className="p-audio-effect__chips">
                <Chip
                    label={t('audio_effect.none')}
                    prefix={<NoneIcon size={14} />}
                    active={!slot.presetId}
                    disabled={disabled}
                    onClick={() => audioEffect.selectEffect(null)}
                />
                {presets.map((preset) => {
                    const name = presetLabel(t, preset);
                    const Icon = effectIconOf(preset);
                    return (
                        <Chip
                            key={preset.id}
                            label={name}
                            title={name}
                            prefix={<Icon size={14} />}
                            className="p-audio-effect__chip"
                            active={preset.id === slot.presetId}
                            disabled={disabled}
                            onClick={() => audioEffect.selectEffect(preset.id)}
                        />
                    );
                })}
            </div>

            {engine.status === 'loading' && (
                <div className="p-audio-effect__hint">{t('audio_effect.engine_loading')}</div>
            )}

            {selected && selected.knobs.length > 0 && (
                <div className="p-audio-effect__knobs">
                    {selected.knobs.map((knob) => {
                        const value = knobValues?.[knob.id] ?? knob.default;
                        const label = knobLabel(t, selected, knob.label);
                        const percent = Math.round(value * 100);
                        return (
                            <div key={knob.id} className="p-audio-effect__knob">
                                <span className="p-audio-effect__knob-label" title={label}>
                                    {label}
                                </span>
                                <ProgressBar
                                    className="p-audio-effect__knob-slider"
                                    value={value * 100}
                                    interactive={!disabled}
                                    aria-label={label}
                                    valueText={`${percent}%`}
                                    onChange={(v) => audioEffect.setKnob(knob.id, v / 100)}
                                    onDragEnd={(v) => {
                                        audioEffect.setKnob(knob.id, v / 100);
                                        audioEffect.commitEffect();
                                    }}
                                />
                                <span className="p-audio-effect__knob-value">{percent}%</span>
                            </div>
                        );
                    })}
                </div>
            )}
        </SectionCard>
    );
}
