/** 歌词条子进程的启停与重启 */
import path from 'path';
import { utilityProcess } from 'electron';
import type {
    ITaskbarLyricOptions,
    TaskbarLyricEvent,
} from '@main/native_modules/TaskbarLyric/TaskbarLyric.node';
import logger from '@infra/logger/main';

type NativeModule = typeof import('@main/native_modules/TaskbarLyric/TaskbarLyric.node');
type SetterName = Exclude<keyof NativeModule, 'isSupported' | 'start' | 'stop'>;

/** 发给子进程的消息：函数名 + 参数 */
export type TaskbarLyricCall =
    | ['start', ITaskbarLyricOptions]
    | { [K in SetterName]: [K, ...Parameters<NativeModule[K]>] }[SetterName];

const MAX_RESTART_COUNT = 3;
const BACKOFF_BASE_MS = 1000;
/** 活过这么久才算恢复正常。启动成功就清零的话，反复卡死会没完没了地重启 */
const STABLE_MS = 60_000;

class LyricProcess {
    private child: Electron.UtilityProcess | null = null;
    private restartCount = 0;
    private restartTimer: ReturnType<typeof setTimeout> | null = null;

    /** onSpawn：每次（重新）启动后调用，要把全部状态重新发一遍 */
    constructor(
        private readonly onSpawn: () => void,
        private readonly onEvent: (event: TaskbarLyricEvent) => void,
    ) {}

    public start(): void {
        this.restartCount = 0;
        this.fork();
    }

    public stop(): void {
        if (this.restartTimer) clearTimeout(this.restartTimer);
        const child = this.child;
        this.child = null;
        child?.kill();
    }

    /** 子进程正在运行，可以收消息 */
    public get ready(): boolean {
        return this.child?.pid !== undefined;
    }

    public call(...message: TaskbarLyricCall): void {
        this.child?.postMessage(message);
    }

    private fork(): void {
        const child = utilityProcess.fork(path.resolve(__dirname, 'taskbarLyricWorker.js'), [], {
            serviceName: 'TaskbarLyric',
        });
        this.child = child;
        let spawnedAt = Date.now();

        child.once('spawn', () => {
            // 还没启动好就被关掉了，那时 kill 不起作用
            if (this.child !== child) {
                child.kill();
                return;
            }
            spawnedAt = Date.now();
            this.onSpawn();
        });
        child.on('message', this.onEvent);
        // 没人监听的话会在主进程里抛出来；重启由 exit 负责
        child.on('error', (type, location) => {
            logger.error('TaskbarLyric process error', type, location);
        });
        child.once('exit', (code) => {
            if (this.child !== child) return;
            this.child = null;
            if (Date.now() - spawnedAt > STABLE_MS) this.restartCount = 0;
            const retry = this.restartCount < MAX_RESTART_COUNT;
            logger.error(`TaskbarLyric process exited (${code})`, retry ? 'restarting' : 'gave up');
            if (!retry) return;
            const delay = BACKOFF_BASE_MS * 2 ** this.restartCount++;
            this.restartTimer = setTimeout(() => this.fork(), delay);
        });
    }
}

export default LyricProcess;
