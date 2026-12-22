/**
 * AudioEffect — 主窗口音效的业务门面（界面只经这里读写）
 *
 * 状态的真相在 appConfig（`audioEffect.eq / effect / boost / packs`），atoms 是它的反应式镜像；
 * 每次改动：更新 atom →（需要时）落库 → 用共用核心 composeChain 编排成扁平链 → EffectGraph.update。
 * 拖动（均衡滑块、旋钮、音量提升）只更新 atom 和图，松手时调 commit* 落库。
 * 没有总开关：均衡「原声」+ 音效「无」、音量提升为 0 就是关闭音效。共用余量 −3 dB 由播放器施加在 <audio>.volume 上
 *（见 audioController），所以编排时把它当宿主前级增益传入：关态编排出空链（直通），开态 _headroom 只补差值。
 * Web Audio 按需接入：第一次编排出非空链时才接入播放器，此前播放链路完全不变。
 */
import { getDefaultStore } from 'jotai';
import {
    composeChain,
    isEffectActive,
    normalizeVolumeBoost,
    type ComposeState,
} from '@common/audioEffect/compose';
import { SHARED_HEADROOM_DB } from '@common/audioEffect/loudness';
import { builtinPeakGainDb, isBuiltinEffectId } from '@common/audioEffect/builtins';
import { builtinEqCurve, builtinEqPreset, isBuiltinPresetId } from '@common/audioEffect/presets';
import { GRAPHIC_EQ } from '@common/audioEffect/limits';
import type { EffectPreset } from '@common/audioEffect/types';
import { EFFECT_PACK_EXT } from '@common/constant';
import appConfig from '@infra/appConfig/renderer';
import effectPack from '@infra/effectPack/renderer';
import type { IAudioEffectEqConfig } from '@appTypes/infra/appConfig';
import type { EffectPackImportSource, IEffectPackImportPreview } from '@appTypes/infra/effectPack';
import type { IAudioEffectHost } from '@renderer/mainWindow/core/trackPlayer/webAudioOutput';
import ENGINE_WASM_URL from '@renderer/mainWindow/native_modules/AudioFx/AudioFx.wasm';
import { EffectGraph } from './effectGraph';
import type { IFxStats } from './worklet/fxAbi';
import { EffectEngineLoader, type IEffectEngine } from './engine';
import { EffectPackLibrary } from './packLibrary';
import { readEffectConfig, readEqConfig, toEffectConfig } from './settings';
import {
    activeAtom,
    builtinEffectPresetsAtom,
    effectAtom,
    engineAtom,
    eqAtom,
    volumeBoostAtom,
    type IAudioEffectPreset,
    type IAudioEffectSlot,
} from './store';

const store = getDefaultStore();

/** worklet 单独打包在 renderer/audio_effect_worklet/（与 main_window 同级）；模块加载时按页面地址解析 */
const WORKLET_URL = new URL('../audio_effect_worklet/index.js', location.href).href;

function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/** 引擎 wasm 字节（随包分发在 renderer 目录下）；读不到时没有引擎：引擎段直通、导入报 engineUnavailable */
async function loadEngineBytes(): Promise<ArrayBuffer | null> {
    const res = await fetch(ENGINE_WASM_URL);
    if (!res.ok) throw new Error(`fetch engine failed: ${res.status}`);
    return res.arrayBuffer();
}

class AudioEffect {
    private host: IAudioEffectHost | null = null;
    private graph: EffectGraph | null = null;
    private readonly engine = new EffectEngineLoader(loadEngineBytes);
    private engineLoading: Promise<IEffectEngine | null> | null = null;
    /** 引擎已就绪且内置清单可读：此后才能判断选中的内置音效是否还在 */
    private builtinsKnown = false;
    private attachFailed = false;
    /** 音效包校验要等引擎加载完、拿到它的能力（契约 §11） */
    private readonly library = new EffectPackLibrary(
        () => {
            this.dropMissingPresets();
            this.apply();
        },
        () => this.loadEngine().then((e) => e?.support ?? null),
    );

    /** 启动装配：同步读回设置（不等引擎、不等包索引核对）；编排出非空链就接入并应用 */
    setup(deps: { host: IAudioEffectHost }): void {
        this.host = deps.host;
        store.set(eqAtom, readEqConfig(appConfig.getConfigByKey('audioEffect.eq')));
        store.set(effectAtom, readEffectConfig(appConfig.getConfigByKey('audioEffect.effect')));
        store.set(
            volumeBoostAtom,
            normalizeVolumeBoost(appConfig.getConfigByKey('audioEffect.boost')),
        );
        this.library.setup();
        this.dropMissingPresets();
        this.apply();
        // 选着内置音效：引擎给出清单前编排不出来（均衡是原声、没有音量提升时链为空、不会接入），启动时就加载
        const effectId = store.get(effectAtom).presetId;
        if (effectId && isBuiltinEffectId(effectId)) this.loadEngine().catch(() => {});
    }

    /**
     * 加载引擎（懒加载，只做一次）：音效图首次需要引擎、启动时选着内置音效、打开音效页、导入时调用。
     * 就绪后界面能列出内置音效；再核对选中的音效并重新编排
     */
    loadEngine(): Promise<IEffectEngine | null> {
        this.engineLoading ??= this.engine.load().then((engine) => {
            this.builtinsKnown = !!engine?.support;
            store.set(
                engineAtom,
                engine
                    ? { status: 'ready', builtins: engine.builtins }
                    : { status: 'unavailable', builtins: [] },
            );
            this.dropMissingPresets();
            this.apply();
            return engine;
        });
        return this.engineLoading;
    }

    /** 查预设：内置或已安装音效包（完整 id） */
    getPreset(id: string): IAudioEffectPreset | undefined {
        if (isBuiltinEffectId(id))
            return store.get(builtinEffectPresetsAtom).find((p) => p.id === id);
        return builtinEqPreset(id) ?? this.library.getPreset(id);
    }

    /** 诊断统计（读后清零）；没接入音效图或没有引擎段时为 undefined */
    async getStats(): Promise<IFxStats | undefined> {
        return (await this.graph?.takeStats()) ?? undefined;
    }

    // ─── 均衡器 ───

    /** 拖动某段（dB，夹到 ±12）：实时生效、不落库；选着预设时转为自定义曲线 */
    setEqBandGain(index: number, db: number): void {
        const eq = store.get(eqAtom);
        if (!Number.isInteger(index) || index < 0 || index >= GRAPHIC_EQ.freqs.length) return;
        if (!Number.isFinite(db)) return;
        const gains = [...eq.gains];
        gains[index] = clamp(db, GRAPHIC_EQ.minGain, GRAPHIC_EQ.maxGain);
        store.set(eqAtom, { gains, customGains: eq.customGains });
        this.apply();
    }

    /** 拖动结束：把当前均衡器落库 */
    commitEq(): void {
        appConfig.setConfig({ 'audioEffect.eq': store.get(eqAtom) });
    }

    /**
     * 选均衡预设；null = 回到自定义曲线（恢复切走前的快照）。
     * 内置预设把曲线换成预设曲线；音效包里的（参数均衡）保留图形曲线不动。
     */
    selectEqPreset(presetId: string | null): void {
        const eq = store.get(eqAtom);
        let next: IAudioEffectEqConfig;
        if (presetId === null) {
            if (!eq.presetId) return;
            // 回到自定义曲线：恢复快照，快照本身保留（与 Android selectEqCustom 一致）
            const custom = eq.customGains ?? eq.gains;
            next = { gains: [...custom], customGains: eq.customGains };
        } else {
            if (this.getPreset(presetId)?.kind !== 'eq') return;
            const customGains = eq.presetId ? eq.customGains : [...eq.gains];
            const curve = builtinEqCurve(presetId);
            next = { gains: curve ? [...curve] : eq.gains, presetId, customGains };
        }
        store.set(eqAtom, next);
        this.commitEq();
        this.apply();
    }

    // ─── 音效 ───

    /** 选音效；null = 无 */
    selectEffect(presetId: string | null): void {
        const effect = store.get(effectAtom);
        if (presetId !== null && this.getPreset(presetId)?.kind !== 'effect') return;
        const next: IAudioEffectSlot = { knobs: effect.knobs };
        if (presetId) next.presetId = presetId;
        store.set(effectAtom, next);
        this.commitEffect();
        this.apply();
    }

    /** 拖动当前音效的旋钮（0..1）：实时生效、不落库 */
    setKnob(knobId: string, value: number): void {
        const effect = store.get(effectAtom);
        const preset = effect.presetId ? this.getPreset(effect.presetId) : undefined;
        if (!preset || !preset.knobs.some((k) => k.id === knobId) || !Number.isFinite(value))
            return;
        const knobs = {
            ...effect.knobs,
            [preset.id]: { ...effect.knobs[preset.id], [knobId]: clamp(value, 0, 1) },
        };
        store.set(effectAtom, { ...effect, knobs });
        this.apply();
    }

    /** 当前音效的旋钮全部恢复默认并落库 */
    resetKnobs(): void {
        const effect = store.get(effectAtom);
        const preset = effect.presetId ? this.getPreset(effect.presetId) : undefined;
        if (!preset) return;
        const knobs = { ...effect.knobs };
        delete knobs[preset.id];
        store.set(effectAtom, { ...effect, knobs });
        this.commitEffect();
        this.apply();
    }

    /** 拖动结束：把音效槽落库 */
    commitEffect(): void {
        appConfig.setConfig({ 'audioEffect.effect': toEffectConfig(store.get(effectAtom)) });
    }

    // ─── 音量提升 ───

    /** 拖动音量提升（dB，夹到 VOLUME_BOOST、取整）：实时生效、不落库 */
    setVolumeBoost(db: number): void {
        if (!Number.isFinite(db)) return;
        store.set(volumeBoostAtom, normalizeVolumeBoost(db));
        this.apply();
    }

    /** 拖动结束：把音量提升落库 */
    commitVolumeBoost(): void {
        appConfig.setConfig({ 'audioEffect.boost': store.get(volumeBoostAtom) });
    }

    // ─── 音效包 ───

    /** 导入第一步：校验并暂存，返回摘要（包名 / 作者 / 许可证 / 预设 / 被丢弃的预设 / 是否覆盖 / 错误码） */
    prepareImport(source: EffectPackImportSource): Promise<IEffectPackImportPreview> {
        return this.library.prepareImport(source);
    }

    /** 外部入口（拖入、双击打开、深链）：prepare 后放进 pendingImport，由界面弹确认 */
    requestImport(source: EffectPackImportSource): Promise<void> {
        return this.library.requestImport(source);
    }

    /** 导入第二步：确认落盘（同 id 覆盖）；token 失效返回 false */
    confirmImport(token: string): Promise<boolean> {
        return this.library.confirmImport(token);
    }

    cancelImport(token: string): Promise<void> {
        return this.library.cancelImport(token);
    }

    /** 关掉 pendingImport（失败提示看完了，或用户取消） */
    dismissPendingImport(): Promise<void> {
        return this.library.dismissPendingImport();
    }

    /** 删除音效包；选中的预设属于它时回落为无 */
    async deletePack(packId: string): Promise<void> {
        await this.library.deletePack(packId);
        this.dropMissingPresets();
        this.apply();
    }

    /** 导出当前均衡器（选着预设就导出预设，否则导出 10 段曲线） */
    exportCurrentEq(destPath: string, name: string): Promise<void> {
        const eq = store.get(eqAtom);
        const preset = eq.presetId ? this.getPreset(eq.presetId) : undefined;
        return this.library.exportPresets(destPath, name, [
            preset ?? this.library.graphicEqPreset(eq.gains, name),
        ]);
    }

    /** 导出当前音效（旋钮默认值换成当前值）；没选音效时 reject */
    exportCurrentEffect(destPath: string, name: string): Promise<void> {
        const effect = store.get(effectAtom);
        const preset = effect.presetId ? this.getPreset(effect.presetId) : undefined;
        if (!preset) return Promise.reject(new Error('No effect selected'));
        const values = effect.knobs[preset.id] ?? {};
        const knobs = preset.knobs.map((k) => ({ ...k, default: values[k.id] ?? k.default }));
        return this.library.exportPresets(destPath, name, [{ ...preset, knobs }]);
    }

    /** 导出某个预设；找不到时 reject */
    exportPreset(presetId: string, destPath: string, name: string): Promise<void> {
        const preset: EffectPreset | undefined = this.getPreset(presetId);
        if (!preset) return Promise.reject(new Error('Preset not found'));
        return this.library.exportPresets(destPath, name, [preset]);
    }

    /** 从「打开方式」/ 拖入的路径里认领 .mfeffect（发起导入），返回其余路径 */
    claimPackFiles(paths: string[]): string[] {
        const isPack = (p: string) => p.toLowerCase().endsWith(EFFECT_PACK_EXT);
        // 排队导入，界面一次确认一个
        for (const p of paths.filter(isPack)) this.requestImport({ path: p }).catch(() => {});
        return paths.filter((p) => !isPack(p));
    }

    // ─── 内部 ───

    /**
     * 选中的预设已不存在（包被删、引擎不再提供该内置音效）→ 回落为无，并落库；
     * 内置音效要等引擎就绪、包预设要等索引核对完才能判断，此前保留用户的选择
     */
    private isMissing(id: string): boolean {
        if (this.getPreset(id)) return false;
        // 清单损坏（能力未知）时也不判缺失
        if (isBuiltinEffectId(id)) return this.builtinsKnown;
        if (isBuiltinPresetId(id)) return true;
        return this.library.settled;
    }

    private dropMissingPresets(): void {
        const eq = store.get(eqAtom);
        if (eq.presetId && this.isMissing(eq.presetId)) {
            store.set(eqAtom, { gains: eq.gains, customGains: eq.customGains });
            this.commitEq();
        }
        const effect = store.get(effectAtom);
        if (effect.presetId && this.isMissing(effect.presetId)) {
            store.set(effectAtom, { knobs: effect.knobs });
            this.commitEffect();
        }
    }

    private apply(): void {
        const state: ComposeState = {
            eq: store.get(eqAtom),
            effect: store.get(effectAtom),
            volumeBoostDb: store.get(volumeBoostAtom),
        };
        // 内置音效的峰值增益计入增益余量（peakGainDb → maxGainDb → 0）
        const builtins = store.get(engineAtom).builtins;
        const chain = composeChain(
            state,
            (id) => this.getPreset(id),
            (engineId) => {
                const effect = builtins.find((b) => b.id === engineId);
                return effect ? builtinPeakGainDb(effect) : 0;
            },
            // 播放器已在 <audio>.volume 上施加了 −A
            -SHARED_HEADROOM_DB,
        );
        store.set(activeAtom, isEffectActive(chain));
        if (!this.graph) {
            // 还没出过非空链：不接入，播放链路保持原样；接入或建图失败过就不再试（播放保持干声）
            if (chain.nodes.length === 0 || !this.host || this.attachFailed) return;
            this.graph = this.createGraph(this.host);
            if (!this.graph) return;
        }
        this.graph.update(chain);
    }

    /** 接入播放器并建音效图；失败返回 null（接入失败 = 播放器直出不变；建图失败 = 干声直连） */
    private createGraph(host: IAudioEffectHost): EffectGraph | null {
        try {
            const { context, source, destination } = host.attach();
            const graph = new EffectGraph({
                context,
                input: source,
                output: destination,
                workletUrl: WORKLET_URL,
                loadEngine: () => this.loadEngine().then((e) => e?.module ?? null),
                loadIr: (uri) => effectPack.readIr(uri),
                onChainError: (ids, error) =>
                    console.warn('[AudioEffect] engine rejected chain:', ids, error),
            });
            host.onDispose(() => {
                graph.destroy();
                if (this.graph === graph) this.graph = null;
            });
            return graph;
        } catch (err) {
            console.error('[AudioEffect] attach failed, playing without effects:', err);
            this.attachFailed = true;
            return null;
        }
    }
}

const audioEffect = new AudioEffect();
export default audioEffect;
export type {
    IAudioEffectEngineState,
    IAudioEffectPreset,
    IAudioEffectSlot,
    IPendingEffectImport,
} from './store';
