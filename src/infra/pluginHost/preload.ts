/**
 * pluginHost — 宿主窗口的 preload（只给隐藏的插件宿主窗口用）
 *
 * 建 / 关 Worker，在主进程和 Worker 之间原样转发消息，不看内容。
 * Worker 直接在这里建：宿主页不放任何脚本，也不向页面暴露接口，消息少一层转发和拷贝。
 */
import { ipcRenderer } from 'electron';
import { HOST_ORIGIN, IPC, PRELUDE_ENTRY } from './common/constant';
import type { HostCommand, IWorkerOutput } from './common/constant';

const workers = new Map<number, Worker>();

function open(rt: number): void {
    const worker = new Worker(`${HOST_ORIGIN}/${PRELUDE_ENTRY}`);
    // rt 按 Worker 对象认，不是 Worker 自报的
    worker.onmessage = ({ data }: MessageEvent<IWorkerOutput>) =>
        ipcRenderer.send(IPC.MESSAGE, rt, data);
    worker.onerror = (event) => {
        event.preventDefault();
        ipcRenderer.send(IPC.WORKER_ERROR, rt, event.message ?? '');
    };
    workers.set(rt, worker);
}

ipcRenderer.on(IPC.COMMAND, (_event, command: HostCommand) => {
    const { op, rt } = command;
    if (op === 'open') return open(rt);
    const worker = workers.get(rt);
    if (op === 'close') {
        worker?.terminate();
        workers.delete(rt);
    } else {
        const { input } = command;
        worker?.postMessage(input, input.body ? [input.body] : []);
    }
});
