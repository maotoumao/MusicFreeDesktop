/**
 * 音效 AudioWorkletProcessor（单独的 webpack entry：audio_effect_worklet，target webworker）
 *
 * 薄壳：主线程把编译好的 WebAssembly.Module 经 processorOptions 传进来，构造时同步实例化引擎，
 * 第一个渲染块就是处理后的声音（异步实例化会先直通几块再突变，换链交叉淡化时能听到咔哒，已实测）。
 * 没有 wasm 或实例化失败时直通，并经 port 回报主线程。
 * 引擎出错（trap、消息处理抛错）后释放引擎、这个节点永久直通并回报 fault；建链被引擎拒绝不算出错（保留旧链）。
 * 同一模块里还注册了输入声道探针（FX_PROBE_NAME）。
 */
import { copyThrough, createFxEngine, PassthroughEngine, type IFxEngine } from './fxEngine';
import {
    FX_PROBE_NAME,
    FX_PROCESSOR_NAME,
    type FxProbeEvent,
    type FxProcessorCommand,
    type FxProcessorEvent,
    type IFxProcessorOptions,
} from './protocol';

// AudioWorkletGlobalScope 的全局（TS 的 DOM 库里没有）
declare const sampleRate: number;
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
    constructor(options?: unknown);
}
declare function registerProcessor(
    name: string,
    ctor: new (options: any) => AudioWorkletProcessor,
): void;

class FxEngineProcessor extends AudioWorkletProcessor {
    private engine: IFxEngine | null;
    private faulted = false;

    constructor(options: { processorOptions: IFxProcessorOptions }) {
        super(options);
        const { wasm, chain, seq } = options.processorOptions;
        this.port.onmessage = (event: MessageEvent<FxProcessorCommand>) => this.receive(event.data);
        let engine: IFxEngine = new PassthroughEngine();
        if (wasm) {
            try {
                engine = createFxEngine(wasm, sampleRate);
                this.post({ type: 'ready', ok: true });
            } catch (err) {
                this.post({ type: 'ready', ok: false, message: String(err) });
            }
        }
        this.engine = engine;
        this.apply({ type: 'setChain', seq, chain });
    }

    process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        if (!this.engine) return false;
        const output = outputs[0];
        if (!output || output.length === 0) return true;
        try {
            this.engine.process(inputs[0] ?? [], output);
        } catch (err) {
            // 引擎出错（如 wasm trap）：之后一直直通，不让整个音频线程停摆
            this.fault(err);
            copyThrough(inputs[0] ?? [], output);
        }
        return true;
    }

    private receive(command: FxProcessorCommand): void {
        if (command.type === 'takeStats' && !this.engine) {
            this.post({ type: 'stats', id: command.id, stats: null });
            return;
        }
        if (command.type === 'dispose') {
            this.release();
            this.engine = null;
            this.port.close();
            return;
        }
        this.apply(command);
    }

    private apply(command: FxProcessorCommand): void {
        const engine = this.engine;
        if (!engine) return;
        try {
            if (command.type === 'setChain') {
                const error = engine.setChain(command.chain);
                if (error === null) this.post({ type: 'chainResult', seq: command.seq, ok: true });
                else this.post({ type: 'chainResult', seq: command.seq, ok: false, error });
            } else if (command.type === 'takeStats') {
                this.post({ type: 'stats', id: command.id, stats: engine.takeStats() });
            } else if (command.type === 'setParam') {
                engine.setParam(command.node, command.param, command.value);
            } else if (command.type === 'flush') {
                engine.flush();
            } else if (command.type === 'reclaim') {
                engine.reclaim();
            }
        } catch (err) {
            if (command.type === 'setChain') {
                this.post({ type: 'chainResult', seq: command.seq, ok: false, error: String(err) });
            } else if (command.type === 'takeStats') {
                this.post({ type: 'stats', id: command.id, stats: null });
            }
            this.fault(err);
        }
    }

    /** 引擎出错：释放并换成永久直通 */
    private fault(err: unknown): void {
        if (this.faulted) return;
        this.faulted = true;
        this.release();
        this.engine = new PassthroughEngine();
        this.post({ type: 'fault', message: String(err) });
    }

    private release(): void {
        try {
            this.engine?.dispose();
        } catch {
            // 出错的引擎释放时可能再抛，忽略
        }
    }

    private post(event: FxProcessorEvent): void {
        this.port.postMessage(event);
    }
}

/** 输入声道探针：没有输出，只回报输入声道数的变化（没有活动输入时不报） */
class FxProbeProcessor extends AudioWorkletProcessor {
    private channels = 0;
    private alive = true;

    constructor(options: unknown) {
        super(options);
        this.port.onmessage = () => {
            this.alive = false;
            this.port.close();
        };
    }

    process(inputs: Float32Array[][]): boolean {
        const count = inputs[0]?.length ?? 0;
        if (count > 0 && count !== this.channels) {
            this.channels = count;
            const event: FxProbeEvent = { type: 'channels', count };
            this.port.postMessage(event);
        }
        return this.alive;
    }
}

registerProcessor(FX_PROCESSOR_NAME, FxEngineProcessor);
registerProcessor(FX_PROBE_NAME, FxProbeProcessor);
