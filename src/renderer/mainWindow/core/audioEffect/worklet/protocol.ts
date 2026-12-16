/**
 * 音效 worklet 的主线程 ↔ AudioWorkletProcessor 消息约定（两边共用，纯类型与常量）
 */
import type { IFxStats } from './fxAbi';

/** registerProcessor 的名字 */
export const FX_PROCESSOR_NAME = 'musicfree-fx-engine';
/** 输入声道探针：不出声，只在输入声道数变化时回报（>2 声道整链旁路，与 Android 一致） */
export const FX_PROBE_NAME = 'musicfree-fx-probe';

/** 探针 → 主线程 */
export type FxProbeEvent = { type: 'channels'; count: number };

/** 构造 AudioWorkletNode 时的 processorOptions */
export interface IFxProcessorOptions {
    /** 主线程编译好的引擎模块（可结构化克隆进 worklet，免去在音频线程编译）；null = 没有引擎，直通 */
    wasm: WebAssembly.Module | null;
    /** 初始子链（契约 §1 的 JSON） */
    chain: string;
    /** 初始链的序号，回报建链结果时带回 */
    seq: number;
}

/** 主线程 → processor */
export type FxProcessorCommand =
    | { type: 'setChain'; seq: number; chain: string }
    | { type: 'setParam'; node: string; param: string; value: number }
    | { type: 'flush' }
    /** 释放换链后退役的旧链（主线程在 setChain 后约 100 ms 发） */
    | { type: 'reclaim' }
    /** 取统计（读后清零），回 stats 事件 */
    | { type: 'takeStats'; id: number }
    /** 节点已从图上摘下：processor 停止处理，可被回收 */
    | { type: 'dispose' };

/** processor → 主线程 */
export type FxProcessorEvent =
    /** 引擎实例化结果（只在有 wasm 时发；ok=false：实例化失败，继续直通） */
    | { type: 'ready'; ok: boolean; message?: string }
    /** 建链结果；失败时引擎保持上一条链，error 为 fx_last_error */
    | { type: 'chainResult'; seq: number; ok: boolean; error?: string }
    /** takeStats 的回复；直通（没有引擎）时为 null */
    | { type: 'stats'; id: number; stats: IFxStats | null }
    /** 引擎出错（wasm trap 等）：已释放，这个节点之后一直直通 */
    | { type: 'fault'; message: string };
