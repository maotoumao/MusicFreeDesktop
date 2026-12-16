/**
 * 音效设置的读回校验（appConfig 里的值按不可信数据处理：类型错、长度不对、NaN → 回落默认）
 */
import { sanitizeChain } from '@common/audioEffect/chain';
import { normalizeGraphicGains } from '@common/audioEffect/compose';
import {
    GRAPHIC_EQ,
    ID_MAX,
    ID_PATTERN,
    MAX_KNOB_TARGETS,
    MAX_KNOBS,
    MAX_PACK_PRESETS,
    MAX_PRESET_NODES,
    SUPPORTED_CHAIN_VERSION,
} from '@common/audioEffect/limits';
import type { EffectPreset, Knob } from '@common/audioEffect/types';
import type { IAudioEffectEffectConfig, IAudioEffectEqConfig } from '@appTypes/infra/appConfig';
import type { IInstalledEffectPack } from '@appTypes/infra/effectPack';

/** 完整预设 id 的长度上限：`<pack.id>/<preset.id>` */
const PRESET_ID_MAX = ID_MAX * 2 + 1;
/** 旋钮值最多记多少个预设（只是防御超大输入，正常用不到） */
const MAX_KNOB_PRESETS = 256;
/** 已安装包索引的条数上限（同上） */
const MAX_PACKS = 1000;

export type KnobValues = Record<string, Record<string, number>>;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

function isId(value: unknown): value is string {
    return typeof value === 'string' && value.length <= ID_MAX && ID_PATTERN.test(value);
}

function isText(value: unknown, max: number): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= max;
}

/** 10 段增益：长度对、全是有限数才认，再夹到 UI 范围 */
export function readGains(raw: unknown): number[] | undefined {
    if (!Array.isArray(raw) || raw.length !== GRAPHIC_EQ.freqs.length) return undefined;
    if (!raw.every(isFiniteNumber)) return undefined;
    return normalizeGraphicGains(raw);
}

export function readPresetId(raw: unknown): string | undefined {
    return isText(raw, PRESET_ID_MAX) ? raw : undefined;
}

export function readEqConfig(raw: unknown): IAudioEffectEqConfig {
    const record = isRecord(raw) ? raw : {};
    const eq: IAudioEffectEqConfig = {
        gains: readGains(record.gains) ?? GRAPHIC_EQ.freqs.map(() => 0),
    };
    const presetId = readPresetId(record.presetId);
    if (presetId) eq.presetId = presetId;
    const customGains = readGains(record.customGains);
    if (customGains) eq.customGains = customGains;
    return eq;
}

export function readKnobValues(raw: unknown): KnobValues {
    const knobs: KnobValues = {};
    if (!isRecord(raw)) return knobs;
    for (const presetId of Object.keys(raw).slice(0, MAX_KNOB_PRESETS)) {
        const values = raw[presetId];
        if (!readPresetId(presetId) || !isRecord(values)) continue;
        const kept: Record<string, number> = {};
        for (const knobId of Object.keys(values).slice(0, MAX_KNOBS)) {
            const v = values[knobId];
            if (isId(knobId) && isFiniteNumber(v)) kept[knobId] = Math.min(1, Math.max(0, v));
        }
        if (Object.keys(kept).length > 0) knobs[presetId] = kept;
    }
    return knobs;
}

export function readEffectConfig(raw: unknown): { presetId?: string; knobs: KnobValues } {
    const record = isRecord(raw) ? raw : {};
    const effect: { presetId?: string; knobs: KnobValues } = {
        knobs: readKnobValues(record.knobs),
    };
    const presetId = readPresetId(record.presetId);
    if (presetId) effect.presetId = presetId;
    return effect;
}

export function toEffectConfig(effect: {
    presetId?: string;
    knobs: KnobValues;
}): IAudioEffectEffectConfig {
    return effect.presetId
        ? { presetId: effect.presetId, knobs: effect.knobs }
        : { knobs: effect.knobs };
}

function readKnob(raw: unknown): Knob | null {
    if (!isRecord(raw) || !isId(raw.id) || typeof raw.label !== 'string') return null;
    if (!isFiniteNumber(raw.default) || !Array.isArray(raw.targets)) return null;
    if (raw.targets.length > MAX_KNOB_TARGETS) return null;
    const targets: Knob['targets'] = [];
    for (const t of raw.targets) {
        if (!isRecord(t) || typeof t.node !== 'string' || typeof t.param !== 'string') return null;
        if (!isFiniteNumber(t.from) || !isFiniteNumber(t.to)) return null;
        targets.push({ node: t.node, param: t.param, from: t.from, to: t.to });
    }
    return {
        id: raw.id,
        label: raw.label,
        default: Math.min(1, Math.max(0, raw.default)),
        targets,
    };
}

/** 索引里的预设已经过导入校验，这里只确认没被改坏：节点能原样通过链校验 */
function readIndexedPreset(raw: unknown): EffectPreset | null {
    if (!isRecord(raw) || !isId(raw.id) || typeof raw.name !== 'string') return null;
    if (raw.kind !== 'eq' && raw.kind !== 'effect') return null;
    if (!Array.isArray(raw.nodes) || raw.nodes.length > MAX_PRESET_NODES) return null;
    const { chain, dropped } = sanitizeChain({
        version: SUPPORTED_CHAIN_VERSION,
        nodes: raw.nodes,
    });
    if (dropped.length > 0 || chain.nodes.length === 0) return null;
    if (chain.nodes.some((n) => n.type === 'convolver' && !n.ir.startsWith('file:'))) return null;
    const rawKnobs = Array.isArray(raw.knobs) ? raw.knobs : [];
    if (rawKnobs.length > MAX_KNOBS) return null;
    const nodeIds = new Set(chain.nodes.map((n) => n.id));
    const knobs: Knob[] = [];
    for (const k of rawKnobs) {
        const knob = readKnob(k);
        // 旋钮 id 重复、target 指向不存在的节点：索引被改坏了
        if (!knob || knobs.some((x) => x.id === knob.id)) return null;
        if (knob.targets.some((t) => !nodeIds.has(t.node))) return null;
        knobs.push(knob);
    }
    return { id: raw.id, name: raw.name, kind: raw.kind, nodes: chain.nodes, knobs };
}

/**
 * 已安装包索引；有任何一项不对就返回 null，由调用方从 fx/packs 原文件重建
 * （索引只是缓存，重建比逐项修补可靠）
 */
export function readPackIndex(raw: unknown): IInstalledEffectPack[] | null {
    if (!Array.isArray(raw) || raw.length > MAX_PACKS) return null;
    const packs: IInstalledEffectPack[] = [];
    const seen = new Set<string>();
    for (const item of raw) {
        // 包 id 按小写比较（与磁盘上的文件名一致）
        if (!isRecord(item) || !isId(item.id) || seen.has(item.id.toLowerCase())) return null;
        if (typeof item.name !== 'string' || !Array.isArray(item.presets)) return null;
        if (item.presets.length === 0 || item.presets.length > MAX_PACK_PRESETS) return null;
        const presets: EffectPreset[] = [];
        for (const p of item.presets) {
            const preset = readIndexedPreset(p);
            if (!preset) return null;
            if (presets.some((x) => x.id === preset.id)) return null;
            presets.push(preset);
        }
        const pack: IInstalledEffectPack = { id: item.id, name: item.name, presets };
        for (const key of ['author', 'description', 'license', 'homepage'] as const) {
            if (typeof item[key] === 'string') pack[key] = item[key] as string;
        }
        seen.add(item.id.toLowerCase());
        packs.push(pack);
    }
    return packs;
}
