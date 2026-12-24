/** 主进程 ↔ 宿主窗口 preload 的 IPC 通道 */
export const IPC = {
    /** 主进程 → preload：建 / 关 Worker、给 Worker 发消息 */
    COMMAND: '@infra/plugin-host/command',
    /** preload → 主进程：某个 Worker 发来的消息 */
    MESSAGE: '@infra/plugin-host/message',
    /** preload → 主进程：某个 Worker 的 error 事件 */
    WORKER_ERROR: '@infra/plugin-host/worker-error',
} as const;

/** 宿主页与前导脚本的来源；只在宿主窗口自己的 session 里注册 */
export const HOST_SCHEME = 'mfhost';
export const HOST_ORIGIN = `${HOST_SCHEME}://plugin-host`;
/** 前导入口的文件名，在 res/pluginRuntime/ 下 */
export const PRELUDE_ENTRY = 'pluginRuntime.js';

/** 主进程发给 Worker 的内容 */
export interface IWorkerInput {
    json: string;
    /** 响应体；charset 有值（可以是空串）时由 Worker 解码成文本 */
    body?: ArrayBuffer;
    charset?: string;
}

/** Worker 发回的内容；pid / igen 由前导附上，插件改不了消息里的 */
export interface IWorkerOutput {
    pid: number;
    igen: number;
    json: string;
    binary?: ArrayBuffer;
}

export type HostCommand =
    | { op: 'open'; rt: number }
    | { op: 'post'; rt: number; input: IWorkerInput }
    | { op: 'close'; rt: number };
