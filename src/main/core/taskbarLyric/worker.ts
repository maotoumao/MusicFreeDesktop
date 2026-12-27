/**
 * TaskbarLyric — 子进程
 *
 * 原生模块单独跑在这里：它崩溃或卡死时只结束这个进程，不影响播放。
 */
import * as native from '@main/native_modules/TaskbarLyric/TaskbarLyric.node';
import type { TaskbarLyricCall } from './lyricProcess';

process.parentPort.on('message', ({ data }: { data: TaskbarLyricCall }) => {
    switch (data[0]) {
        case 'start': {
            const started = native.start(data[1], (event) => process.parentPort.postMessage(event));
            if (!started) process.exit(1);
            break;
        }
        case 'setCover':
            // Buffer 经过进程间传递后变成 Uint8Array
            native.setCover(data[1], Buffer.from(data[2]));
            break;
        default: {
            const [name, ...args] = data;
            (native[name] as (...params: unknown[]) => void)(...args);
        }
    }
});
