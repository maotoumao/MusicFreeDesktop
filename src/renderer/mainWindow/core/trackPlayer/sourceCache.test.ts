/**
 * 播放 URL 缓存：maxAge 各档语义、approximate 不缓存、失效、在途去重、响度元数据透传
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { SourceCache, computeMaxAgeMs } from './sourceCache';

const SONG = { platform: 'P', id: '1' };

function setup() {
    let now = 1_000_000;
    const cache = new SourceCache(() => now);
    let fetches = 0;
    const fetchOnce =
        (source: Partial<IGetMediaSourceResult> | null) =>
        async (): Promise<IGetMediaSourceResult | null> => {
            fetches++;
            return source ? ({ quality: 'standard', ...source } as IGetMediaSourceResult) : null;
        };
    const resolve = (
        source: Partial<IGetMediaSourceResult> | null,
        quality: IMusic.IQualityKey = 'standard',
    ) => cache.resolve(fetchOnce(source), { musicItem: SONG, quality });
    return {
        cache,
        resolve,
        advance: (ms: number) => {
            now += ms;
        },
        fetches: () => fetches,
    };
}

describe('computeMaxAgeMs', () => {
    it('maps maxAge seconds to cache duration', () => {
        assert.equal(computeMaxAgeMs(undefined), 600_000);
        assert.equal(computeMaxAgeMs(NaN), 600_000);
        assert.equal(computeMaxAgeMs('60'), 600_000);
        assert.equal(computeMaxAgeMs(0), 0);
        assert.equal(computeMaxAgeMs(-1), Infinity);
        assert.equal(computeMaxAgeMs(-0.5), Infinity);
        assert.equal(computeMaxAgeMs(Infinity), Infinity);
        assert.equal(computeMaxAgeMs(30), 30_000);
    });
});

describe('SourceCache', () => {
    it('caches for 10 minutes by default', async () => {
        const t = setup();
        await t.resolve({ url: 'a' });
        t.advance(599_999);
        await t.resolve({ url: 'b' });
        assert.equal(t.fetches(), 1);
        t.advance(1);
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'b');
        assert.equal(t.fetches(), 2);
    });

    it('honours a positive maxAge in seconds', async () => {
        const t = setup();
        await t.resolve({ url: 'a', maxAge: 5 });
        t.advance(4_999);
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'a');
        t.advance(1);
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'b');
    });

    it('never caches maxAge 0', async () => {
        const t = setup();
        await t.resolve({ url: 'a', maxAge: 0 });
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'b');
        assert.equal(t.fetches(), 2);
    });

    it('caches forever for maxAge < 0 or Infinity', async () => {
        for (const maxAge of [-1, Infinity]) {
            const t = setup();
            await t.resolve({ url: 'a', maxAge });
            t.advance(365 * 24 * 3600 * 1000);
            assert.equal((await t.resolve({ url: 'b' }))?.url, 'a');
            assert.equal(t.fetches(), 1);
        }
    });

    it('does not cache approximate results', async () => {
        const t = setup();
        await t.resolve({ url: 'a', quality: 'high', approximate: true });
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'b');
        assert.equal(t.fetches(), 2);
    });

    it('does not cache empty or failed results', async () => {
        const t = setup();
        assert.equal(await t.resolve(null), null);
        await assert.rejects(
            t.cache.resolve(
                async () => {
                    throw new Error('boom');
                },
                { musicItem: SONG, quality: 'standard' },
            ),
            /boom/,
        );
        assert.equal((await t.resolve({ url: 'b' }))?.url, 'b');
    });

    it('keys by requested quality', async () => {
        const t = setup();
        await t.resolve({ url: 'std' }, 'standard');
        assert.equal((await t.resolve({ url: 'hi', quality: 'high' }, 'high'))?.url, 'hi');
        assert.equal((await t.resolve({ url: 'x' }, 'standard'))?.url, 'std');
    });

    it('invalidate drops every quality of the song', async () => {
        const t = setup();
        await t.resolve({ url: 'std' }, 'standard');
        await t.resolve({ url: 'hi', quality: 'high' }, 'high');
        t.cache.invalidate({ platform: 'P', id: '1' });
        assert.equal((await t.resolve({ url: 'std2' }, 'standard'))?.url, 'std2');
        assert.equal((await t.resolve({ url: 'hi2', quality: 'high' }, 'high'))?.url, 'hi2');
    });

    it('shares one in-flight resolve per key', async () => {
        const t = setup();
        const [a, b] = await Promise.all([t.resolve({ url: 'a' }), t.resolve({ url: 'b' })]);
        assert.equal(a?.url, 'a');
        assert.equal(b?.url, 'a');
        assert.equal(t.fetches(), 1);
    });

    it('carries loudness / peak and other fields through cache hits', async () => {
        const t = setup();
        const fresh = await t.resolve({ url: 'a', loudness: -9.4, peak: -0.3, size: 1 });
        const hit = await t.resolve({ url: 'b' });
        assert.deepEqual(hit, fresh);
        assert.equal(hit?.loudness, -9.4);
        assert.equal(hit?.peak, -0.3);
        assert.notEqual(hit, fresh);
    });
});

describe('SourceCache in-flight handling', () => {
    function deferred() {
        let resolve!: (v: IGetMediaSourceResult | null) => void;
        const promise = new Promise<IGetMediaSourceResult | null>((r) => (resolve = r));
        return { promise, resolve };
    }
    const params = { musicItem: { platform: 'P', id: '1' }, quality: 'standard' as const };
    const source = (url: string) => ({ url, quality: 'standard' }) as IGetMediaSourceResult;

    it('invalidate drops the in-flight request so the next resolve fetches again', async () => {
        const cache = new SourceCache();
        const first = deferred();
        const p1 = cache.resolve(() => first.promise, params);
        cache.invalidate(params.musicItem);
        const p2 = cache.resolve(async () => source('new'), params);
        assert.equal((await p2)?.url, 'new');
        first.resolve(source('old'));
        assert.equal((await p1)?.url, 'old');
        // 迟到的旧结果不覆盖新缓存
        assert.equal((await cache.resolve(async () => source('x'), params))?.url, 'new');
    });

    it('a late result does not remove the newer in-flight request', async () => {
        const cache = new SourceCache();
        const first = deferred();
        const second = deferred();
        let fetches = 0;
        const p1 = cache.resolve(() => first.promise, params);
        cache.clear();
        const p2 = cache.resolve(() => {
            fetches++;
            return second.promise;
        }, params);
        first.resolve(null);
        await p1;
        // 第三个请求仍复用第二个在途请求
        const p3 = cache.resolve(async () => source('third'), params);
        second.resolve(source('second'));
        assert.equal((await p2)?.url, 'second');
        assert.equal((await p3)?.url, 'second');
        assert.equal(fetches, 1);
    });

    it('clear drops every cached entry', async () => {
        const cache = new SourceCache();
        await cache.resolve(async () => source('a'), params);
        cache.clear();
        assert.equal((await cache.resolve(async () => source('b'), params))?.url, 'b');
    });
});
