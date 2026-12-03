/**
 * 代际计数：每次 bump 作废之前发出的所有代际。
 * 异步任务开始时记下当前代际，await 回来后若已不是最新就丢弃结果。
 */
export class Generation {
    private value = 0;

    get current(): number {
        return this.value;
    }

    bump(): number {
        return ++this.value;
    }

    isCurrent(generation: number): boolean {
        return generation === this.value;
    }
}
