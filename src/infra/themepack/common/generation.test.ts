import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Generation } from './generation';

describe('Generation', () => {
    it('invalidates earlier generations on bump', () => {
        const gen = new Generation();
        const first = gen.bump();
        assert.equal(gen.isCurrent(first), true);
        const second = gen.bump();
        assert.equal(gen.isCurrent(first), false);
        assert.equal(gen.isCurrent(second), true);
        assert.equal(gen.current, second);
    });

    it('keeps only the latest of overlapping async loads', async () => {
        // 模拟 applyIframe：先销毁（bump），再 await 读文件，回来后过期就丢弃
        const gen = new Generation();
        const mounted: string[] = [];
        const load = async (name: string, delayMs: number) => {
            gen.bump();
            const mine = gen.current;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            if (!gen.isCurrent(mine)) return;
            mounted.push(name);
        };
        await Promise.all([load('slow-old', 20), load('fast-new', 1)]);
        assert.deepEqual(mounted, ['fast-new']);
    });
});
