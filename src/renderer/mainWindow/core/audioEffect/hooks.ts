/**
 * 音效 — React Hooks（只读；写操作一律走 audioEffect 门面）
 */
import { useAtomValue } from 'jotai/react';
import type { IAudioEffectEqConfig } from '@appTypes/infra/appConfig';
import type { IInstalledEffectPack } from '@appTypes/infra/effectPack';
import {
    effectAtom,
    engineAtom,
    effectPresetsAtom,
    enabledAtom,
    eqAtom,
    eqPresetsAtom,
    importingAtom,
    installedPacksAtom,
    pendingImportAtom,
    type IAudioEffectEngineState,
    type IAudioEffectPreset,
    type IAudioEffectSlot,
    type IPendingEffectImport,
} from './store';

export type { IAudioEffectEngineState, IAudioEffectPreset, IAudioEffectSlot, IPendingEffectImport };

/** 音效引擎状态与内置音效清单 */
export const useEffectEngine = (): IAudioEffectEngineState => useAtomValue(engineAtom);
/** 总开关 */
export const useAudioEffectEnabled = (): boolean => useAtomValue(enabledAtom);
/** 均衡器：gains / presetId（undefined = 自定义曲线） */
export const useEqualizer = (): IAudioEffectEqConfig => useAtomValue(eqAtom);
/** 音效槽：presetId（undefined = 无）/ 各预设旋钮值 */
export const useEffectSlot = (): IAudioEffectSlot => useAtomValue(effectAtom);
/** 可选的均衡预设（内置 + 音效包） */
export const useEqPresets = (): IAudioEffectPreset[] => useAtomValue(eqPresetsAtom);
/** 可选的音效（内置 + 音效包） */
export const useEffectPresets = (): IAudioEffectPreset[] => useAtomValue(effectPresetsAtom);
/** 已安装的音效包 */
export const useInstalledEffectPacks = (): IInstalledEffectPack[] =>
    useAtomValue(installedPacksAtom);
/** 外部入口发起、等待确认的导入 */
export const usePendingEffectImport = (): IPendingEffectImport | null =>
    useAtomValue(pendingImportAtom);
/** 正在下载远程音效包 */
export const useEffectImporting = (): boolean => useAtomValue(importingAtom);
