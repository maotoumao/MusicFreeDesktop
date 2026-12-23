/**
 * 看着每个运行时还转不转：每秒问一次，连着几次没回就是卡死；加载期间改数加载用了几秒。
 * 都按次数算，不按墙钟差：主进程自己卡住或系统睡眠时没有发问，不会误判。
 */

import { powerMonitor } from 'electron';
import type { RuntimeFault } from './host/runtimeBridge';

const INTERVAL_MS = 1000;
/** 连续这么多次没回算卡死 */
const MAX_MISSED = 5;
/** 一次加载最多几秒 */
const MAX_LOAD_BEATS = 10;

interface IBeat {
    ready: boolean;
    loading: boolean;
    /** 没回的次数；加载中是已经过了几秒 */
    count: number;
}

interface IHeartbeatOptions {
    /** 宿主页还没加载完：问了也没人回，不计数 */
    isWaiting: () => boolean;
    ping: (rt: number) => void;
    onStuck: (rt: number, kind: RuntimeFault) => void;
}

export class Heartbeat {
    private readonly beats = new Map<number, IBeat>();
    private timer: ReturnType<typeof setInterval> | null = null;

    constructor(private readonly options: IHeartbeatOptions) {}

    setup(): void {
        powerMonitor.on('resume', () => {
            for (const beat of this.beats.values()) beat.count = 0;
        });
    }

    watch(rt: number): void {
        this.beats.set(rt, { ready: false, loading: false, count: 0 });
        this.timer ??= setInterval(() => this.tick(), INTERVAL_MS);
    }

    unwatch(rt: number): void {
        this.beats.delete(rt);
        if (this.beats.size) return;
        clearInterval(this.timer);
        this.timer = null;
    }

    isReady(rt: number): boolean {
        return !!this.beats.get(rt)?.ready;
    }

    onReady(rt: number): void {
        Object.assign(this.beats.get(rt) ?? {}, { ready: true, count: 0 });
    }

    onLoading(rt: number, loading: boolean): void {
        Object.assign(this.beats.get(rt) ?? {}, { loading, count: 0 });
    }

    onPong(rt: number): void {
        const beat = this.beats.get(rt);
        // 加载前发出的那次可能这时才回，不能清掉加载的计数
        if (beat && !beat.loading) beat.count = 0;
    }

    private tick(): void {
        if (this.options.isWaiting()) return;
        const beats = [...this.beats];
        const isStuck = ({ count, loading }: IBeat) =>
            count >= (loading ? MAX_LOAD_BEATS : MAX_MISSED);
        // 几个运行时同时没回，多半是整个宿主进程被系统冻住了，不算插件的错
        const isFrozen = beats.length > 1 && beats.every(([, beat]) => isStuck(beat));
        for (const [rt, beat] of beats) {
            if (isStuck(beat)) {
                const { ready, loading } = beat;
                const kind = !ready ? 'start' : loading ? 'load' : isFrozen ? 'stalled' : 'cpu';
                this.options.onStuck(rt, kind);
                continue;
            }
            beat.count++;
            if (!beat.loading) this.options.ping(rt);
        }
    }
}
