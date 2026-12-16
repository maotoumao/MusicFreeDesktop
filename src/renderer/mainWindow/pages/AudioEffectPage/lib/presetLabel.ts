/**
 * 预设 / 旋钮的显示名：内置的 name / label 是 i18n 短 key（如 heavyMetal、intensity），
 * 换成 audio_effect.* 下的 snake_case key 查文案，查不到就原样显示；音效包里的是原文，直接显示。
 */
import type { TFunction } from 'i18next';
import type { IAudioEffectPreset } from '@renderer/mainWindow/core/audioEffect/hooks';

function toSnakeCase(key: string): string {
    return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/** 预设显示名 */
export function presetLabel(t: TFunction, preset: IAudioEffectPreset): string {
    if (preset.packId) return preset.name;
    const prefix = preset.kind === 'eq' ? 'audio_effect.eq_preset_' : 'audio_effect.effect_';
    return t(prefix + toSnakeCase(preset.name), { defaultValue: preset.name });
}

/** 旋钮显示名 */
export function knobLabel(t: TFunction, preset: IAudioEffectPreset, label: string): string {
    if (preset.packId) return label;
    return t(`audio_effect.knob_${toSnakeCase(label)}`, { defaultValue: label });
}

/** 频段标签：1000 以上写成 1k、16k */
export function freqLabel(freq: number): string {
    return freq >= 1000 ? `${freq / 1000}k` : String(freq);
}
