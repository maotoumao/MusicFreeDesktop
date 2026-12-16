/**
 * 音效引擎（wasm）的加载与能力查询（主线程）
 *
 * 只加载、编译一次：编译好的 WebAssembly.Module 交给 EffectGraph 传进每个引擎段；
 * 同时在主线程临时实例化一份，调 fx_builtin_list 取「支持的 chainVersion + 内置音效清单」，
 * 供音效包校验（契约 §11：不用写死的清单）与界面列出内置音效。
 */
import { engineSupportOf, parseBuiltinList } from '@common/audioEffect/builtins';
import { BUILTIN_LIST_LIMITS } from '@common/audioEffect/limits';
import type { BuiltinEffect } from '@common/audioEffect/types';
import type { IEffectEngineSupport } from '@appTypes/infra/effectPack';
import { bindFxExports, readCString, stubImports } from './worklet/fxAbi';

export interface IEffectEngine {
    module: WebAssembly.Module;
    /**
     * 校验音效包用：引擎支持的 chainVersion（与 spec 常量取较小者）与内置音效；
     * null = 清单整份损坏、能力未知（引擎照常处理声音，但不能据此校验 / 重建音效包）
     */
    support: IEffectEngineSupport | null;
    /** 引擎内置音效清单（已经共用核心校验） */
    builtins: BuiltinEffect[];
}

export class EffectEngineLoader {
    private loading: Promise<IEffectEngine | null> | null = null;

    /** loadBytes：引擎 wasm 原始字节；没有引擎返回 null */
    constructor(private readonly loadBytes: () => Promise<ArrayBuffer | null>) {}

    /** 加载、编译并查询能力（只做一次）；没有引擎或加载失败返回 null */
    load(): Promise<IEffectEngine | null> {
        this.loading ??= this.doLoad().catch((err): null => {
            console.error('[AudioEffect] load engine failed:', err);
            return null;
        });
        return this.loading;
    }

    private async doLoad(): Promise<IEffectEngine | null> {
        const bytes = await this.loadBytes();
        if (!bytes) return null;
        const module = await WebAssembly.compile(bytes);
        const instance = await WebAssembly.instantiate(module, stubImports(module));
        const wasm = bindFxExports(instance.exports);
        const list = parseBuiltinList(
            readCString(wasm.memory, wasm.fx_builtin_list(), BUILTIN_LIST_LIMITS.bytes + 1),
        );
        if (!list) {
            console.error('[AudioEffect] engine builtin list is corrupt, capability unknown');
            return { module, support: null, builtins: [] };
        }
        const noGain = list.effects.filter(
            (e) => e.peakGainDb === undefined && e.maxGainDb === undefined,
        );
        if (noGain.length) {
            // 增益余量按 0 计，开这些音效可能削波
            console.warn(
                '[AudioEffect] builtins without peak/max gain:',
                noGain.map((e) => e.id),
            );
        }
        const { support, mismatch } = engineSupportOf(list);
        if (mismatch) {
            console.warn(
                `[AudioEffect] chainVersion mismatch: engine ${list.chainVersion}, using ${support.chainVersion}`,
            );
        }
        return {
            module,
            // 跨 contextBridge 传：Map 展开成数组
            support: {
                chainVersion: support.chainVersion,
                builtins: [...(support.builtins ?? new Map())].map(([id, knobs]) => ({
                    id,
                    knobs: [...knobs],
                })),
            },
            builtins: list.effects,
        };
    }
}
