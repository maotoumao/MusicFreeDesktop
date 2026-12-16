/**
 * 音效引擎 wasm 的 C ABI 绑定（对齐私有引擎仓库的 fx_c.h；纯 TS，worklet 与主线程共用，可直接 node --test）
 *
 * - 导出名与头文件函数名一致；emscripten 产物可能带下划线前缀（_fx_create），两种都认
 * - 指针 / size_t 均为 wasm32 的 i32；fx_engine* 句柄为 0 表示 NULL
 * - 独立编译（STANDALONE_WASM）的模块只会导入少量 env / wasi_snapshot_preview1 函数，一律给空实现
 * - worklet 作用域里不一定有 TextEncoder / TextDecoder，UTF-8 自己编解码
 */

/** fx_c.h 的导出（已去掉下划线前缀） */
export interface IFxWasmExports {
    memory: WebAssembly.Memory;
    /** 创建并 configure；失败返回 0（NULL） */
    fx_create(sampleRate: number, channels: number): number;
    fx_destroy(handle: number): void;
    fx_configure(handle: number, sampleRate: number, channels: number): void;
    /** json 不要求以 NUL 结尾；返回 0 成功，非 0 失败（错误串用 fx_last_error 取），失败时当前链不变 */
    fx_set_chain(handle: number, json: number, len: number): number;
    /** 以 NUL 结尾的错误串地址；没有错误时指向 "" */
    fx_last_error(handle: number): number;
    /** nodeId / param 为以 NUL 结尾的 UTF-8 字符串地址 */
    fx_set_param(handle: number, nodeId: number, param: number, value: number): void;
    /** 就地处理交错 float PCM */
    fx_process(handle: number, interleaved: number, frames: number): void;
    fx_flush(handle: number): void;
    /** 写入 fx_stats_t（读后清零） */
    fx_take_stats(handle: number, out: number): void;
    fx_alloc(bytes: number): number;
    fx_free(ptr: number): void;
    /** 静态 JSON 串地址：{"chainVersion":N,"builtins":[...]} */
    fx_builtin_list(): number;
    /** 释放换链淡化后退役的旧链（setChain 后约 100 ms、在 process 之外调）；旧引擎可能没有 */
    fx_reclaim?(handle: number): void;
    /**
     * 卷积湿声峰值补偿 comp ∈ [0, 1]：planar 为各声道依次连续的 float32，channels ∈ {1, 2, 4}；
     * 参数非法或内存不足返回 1，ir 频谱溢出返回 0（不要接卷积）。旧引擎可能没有
     */
    fx_ir_wet_compensation?(
        planar: number,
        frames: number,
        channels: number,
        sampleRate: number,
        normalize: number,
    ): number;
}

/** 诊断统计（与 Android fxGetStats 同形） */
export interface IFxStats {
    active: boolean;
    sampleRate: number;
    channels: number;
    framesProcessed: number;
    inputPeak: number;
    outputPeak: number;
    inputRms: number;
    outputRms: number;
}

const EXPORT_NAMES = [
    'fx_create',
    'fx_destroy',
    'fx_configure',
    'fx_set_chain',
    'fx_last_error',
    'fx_set_param',
    'fx_process',
    'fx_flush',
    'fx_take_stats',
    'fx_alloc',
    'fx_free',
    'fx_builtin_list',
] as const;

/**
 * fx_stats_t 布局：int32 active / sampleRate / channels / reserved（0..15）、
 * uint64 frames（16..23）、float inPeak / outPeak / inRms / outRms（24..39）
 */
export const FX_STATS_BYTES = 40;

/** 模块声明的函数导入逐个给空实现（proc_exit、fd_write 等返回 0） */
export function stubImports(module: WebAssembly.Module): WebAssembly.Imports {
    const imports: Record<string, Record<string, WebAssembly.ImportValue>> = {};
    for (const item of WebAssembly.Module.imports(module)) {
        if (item.kind !== 'function') continue;
        imports[item.module] ??= {};
        imports[item.module][item.name] = () => 0;
    }
    return imports;
}

/**
 * 取出 C ABI 导出并完成初始化：reactor 形态（STANDALONE_WASM 无 main）要先调 _initialize
 * 跑全局构造；缺导出时抛错
 */
export function bindFxExports(raw: WebAssembly.Exports): IFxWasmExports {
    const pick = (name: string) => raw[name] ?? raw[`_${name}`];
    const memory = raw.memory;
    if (!(memory instanceof WebAssembly.Memory)) throw new Error('Missing export: memory');
    const bound: Record<string, unknown> = { memory };
    for (const name of EXPORT_NAMES) {
        const fn = pick(name);
        if (typeof fn !== 'function') throw new Error(`Missing export: ${name}`);
        bound[name] = fn;
    }
    for (const name of ['fx_reclaim', 'fx_ir_wet_compensation']) {
        const fn = pick(name);
        if (typeof fn === 'function') bound[name] = fn;
    }
    const init = raw._initialize ?? raw.__wasm_call_ctors;
    if (typeof init === 'function') (init as () => void)();
    return bound as unknown as IFxWasmExports;
}

export function encodeUtf8(text: string): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < text.length; i++) {
        let code = text.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
            const low = text.charCodeAt(i + 1);
            if (low >= 0xdc00 && low <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
                i++;
            }
        }
        if (code < 0x80) out.push(code);
        else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
        else if (code < 0x10000) {
            out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
        } else {
            out.push(
                0xf0 | (code >> 18),
                0x80 | ((code >> 12) & 0x3f),
                0x80 | ((code >> 6) & 0x3f),
                0x80 | (code & 0x3f),
            );
        }
    }
    return Uint8Array.from(out);
}

/** 宽松的 UTF-8 解码（坏字节记作 U+FFFD） */
export function decodeUtf8(bytes: Uint8Array): string {
    let text = '';
    for (let i = 0; i < bytes.length;) {
        const b = bytes[i];
        const extra = b < 0x80 ? 0 : b >= 0xf0 && b < 0xf8 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : -1;
        if (extra < 0 || i + extra >= bytes.length + (extra === 0 ? 1 : 0)) {
            text += '�';
            i++;
            continue;
        }
        let code = extra === 0 ? b : b & (0x3f >> extra);
        let ok = true;
        for (let k = 1; k <= extra; k++) {
            const c = bytes[i + k];
            if ((c & 0xc0) !== 0x80) ok = false;
            code = (code << 6) | (c & 0x3f);
        }
        if (!ok) {
            text += '�';
            i++;
            continue;
        }
        text += String.fromCodePoint(code);
        i += extra + 1;
    }
    return text;
}

/** 读 wasm 内存里以 NUL 结尾的 UTF-8 字符串，最多 maxBytes 字节 */
export function readCString(memory: WebAssembly.Memory, ptr: number, maxBytes: number): string {
    if (!ptr) return '';
    const limit = Math.max(0, Math.min(maxBytes, memory.buffer.byteLength - ptr));
    const bytes = new Uint8Array(memory.buffer, ptr, limit);
    const end = bytes.indexOf(0);
    return decodeUtf8(end < 0 ? bytes : bytes.subarray(0, end));
}

/** 把字符串写进 wasm 内存（nulTerminated：末尾补 0），返回地址；调用方负责 fx_free */
export function writeString(
    wasm: IFxWasmExports,
    text: string,
    nulTerminated: boolean,
): { ptr: number; len: number } {
    const bytes = encodeUtf8(text);
    const ptr = wasm.fx_alloc(bytes.length + 1);
    if (!ptr) throw new Error('fx_alloc failed');
    const view = new Uint8Array(wasm.memory.buffer, ptr, bytes.length + 1);
    view.set(bytes);
    view[bytes.length] = 0;
    return { ptr, len: nulTerminated ? bytes.length + 1 : bytes.length };
}

/** 读 fx_stats_t */
export function readStats(memory: WebAssembly.Memory, ptr: number): IFxStats {
    const view = new DataView(memory.buffer, ptr, FX_STATS_BYTES);
    return {
        active: view.getInt32(0, true) !== 0,
        sampleRate: view.getInt32(4, true),
        channels: view.getInt32(8, true),
        framesProcessed: Number(view.getBigUint64(16, true)),
        inputPeak: view.getFloat32(24, true),
        outputPeak: view.getFloat32(28, true),
        inputRms: view.getFloat32(32, true),
        outputRms: view.getFloat32(36, true),
    };
}
