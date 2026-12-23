/**
 * 在途响应的内存额度：基础额度人人先拿一份，读满后再拿一份大的。
 * 大额度一次给足，持有者之后不再申请，所以不会出现「各占一部分、互相等」的死锁。
 * 手机端同一套规则（MusicFree 仓库 pluginrt/ResponseBudget.kt）。
 */

type Quota = 'small' | 'large';

interface IWaiter {
    lease: Lease;
    quota: Quota;
    resolve: (granted: boolean) => void;
}

/** 一份基础额度能装的字节 */
export const SMALL_BYTES = 1024 * 1024;
/** 单个响应的上限，也是一份大额度 */
export const LARGE_BYTES = 32 * 1024 * 1024;

export class ResponseBudget {
    private readonly free: Record<Quota, number>;
    private waiters: IWaiter[] = [];

    constructor(small = 64, large = 6) {
        this.free = { small, large };
    }

    lease(): Lease {
        return new Lease(this);
    }

    request(lease: Lease, quota: Quota): Promise<boolean> {
        return new Promise((resolve) => {
            this.waiters.push({ lease, quota, resolve });
            this.grant();
        });
    }

    release(lease: Lease, held: Quota[]): void {
        for (const quota of held) this.free[quota]++;
        const mine = this.waiters.filter((waiter) => waiter.lease === lease);
        this.waiters = this.waiters.filter((waiter) => waiter.lease !== lease);
        mine.forEach((waiter) => waiter.resolve(false));
        this.grant();
    }

    private grant(): void {
        this.waiters = this.waiters.filter(({ lease, quota, resolve }) => {
            if (this.free[quota] === 0) return true;
            this.free[quota]--;
            lease.held.push(quota);
            resolve(true);
            return false;
        });
    }
}

/** 一个请求占用的额度；close 可重复调用，之后（包括正在等的）acquire 都得到 false */
export class Lease {
    readonly held: Quota[] = [];
    private closed = false;

    constructor(private readonly budget: ResponseBudget) {}

    acquire(quota: Quota): Promise<boolean> {
        return this.closed ? Promise.resolve(false) : this.budget.request(this, quota);
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        this.budget.release(this, this.held.splice(0));
    }
}
