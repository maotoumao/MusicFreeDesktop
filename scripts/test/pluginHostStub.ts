/**
 * 单测用的插件宿主：真的前导跑在 Node 的 vm 里，代替隐藏窗口里的 Worker；不联网，不管超时。
 * 消息异步送达，与真宿主一样。
 */
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import type {
    RuntimeBridge,
    RuntimeListener,
} from '../../src/infra/pluginHost/main/host/runtimeBridge';
import { decode } from '../../src/infra/pluginHost/main/wire';

const ASSET_DIR = path.join(__dirname, '../../res/pluginRuntime');
const readAsset = (name: string) => fs.readFileSync(path.join(ASSET_DIR, name), 'utf-8');

interface IOutput {
    pid: number;
    igen: number;
    json: string;
    binary?: ArrayBuffer;
}

export class PluginHostStub implements RuntimeBridge {
    /** 执行过的插件代码，含探测 */
    readonly loads: string[] = [];
    readonly clearedCookies: string[] = [];
    private listener: RuntimeListener | null = null;
    private readonly workers = new Map<number, (json: string) => void>();

    setListener(listener: RuntimeListener): void {
        this.listener = listener;
    }

    open(rt: number): void {
        const context: Record<string, any> = vm.createContext({
            TextDecoder,
            TextEncoder,
            atob,
            btoa,
            queueMicrotask,
            crypto: globalThis.crypto,
            performance: { now: () => performance.now() },
            setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms).unref(),
            clearTimeout,
            importScripts: (name: string) => vm.runInContext(readAsset(name), context),
            postMessage: ({ pid, igen, json, binary }: IOutput) =>
                setImmediate(() => {
                    const message = this.workers.has(rt) && decode(json, binary);
                    if (message) this.listener?.onMessage(rt, { pid, igen }, message);
                }),
        });
        // 前导会裁掉全局的 onmessage，先截住它挂上来的监听
        let onmessage: (event: { data: { json: string } }) => void;
        Object.defineProperty(context, 'onmessage', {
            set: (listener) => (onmessage = listener),
            configurable: true,
        });
        vm.runInContext('globalThis.self = globalThis', context);
        vm.runInContext(readAsset('pluginRuntime.js'), context);
        this.workers.set(rt, (json) => onmessage({ data: { json } }));
    }

    post(rt: number, message: Parameters<RuntimeBridge['post']>[1]): void {
        if (message.t === 'load') this.loads.push(message.code);
        const json = JSON.stringify(message);
        setImmediate(() => this.workers.get(rt)?.(json));
    }

    close(rt: number): void {
        this.workers.delete(rt);
    }

    grantNetwork(): void {}

    revokeNetwork(): void {}

    clearCookies(pluginId: string): void {
        this.clearedCookies.push(pluginId);
    }
}
