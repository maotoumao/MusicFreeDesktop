/**
 * 音效 — jotai atoms（AudioEffect 门面是唯一 writer，界面只读）
 */
import { atom, type PrimitiveAtom } from 'jotai';
import { builtinEffectPreset } from '@common/audioEffect/builtins';
import { BUILTIN_EQ_PRESETS } from '@common/audioEffect/presets';
import { GRAPHIC_EQ } from '@common/audioEffect/limits';
import type { BuiltinEffect, EffectPreset } from '@common/audioEffect/types';
import type { IAudioEffectEqConfig } from '@appTypes/infra/appConfig';
import type { IEffectPackImportPreview, IInstalledEffectPack } from '@appTypes/infra/effectPack';
import type { KnobValues } from './settings';

/** 界面看到的预设：内置的 id 形如 builtin/pop（name 是 i18n 短 id）；音效包的 id 为 <pack.id>/<preset.id> */
export interface IAudioEffectPreset extends EffectPreset {
    /** 来自哪个音效包；内置预设没有 */
    packId?: string;
}

export interface IAudioEffectSlot {
    presetId?: string;
    knobs: KnobValues;
}

/**
 * 音效引擎：loading = 还没就绪（懒加载：首次有实际处理的链 / 启动时选着内置音效 / 打开音效页 / 导入时才加载）；
 * unavailable = 没有引擎或加载失败（音效直通、不能导入）
 */
export interface IAudioEffectEngineState {
    status: 'loading' | 'ready' | 'unavailable';
    /** 引擎内置的音效清单（fx_builtin_list） */
    builtins: BuiltinEffect[];
}

export const engineAtom = atom<IAudioEffectEngineState>({ status: 'loading', builtins: [] });

/** 引擎内置音效包装成的预设（id 为 builtin/fx.<引擎 id>，name / 旋钮 label 是 i18n key） */
export const builtinEffectPresetsAtom = atom<IAudioEffectPreset[]>((get) =>
    get(engineAtom).builtins.map(builtinEffectPreset),
);

/** 当前编排出的链有实际处理（isEffectActive）；均衡「原声」+ 音效「无」、没有音量提升时为 false，即音效关闭 */
export const activeAtom = atom(false);

/** 均衡器：10 段曲线（拖动中实时更新）、选中的均衡预设、自定义曲线快照 */
export const eqAtom = atom<IAudioEffectEqConfig>({ gains: GRAPHIC_EQ.freqs.map(() => 0) });

/** 音效槽：选中的音效与各预设的旋钮值 */
export const effectAtom = atom<IAudioEffectSlot>({ knobs: {} });

/** 音量提升（dB，拖动中实时更新）；与均衡、音效无关，切预设不变 */
export const volumeBoostAtom = atom(0);

/** 已安装的音效包 */
export const installedPacksAtom = atom<IInstalledEffectPack[]>([]);

/** 等待确认的导入：prepare 的结果，深链导入另带来源地址（确认界面展示） */
export type IPendingEffectImport = IEffectPackImportPreview & { sourceUrl?: string };

/** 外部入口（拖入、双击打开、深链）发起、等待界面确认的导入；null = 没有 */
export const pendingImportAtom: PrimitiveAtom<IPendingEffectImport | null> = atom(
    null as IPendingEffectImport | null,
);

/** 正在下载深链给的远程音效包（界面给全局提示）；本地文件校验很快，不算 */
export const importingAtom = atom(false);

function packPresets(
    packs: IInstalledEffectPack[],
    kind: EffectPreset['kind'],
): IAudioEffectPreset[] {
    return packs.flatMap((pack) =>
        pack.presets
            .filter((p) => p.kind === kind)
            .map((p) => ({ ...p, id: `${pack.id}/${p.id}`, packId: pack.id })),
    );
}

/** 可选的均衡预设：内置在前，音效包在后 */
export const eqPresetsAtom = atom<IAudioEffectPreset[]>((get) => [
    ...BUILTIN_EQ_PRESETS,
    ...packPresets(get(installedPacksAtom), 'eq'),
]);

/** 可选的音效 */
export const effectPresetsAtom = atom<IAudioEffectPreset[]>((get) => [
    ...get(builtinEffectPresetsAtom),
    ...packPresets(get(installedPacksAtom), 'effect'),
]);
