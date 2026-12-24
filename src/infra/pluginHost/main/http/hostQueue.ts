/** 请求排队：总共 64 个、每主机 5 个，先来先走，排不上的不挡后面别的主机；与手机端（OkHttp 默认）相同 */

interface IWaiter {
    host: string;
    start: () => void;
}

const MAX_TOTAL = 64;
const MAX_PER_HOST = 5;

export class HostQueue {
    private total = 0;
    private readonly running = new Map<string, number>();
    private waiters: IWaiter[] = [];

    /** 轮到时返回「离开」函数；等待中被取消则抛错 */
    enter(host: string, signal: AbortSignal): Promise<() => void> {
        return new Promise((resolve, reject) => {
            const cancel = () => {
                this.waiters = this.waiters.filter((item) => item !== waiter);
                reject(new Error('canceled'));
            };
            const waiter: IWaiter = {
                host,
                start: () => {
                    signal.removeEventListener('abort', cancel);
                    resolve(() => this.leave(host));
                },
            };
            if (signal.aborted) return cancel();
            signal.addEventListener('abort', cancel, { once: true });
            this.waiters.push(waiter);
            this.promote();
        });
    }

    private leave(host: string): void {
        this.total--;
        const left = this.running.get(host) - 1;
        if (left) this.running.set(host, left);
        else this.running.delete(host);
        this.promote();
    }

    private promote(): void {
        this.waiters = this.waiters.filter((waiter) => {
            const active = this.running.get(waiter.host) ?? 0;
            if (this.total >= MAX_TOTAL || active >= MAX_PER_HOST) return true;
            this.total++;
            this.running.set(waiter.host, active + 1);
            waiter.start();
            return false;
        });
    }
}
