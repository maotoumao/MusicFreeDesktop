/**
 * 音效引擎的 JS 宿主（运行在 AudioWorkletGlobalScope，纯 TS、不依赖 DOM，可直接 node --test）
 *
 * 引擎是闭源 C++ 编译成的 wasm（C ABI 见 fxAbi.ts），这里只做内存搬运：
 * Web Audio 的分声道 Float32Array ↔ 引擎的交错缓冲，以及字符串 / 统计结构的编解码。
 */
import {
    bindFxExports,
    FX_STATS_BYTES,
    readCString,
    readStats,
    stubImports,
    writeString,
    type IFxStats,
    type IFxWasmExports,
} from './fxAbi';

/** fx_last_error 的长度上限 */
const ERROR_MAX_BYTES = 4096;

/** processor 看到的引擎 */
export interface IFxEngine {
    /** 整链替换；返回 null 表示成功，否则为错误串（引擎保持上一条链） */
    setChain(json: string): string | null;
    setParam(node: string, param: string, value: number): void;
    /** inputs / outputs 为 AudioWorkletProcessor.process 的第一个端口 */
    process(input: readonly Float32Array[], output: Float32Array[]): void;
    flush(): void;
    /** 释放换链后退役的旧链（不在 process 里调） */
    reclaim(): void;
    /** 自上次读取以来的统计（读后清零）；直通时为 null */
    takeStats(): IFxStats | null;
    /** 释放引擎（节点摘下后） */
    dispose(): void;
}

/** 引擎固定按立体声处理：单声道输入由 AudioWorkletNode 的 speakers 上混成双声道 */
export const ENGINE_CHANNELS = 2;

/** 把输入复制到输出；缺的声道用第一个声道补，没有输入则输出静音 */
export function copyThrough(input: readonly Float32Array[], output: Float32Array[]): void {
    for (let ch = 0; ch < output.length; ch++) {
        const src = input[ch] ?? input[0];
        if (src) output[ch].set(src.subarray(0, output[ch].length));
        else output[ch].fill(0);
    }
}

/** 没有引擎时的直通实现 */
export class PassthroughEngine implements IFxEngine {
    setChain(): string | null {
        return null;
    }
    setParam(): void {}
    process(input: readonly Float32Array[], output: Float32Array[]): void {
        copyThrough(input, output);
    }
    flush(): void {}
    reclaim(): void {}
    takeStats(): IFxStats | null {
        return null;
    }
    dispose(): void {}
}

export class WasmFxEngine implements IFxEngine {
    private readonly handle: number;
    private readonly statsPtr: number;
    private bufferPtr = 0;
    private bufferFrames = 0;
    /** 交错缓冲的视图：memory grow 换了 buffer 或缓冲重分配时才重建 */
    private view: Float32Array | null = null;

    constructor(
        private readonly wasm: IFxWasmExports,
        sampleRate: number,
    ) {
        this.handle = wasm.fx_create(sampleRate, ENGINE_CHANNELS);
        if (!this.handle) throw new Error('fx_create failed');
        this.statsPtr = wasm.fx_alloc(FX_STATS_BYTES);
        if (!this.statsPtr) {
            wasm.fx_destroy(this.handle);
            throw new Error('fx_alloc failed');
        }
    }

    setChain(json: string): string | null {
        const { ptr, len } = writeString(this.wasm, json, false);
        try {
            if (this.wasm.fx_set_chain(this.handle, ptr, len) === 0) return null;
        } finally {
            this.wasm.fx_free(ptr);
        }
        const error = readCString(
            this.wasm.memory,
            this.wasm.fx_last_error(this.handle),
            ERROR_MAX_BYTES,
        );
        return error || 'setChain failed';
    }

    setParam(node: string, param: string, value: number): void {
        if (!Number.isFinite(value)) return;
        const nodeStr = writeString(this.wasm, node, true);
        try {
            const paramStr = writeString(this.wasm, param, true);
            try {
                this.wasm.fx_set_param(this.handle, nodeStr.ptr, paramStr.ptr, value);
            } finally {
                this.wasm.fx_free(paramStr.ptr);
            }
        } finally {
            this.wasm.fx_free(nodeStr.ptr);
        }
    }

    process(input: readonly Float32Array[], output: Float32Array[]): void {
        const frames = output[0]?.length ?? 0;
        if (frames === 0) return;
        const buf = this.bufferView(frames);
        const left = input[0];
        const right = input[1] ?? input[0];
        for (let i = 0; i < frames; i++) {
            buf[2 * i] = left ? left[i] : 0;
            buf[2 * i + 1] = right ? right[i] : 0;
        }
        this.wasm.fx_process(this.handle, this.bufferPtr, frames);
        // 引擎处理中可能 grow 了 memory
        const out = this.bufferView(frames);
        const outLeft = output[0];
        const outRight = output[1];
        for (let i = 0; i < frames; i++) {
            outLeft[i] = out[2 * i];
            if (outRight) outRight[i] = out[2 * i + 1];
        }
    }

    flush(): void {
        this.wasm.fx_flush(this.handle);
    }

    reclaim(): void {
        this.wasm.fx_reclaim?.(this.handle);
    }

    takeStats(): IFxStats | null {
        this.wasm.fx_take_stats(this.handle, this.statsPtr);
        return readStats(this.wasm.memory, this.statsPtr);
    }

    dispose(): void {
        if (this.bufferPtr) this.wasm.fx_free(this.bufferPtr);
        this.bufferPtr = 0;
        this.bufferFrames = 0;
        this.view = null;
        this.wasm.fx_free(this.statsPtr);
        this.wasm.fx_destroy(this.handle);
    }

    /** frames 帧交错缓冲的视图（不够大就重分配） */
    private bufferView(frames: number): Float32Array {
        if (frames > this.bufferFrames) {
            if (this.bufferPtr) this.wasm.fx_free(this.bufferPtr);
            this.bufferPtr = 0;
            this.bufferFrames = 0;
            this.view = null;
            const ptr = this.wasm.fx_alloc(frames * ENGINE_CHANNELS * 4);
            if (!ptr) throw new Error('fx_alloc failed');
            this.bufferPtr = ptr;
            this.bufferFrames = frames;
        }
        const size = frames * ENGINE_CHANNELS;
        let view = this.view;
        if (!view || view.buffer !== this.wasm.memory.buffer || view.length !== size) {
            view = new Float32Array(this.wasm.memory.buffer, this.bufferPtr, size);
            this.view = view;
        }
        return view;
    }
}

/** 同步实例化引擎（模块已在主线程编译好）。失败时抛错，由 processor 回报主线程并直通 */
export function createFxEngine(module: WebAssembly.Module, sampleRate: number): IFxEngine {
    const instance = new WebAssembly.Instance(module, stubImports(module));
    return new WasmFxEngine(bindFxExports(instance.exports), sampleRate);
}
