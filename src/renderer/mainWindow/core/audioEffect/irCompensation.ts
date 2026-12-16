/**
 * 卷积湿声峰值补偿（主线程）
 *
 * 桌面卷积用 Web Audio ConvolverNode（Chromium 自己按规范 normalize），湿声 GainNode 要设成 wet·comp。
 * comp 由引擎 C ABI fx_ir_wet_compensation 算，与 Android 引擎内部是同一个函数（定义见私有引擎仓库
 * ALGORITHMS.md §8；链首余量按 CONVOLVER_WET_PEAK_DB 计入，见 @common/audioEffect/compose）。
 * worklet 里的引擎实例拿不到解码后的 ir，所以每次在主线程临时实例化一个，用完即弃（只在解出新 ir 时算）。
 * 算不出（模块缺导出、实例化失败、内存不足）一律按 1（不补偿）：引擎不可用时整链本来就退回原声。
 * 返回 0 = ir 频谱溢出（极大的有限值）：卷积会出 Inf，调用方不接 ConvolverNode、只出干声。
 */
import { bindFxExports, stubImports } from './worklet/fxAbi';

/** comp ∈ [0, 1]：ir 已在图的采样率、已截尾；normalize 与 ConvolverNode.normalize 一致 */
export async function computeIrCompensation(
    module: WebAssembly.Module,
    ir: AudioBuffer,
    normalize: boolean,
): Promise<number> {
    try {
        const wasm = bindFxExports(
            (await WebAssembly.instantiate(module, stubImports(module))).exports,
        );
        if (!wasm.fx_ir_wet_compensation) return 1;
        const frames = ir.length;
        const channels = ir.numberOfChannels;
        const ptr = wasm.fx_alloc(frames * channels * 4);
        if (!ptr) return 1;
        // planar：各声道依次连续存放
        const heap = new Float32Array(wasm.memory.buffer, ptr, frames * channels);
        for (let ch = 0; ch < channels; ch++) {
            heap.set(ir.getChannelData(ch).subarray(0, frames), ch * frames);
        }
        const comp = wasm.fx_ir_wet_compensation(
            ptr,
            frames,
            channels,
            ir.sampleRate,
            normalize ? 1 : 0,
        );
        wasm.fx_free(ptr);
        return comp >= 0 && comp <= 1 ? comp : 1;
    } catch (err) {
        console.warn('[EffectGraph] ir wet compensation failed:', err);
        return 1;
    }
}

/** 按解码后的 ir（AudioBuffer）与 normalize 缓存 comp；ir 缓存释放后跟着回收 */
export class IrCompensation {
    private readonly cache = new WeakMap<AudioBuffer, Map<boolean, Promise<number>>>();

    constructor(private readonly loadEngine: () => Promise<WebAssembly.Module | null>) {}

    get(ir: AudioBuffer, normalize: boolean): Promise<number> {
        let byNormalize = this.cache.get(ir);
        if (!byNormalize) {
            byNormalize = new Map();
            this.cache.set(ir, byNormalize);
        }
        let pending = byNormalize.get(normalize);
        if (!pending) {
            pending = this.loadEngine().then((module) =>
                module ? computeIrCompensation(module, ir, normalize) : 1,
            );
            byNormalize.set(normalize, pending);
        }
        return pending;
    }
}
