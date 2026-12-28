/** 限制并发数的任务池：先进先出，任务里可以继续加任务。任务自己处理异常 */
class TaskPool {
    private readonly queue: Array<() => Promise<void>> = [];
    private head = 0;
    private running = 0;
    private waiters: Array<() => void> = [];

    constructor(private readonly concurrency: number) {}

    public add(task: () => Promise<void>) {
        this.queue.push(task);
        this.next();
    }

    /** 所有任务（包括执行中新加的）都完成 */
    public idle(): Promise<void> {
        if (this.isIdle) return Promise.resolve();
        return new Promise((resolve) => this.waiters.push(resolve));
    }

    private get isIdle() {
        return this.running === 0 && this.head >= this.queue.length;
    }

    private next() {
        while (this.running < this.concurrency && this.head < this.queue.length) {
            const task = this.queue[this.head++];
            // 用下标出队，攒多了再清理：几万个任务时逐个 shift() 会很慢
            if (this.head > 1024) {
                this.queue.splice(0, this.head);
                this.head = 0;
            }
            this.running++;
            void task().finally(() => {
                this.running--;
                this.next();
                if (this.isIdle) this.waiters.splice(0).forEach((resolve) => resolve());
            });
        }
    }
}

export default TaskPool;
