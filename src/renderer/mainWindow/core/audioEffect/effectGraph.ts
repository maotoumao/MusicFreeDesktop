/**
 * EffectGraph — 把音效链落成 Web Audio 图
 *
 * 图 = 若干段串联（见 segments.ts）：引擎段是一个 AudioWorkletNode（wasm 引擎），卷积段是 ConvolverNode。
 * - update(chain) 是唯一入口：结构不变时只发参数 / 子链给现有节点（引擎内部自己做 30 ms 交叉淡化）；
 *   结构变了（增删卷积、换 ir、有无实际处理之间切换）就新建一组节点，两组并行 30 ms 线性交叉淡化后摘掉旧的。
 * - 空链 = 没有段，输入直连输出，即音效关闭（均衡「原声」+ 音效「无」+ 音量提升 0）时的旁路。
 * - 输入超过 2 声道（5.1 等）时整链旁路（与 Android 一致），声道数由 worklet 里的探针回报。
 * - 引擎不可用（worklet / wasm 加载失败、处理器报错）时也整链落成空链：卷积段不单独生效，
 *   免得没有余量 / 限幅时叠加混响削波。引擎只加载一次，失败后本图一直是干声。
 * - 卷积段湿声增益 = wet·comp（峰值补偿，见 irCompensation.ts），改 wet 时同样乘 comp；
 *   comp = 0（ir 频谱溢出）时不接 ConvolverNode，只出干声。
 * 不依赖 DOM 以外的东西，依赖（ir、wasm、worklet 地址）由构造注入，方便离屏脚本单独验证。
 */
import { PACK_LIMITS } from '@common/audioEffect/limits';
import type { ConvolverFx, EffectChain, EffectNode } from '@common/audioEffect/types';
import type { IFxStats } from './worklet/fxAbi';
import {
    FX_PROBE_NAME,
    FX_PROCESSOR_NAME,
    type FxProbeEvent,
    type FxProcessorEvent,
    type IFxProcessorOptions,
} from './worklet/protocol';
import { IrCompensation } from './irCompensation';
import { diffNodes, engineChainJson, segmentLayout, splitChain, type Segment } from './segments';

/** 换链 / 旁路的交叉淡化时长 */
const CROSSFADE_SECONDS = 0.03;
/** 连续参数的平滑时间常数（与引擎一致） */
const SMOOTHING_SECONDS = 0.02;
/** 等 worklet 回统计的上限 */
const STATS_TIMEOUT_MS = 500;
/** 解码复核 ir 时长的容差（重采样后可能多出几个样本） */
const IR_DURATION_TOLERANCE = 0.01;
/** 重采样后每声道最多保留的样本数（契约：每声道 192000 样本，超出截尾） */
const IR_MAX_FRAMES = 192000;
/** 换链后多久释放引擎里退役的旧链（等引擎内部交叉淡化结束） */
const RECLAIM_DELAY_MS = 100;
/** 引擎能处理的最大输入声道数；更多时整链旁路 */
const MAX_INPUT_CHANNELS = 2;
const EMPTY_CHAIN: EffectChain = { version: 1, nodes: [] };

export interface IEffectGraphDeps {
    context: BaseAudioContext;
    input: AudioNode;
    output: AudioNode;
    /** worklet 模块地址；加载失败时引擎段退化为直通 */
    workletUrl: string;
    /** 编译好的引擎模块（传给每个引擎段）；null = 没有引擎，直通 */
    loadEngine(): Promise<WebAssembly.Module | null>;
    /** ir 原始字节；读不到返回 null（该卷积段整段直通：干声 1、湿声 0；下次换链重试） */
    loadIr(uri: string): Promise<ArrayBuffer | null>;
    /** 引擎拒绝了某段子链（引擎保持上一条）；error 为 fx_last_error */
    onChainError?(nodeIds: string[], error: string): void;
}

interface IEngineStage {
    kind: 'engine';
    node: AudioNode;
    /** 段的出口；处理器崩溃（processorerror）时上一级直连到这里，整段直通 */
    output: GainNode;
    /** 段的入口（上一级的出口），assemble 时填 */
    input: AudioNode | null;
    port: MessagePort | null;
    /** 当前子链（同步参数时与新链比对） */
    nodes: EffectNode[];
}

interface IConvolverStage {
    kind: 'convolver';
    node: ConvolverFx;
    dry: GainNode;
    wet: GainNode;
    /** ir 读不到时只留干声 */
    hasIr: boolean;
    /** 湿声峰值补偿：湿声增益 = wet·comp */
    comp: number;
    nodes: AudioNode[];
}

type Stage = IEngineStage | IConvolverStage;

interface IInstance {
    layout: string;
    entry: GainNode;
    fade: GainNode;
    stages: Stage[];
}

export class EffectGraph {
    private current: IInstance | null = null;
    private latest: EffectChain = EMPTY_CHAIN;
    private inputChannels = MAX_INPUT_CHANNELS;
    /** 引擎不可用：之后整链落成空链 */
    private engineDown = false;
    private probe: AudioWorkletNode | null = null;
    private destroyed = false;
    private building = false;
    private chainSeq = 0;
    private workletReady: Promise<boolean> | null = null;
    private wasmModule: Promise<WebAssembly.Module | null> | null = null;
    private readonly irBuffers = new Map<string, Promise<AudioBuffer | null>>();
    private readonly irComp = new IrCompensation(() => this.ensureWasm());
    private statsSeq = 0;
    private readonly statsWaiters = new Map<number, (stats: IFxStats | null) => void>();

    /**
     * 接手宿主接好的干声直连（input → output）：先接上自己的空链实例，再断开那条直连；
     * 构造中途抛错时直连还在，播放不会哑
     */
    constructor(private readonly deps: IEffectGraphDeps) {
        const empty = this.buildSync([]);
        this.connectInstance(empty, 1);
        this.current = empty;
        try {
            deps.input.disconnect(deps.output);
        } catch {
            // 宿主没有接直连
        }
        this.startProbe();
    }

    /** 摘掉整个音效图（播放器销毁时），之后不再处理任何 update */
    destroy(): void {
        this.destroyed = true;
        const current = this.current;
        this.current = null;
        if (current) this.dispose(current);
        if (this.probe) {
            this.probe.port.postMessage({ type: 'dispose' });
            this.probe.port.close();
            try {
                this.deps.input.disconnect(this.probe);
            } catch {
                // 已断开
            }
            this.probe = null;
        }
    }

    /** 应用新链（幂等，可在拖动时高频调用）；destroy 之后忽略 */
    update(chain: EffectChain): void {
        this.latest = chain;
        this.render();
    }

    /** 清空引擎状态与尾音（换歌、跳转时可调用） */
    flush(): void {
        for (const stage of this.current?.stages ?? []) {
            if (stage.kind === 'engine') stage.port?.postMessage({ type: 'flush' });
        }
    }

    /**
     * 诊断统计（读后清零）：输入取第一个引擎段、输出取最后一个引擎段（卷积段不计）；
     * 没有引擎段或引擎没回复时为 null
     */
    async takeStats(): Promise<IFxStats | null> {
        const ports = (this.current?.stages ?? []).flatMap((s) =>
            s.kind === 'engine' && s.port ? [s.port] : [],
        );
        const all = await Promise.all(ports.map((port) => this.requestStats(port)));
        const stats = all.filter((s): s is IFxStats => s !== null);
        if (stats.length === 0) return null;
        const first = stats[0];
        const last = stats[stats.length - 1];
        return {
            ...first,
            active: stats.some((s) => s.active),
            outputPeak: last.outputPeak,
            outputRms: last.outputRms,
        };
    }

    private requestStats(port: MessagePort): Promise<IFxStats | null> {
        const id = ++this.statsSeq;
        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                this.statsWaiters.delete(id);
                resolve(null);
            }, STATS_TIMEOUT_MS);
            this.statsWaiters.set(id, (stats) => {
                clearTimeout(timer);
                this.statsWaiters.delete(id);
                resolve(stats);
            });
            port.postMessage({ type: 'takeStats', id });
        });
    }

    /** 实际要落成的链：输入超过 2 声道或引擎不可用时为空链（整链旁路） */
    private target(): EffectChain {
        const bypass = this.inputChannels > MAX_INPUT_CHANNELS || this.engineDown;
        return bypass ? EMPTY_CHAIN : this.latest;
    }

    /** 引擎不可用：按空链重新编排（正在构建时由构建结束后的重跑接上） */
    private markEngineDown(): void {
        if (this.engineDown) return;
        this.engineDown = true;
        this.render();
    }

    private render(): void {
        if (this.building || !this.current) return;
        const chain = this.target();
        const segments = splitChain(chain);
        if (segmentLayout(segments) === this.current.layout) {
            this.sync(this.current, segments);
            return;
        }
        this.building = true;
        this.build(segments)
            .then((instance) => this.swap(instance))
            .catch((err) => console.error('[EffectGraph] build failed:', err))
            .finally(() => {
                this.building = false;
                // 构建期间链（或输入声道数）又变了：再走一遍（结构相同就只同步参数）
                if (this.target() !== chain) this.render();
            });
    }

    // ─── 构建 ───

    private async build(segments: Segment[]): Promise<IInstance> {
        const needsEngine = segments.some((s) => s.kind === 'engine');
        const [workletOk, wasm] = needsEngine
            ? await Promise.all([this.ensureWorklet(), this.ensureWasm()])
            : [false, null];
        if (needsEngine && (!workletOk || !wasm)) this.engineDown = true;
        if (this.engineDown) return this.buildSync([]);
        const irs = await Promise.all(
            segments.map((s) => (s.kind === 'convolver' ? this.ensureIr(s.node.ir) : null)),
        );
        const comps = await Promise.all(
            segments.map((s, i) => {
                const ir = irs[i];
                return s.kind === 'convolver' && ir ? this.irComp.get(ir, s.node.normalize) : 1;
            }),
        );
        const stages = segments.map((s, i): Stage => {
            if (s.kind === 'engine') return this.createEngineStage(s.nodes, workletOk, wasm);
            return this.createConvolverStage(s.node, irs[i] ?? null, comps[i]);
        });
        const instance = this.assemble(segmentLayout(segments), stages);
        if (!this.engineDown) return instance;
        // 建引擎节点失败
        this.dispose(instance);
        return this.buildSync([]);
    }

    /** 不需要异步资源的实例（空链） */
    private buildSync(stages: Stage[]): IInstance {
        return this.assemble('', stages);
    }

    private assemble(layout: string, stages: Stage[]): IInstance {
        const ctx = this.deps.context;
        const entry = ctx.createGain();
        const fade = ctx.createGain();
        fade.gain.value = 0;
        let tail: AudioNode = entry;
        for (const stage of stages) {
            if (stage.kind === 'engine') {
                stage.input = tail;
                tail.connect(stage.node);
                stage.node.connect(stage.output);
                tail = stage.output;
            } else {
                const merge = ctx.createGain();
                tail.connect(stage.dry);
                // 没有卷积节点（comp = 0）时只接干声
                if (stage.nodes.length > 0) tail.connect(stage.nodes[0]);
                stage.dry.connect(merge);
                stage.wet.connect(merge);
                stage.nodes.push(merge);
                tail = merge;
            }
        }
        tail.connect(fade);
        return { layout, entry, fade, stages };
    }

    private createEngineStage(
        nodes: EffectNode[],
        workletOk: boolean,
        wasm: WebAssembly.Module | null,
    ): IEngineStage {
        const ctx = this.deps.context;
        if (!workletOk) {
            return this.passthroughStage(nodes);
        }
        const seq = ++this.chainSeq;
        const options: IFxProcessorOptions = { wasm, chain: engineChainJson(nodes), seq };
        let node: AudioWorkletNode;
        try {
            node = new AudioWorkletNode(ctx, FX_PROCESSOR_NAME, {
                numberOfInputs: 1,
                numberOfOutputs: 1,
                outputChannelCount: [2],
                channelCount: 2,
                channelCountMode: 'explicit',
                channelInterpretation: 'speakers',
                processorOptions: options,
            });
        } catch (err) {
            // 如 processorOptions 里的 Module 克隆不过去：这一段直通
            console.error('[EffectGraph] create engine node failed:', err);
            this.engineDown = true;
            return this.passthroughStage(nodes);
        }
        const stage: IEngineStage = {
            kind: 'engine',
            node,
            output: ctx.createGain(),
            input: null,
            port: node.port,
            nodes,
        };
        // 处理器崩溃后浏览器让它一直输出静音：换成直通
        node.onprocessorerror = () => {
            console.error('[EffectGraph] processorerror, passthrough');
            this.bypassStage(stage);
            this.markEngineDown();
        };
        this.scheduleReclaim(stage);
        node.port.onmessage = (event: MessageEvent<FxProcessorEvent>) => {
            const data = event.data;
            if (data?.type === 'chainResult' && !data.ok) {
                this.deps.onChainError?.(
                    stage.nodes.map((n) => n.id),
                    data.error ?? '',
                );
            } else if (data?.type === 'stats') {
                this.statsWaiters.get(data.id)?.(data.stats);
            } else if (data?.type === 'ready' && !data.ok) {
                console.warn('[EffectGraph] engine unavailable:', data.message);
                this.markEngineDown();
            } else if (data?.type === 'fault') {
                console.error('[EffectGraph] engine fault, passthrough:', data.message);
                this.markEngineDown();
            }
        };
        return stage;
    }

    /** 不处理的引擎段（worklet / 引擎不可用）：一个增益节点 */
    private passthroughStage(nodes: EffectNode[]): IEngineStage {
        const ctx = this.deps.context;
        return {
            kind: 'engine',
            node: ctx.createGain(),
            output: ctx.createGain(),
            input: null,
            port: null,
            nodes,
        };
    }

    /** 引擎段整段直通：摘掉处理器节点，上一级直连段出口 */
    private bypassStage(stage: IEngineStage): void {
        if (!stage.input || !stage.port) return;
        stage.port.close();
        stage.port = null;
        try {
            stage.input.disconnect(stage.node);
            stage.node.disconnect();
        } catch {
            // 已摘下
        }
        stage.input.connect(stage.output);
    }

    /** 换链约 100 ms 后让引擎释放退役的旧链（不能在音频回调里 free） */
    private scheduleReclaim(stage: IEngineStage): void {
        setTimeout(() => stage.port?.postMessage({ type: 'reclaim' }), RECLAIM_DELAY_MS);
    }

    /** 输入声道探针：声道数变了就重新决定是否整链旁路 */
    private async startProbe(): Promise<void> {
        if (!(await this.ensureWorklet()) || this.destroyed) return;
        try {
            const probe = new AudioWorkletNode(this.deps.context, FX_PROBE_NAME, {
                numberOfInputs: 1,
                numberOfOutputs: 0,
                channelCountMode: 'max',
            });
            probe.port.onmessage = (event: MessageEvent<FxProbeEvent>) => {
                if (event.data?.type !== 'channels') return;
                this.inputChannels = event.data.count;
                this.render();
            };
            this.deps.input.connect(probe);
            this.probe = probe;
        } catch (err) {
            console.warn('[EffectGraph] create channel probe failed:', err);
        }
    }

    private createConvolverStage(
        node: ConvolverFx,
        ir: AudioBuffer | null,
        comp: number,
    ): IConvolverStage {
        const ctx = this.deps.context;
        const dry = ctx.createGain();
        const wet = ctx.createGain();
        // ir 读不到 / 解不开：整段直通（干声 1、湿声 0）
        dry.gain.value = ir ? node.dry : 1;
        wet.gain.value = ir ? node.wet * comp : 0;
        const stage: IConvolverStage = {
            kind: 'convolver',
            node,
            dry,
            wet,
            hasIr: !!ir,
            comp,
            nodes: [],
        };
        // comp = 0（ir 频谱溢出）：不接 ConvolverNode（GainNode 的 0 × Inf 仍是 NaN），只出干声；改 wet 也不接
        if (ir && comp === 0) return stage;
        const convolver = ctx.createConvolver();
        // 归一化直接用规范的 ConvolverNode.normalize（Android 端按同一公式实现）
        convolver.normalize = node.normalize;
        if (ir) convolver.buffer = ir;
        convolver.connect(wet);
        stage.nodes.push(convolver);
        return stage;
    }

    // ─── 同步参数 ───

    private sync(instance: IInstance, segments: Segment[]): void {
        const now = this.deps.context.currentTime;
        segments.forEach((segment, i) => {
            const stage = instance.stages[i];
            if (segment.kind === 'engine' && stage.kind === 'engine') {
                const updates = diffNodes(stage.nodes, segment.nodes);
                stage.nodes = segment.nodes;
                if (!stage.port) return;
                if (updates === undefined) {
                    const seq = ++this.chainSeq;
                    stage.port.postMessage({
                        type: 'setChain',
                        seq,
                        chain: engineChainJson(segment.nodes),
                    });
                    this.scheduleReclaim(stage);
                } else {
                    for (const u of updates) stage.port.postMessage({ type: 'setParam', ...u });
                }
            } else if (segment.kind === 'convolver' && stage.kind === 'convolver') {
                stage.node = segment.node;
                if (stage.hasIr) {
                    stage.dry.gain.setTargetAtTime(segment.node.dry, now, SMOOTHING_SECONDS);
                    stage.wet.gain.setTargetAtTime(
                        segment.node.wet * stage.comp,
                        now,
                        SMOOTHING_SECONDS,
                    );
                }
            }
        });
    }

    // ─── 交叉淡化 ───

    private connectInstance(instance: IInstance, gain: number): void {
        this.deps.input.connect(instance.entry);
        instance.fade.connect(this.deps.output);
        instance.fade.gain.value = gain;
    }

    private swap(next: IInstance): void {
        if (this.destroyed) {
            this.dispose(next);
            return;
        }
        const prev = this.current;
        const ctx = this.deps.context;
        const t = ctx.currentTime;
        this.connectInstance(next, 0);
        next.fade.gain.setValueAtTime(0, t);
        next.fade.gain.linearRampToValueAtTime(1, t + CROSSFADE_SECONDS);
        this.current = next;
        this.dropUnusedIr(next);
        if (!prev) return;
        prev.fade.gain.cancelScheduledValues(t);
        prev.fade.gain.setValueAtTime(prev.fade.gain.value, t);
        prev.fade.gain.linearRampToValueAtTime(0, t + CROSSFADE_SECONDS);
        // 淡出完成后再摘，留一点余量
        setTimeout(() => this.dispose(prev), CROSSFADE_SECONDS * 1000 + 50);
    }

    private dispose(instance: IInstance): void {
        try {
            this.deps.input.disconnect(instance.entry);
        } catch {
            // 已断开
        }
        instance.fade.disconnect();
        instance.entry.disconnect();
        for (const stage of instance.stages) {
            if (stage.kind === 'engine') {
                stage.port?.postMessage({ type: 'dispose' });
                stage.port?.close();
                stage.port = null;
                stage.node.disconnect();
                stage.output.disconnect();
            } else {
                stage.dry.disconnect();
                stage.wet.disconnect();
                stage.nodes.forEach((n) => n.disconnect());
            }
        }
    }

    // ─── 资源 ───

    /** 解码后的 ir 只为当前图保留 */
    private dropUnusedIr(instance: IInstance): void {
        const used = new Set(
            instance.stages.flatMap((s) => (s.kind === 'convolver' ? [s.node.ir] : [])),
        );
        for (const uri of [...this.irBuffers.keys()]) {
            if (!used.has(uri)) this.irBuffers.delete(uri);
        }
    }

    private ensureWorklet(): Promise<boolean> {
        this.workletReady ??= this.deps.context.audioWorklet.addModule(this.deps.workletUrl).then(
            () => true,
            (err) => {
                console.error('[EffectGraph] load worklet failed:', err);
                return false;
            },
        );
        return this.workletReady;
    }

    private ensureWasm(): Promise<WebAssembly.Module | null> {
        this.wasmModule ??= this.deps.loadEngine().catch((): null => null);
        return this.wasmModule;
    }

    /**
     * 解码 ir（decodeAudioData 会重采样到图的采样率）；时长复核不过或解不开返回 null。
     * 重采样后每声道超过 192000 样本的截尾（高采样率的图上 4 秒 ir 会超）
     */
    private ensureIr(uri: string): Promise<AudioBuffer | null> {
        let pending = this.irBuffers.get(uri);
        if (!pending) {
            pending = this.deps
                .loadIr(uri)
                .then((bytes) => (bytes ? this.deps.context.decodeAudioData(bytes) : null))
                .then((buffer) =>
                    buffer &&
                    buffer.duration <= PACK_LIMITS.wavSeconds + IR_DURATION_TOLERANCE &&
                    [1, 2, 4].includes(buffer.numberOfChannels)
                        ? this.truncateIr(buffer)
                        : null,
                )
                .catch((): null => null)
                .then((buffer) => {
                    // 失败不缓存：下次换链重读
                    if (!buffer) this.irBuffers.delete(uri);
                    return buffer;
                });
            this.irBuffers.set(uri, pending);
        }
        return pending;
    }

    private truncateIr(buffer: AudioBuffer): AudioBuffer {
        if (buffer.length <= IR_MAX_FRAMES) return buffer;
        const out = this.deps.context.createBuffer(
            buffer.numberOfChannels,
            IR_MAX_FRAMES,
            buffer.sampleRate,
        );
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
            out.copyToChannel(buffer.getChannelData(ch).subarray(0, IR_MAX_FRAMES), ch);
        }
        return out;
    }
}
