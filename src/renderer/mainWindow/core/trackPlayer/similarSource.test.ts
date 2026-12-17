/**
 * 「播放失败时尝试更换音源」的取音源流程与重试守门；插件用假的 deps 代替
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import {
    fetchWithSimilarFallback,
    SimilarRetryGuard,
    type ISimilarFetchOptions,
    type ISimilarSourceDeps,
} from './similarSource';
import { SourceCache } from './sourceCache';

const SONG = { platform: 'origin', id: 's1', title: '晴天', artist: '周杰伦' } as IMusic.IMusicItem;

const PARAMS = {
    hash: 'h-origin',
    musicItem: SONG,
    quality: 'standard' as IMusic.IQualityKey,
    qualityOrder: ['low', 'standard', 'high', 'super'] as IMusic.IQualityKey[],
    qualityFallbackOrder: 'lower' as const,
};

interface IFakePlugin {
    hash: string;
    platform: string;
    search?: (query: string) => Promise<unknown>;
    /** 这个插件给的音源；不传表示拿不到 */
    source?: IGetMediaSourceResult;
}

const hit = (platform: string, title = '晴天', artist = '周杰伦') => ({
    isEnd: true,
    data: [{ platform, id: `${platform}-1`, title, artist }],
});

const pluginSource = (url: string): IGetMediaSourceResult => ({
    url,
    quality: 'standard',
    origin: 'plugin',
});

/** 假插件环境：记录每次搜索与取音源 */
function makeDeps(
    plugins: IFakePlugin[],
    setup: { enabled?: boolean; own?: () => Promise<IGetMediaSourceResult | null> } = {},
) {
    const searched: string[] = [];
    const fetched: Array<{ hash: string; item: IMusic.IMusicItem; quality: string }> = [];
    const deps: ISimilarSourceDeps = {
        isEnabled: () => setup.enabled ?? true,
        // 原歌曲取音源与相似歌共用同一个假实现（按 hash 区分），用例改 getMediaSource 时一并生效
        getOwnSource: (params) => deps.getMediaSource(params),
        getPlugins: () => plugins,
        search: async (hash, query) => {
            searched.push(hash);
            const plugin = plugins.find((p) => p.hash === hash);
            return plugin?.search ? plugin.search(query) : hit(plugin!.platform);
        },
        getMediaSource: async (params) => {
            fetched.push({ hash: params.hash, item: params.musicItem, quality: params.quality });
            if (params.hash === PARAMS.hash) return setup.own ? setup.own() : null;
            return plugins.find((p) => p.hash === params.hash)?.source ?? null;
        },
    };
    return { deps, searched, fetched };
}

const PLAY: ISimilarFetchOptions = { allowSimilarFallback: true, isStale: () => false };

describe('fetchWithSimilarFallback', () => {
    it('本插件拿不到：到其他插件搜同名歌，用它的音源，标为不精确', async () => {
        const { deps, searched, fetched } = makeDeps([
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);

        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps);

        assert.equal(result?.url, 'https://b/1.mp3');
        assert.equal(result?.approximate, true);
        assert.deepEqual(searched, ['h-b']);
        // 取的是搜到的那首、请求的音质
        assert.equal(fetched[1].hash, 'h-b');
        assert.equal(fetched[1].item.id, 'b-1');
        assert.equal(fetched[1].quality, 'standard');
    });

    it('本插件拿得到：不搜别的插件', async () => {
        const own = pluginSource('https://origin/1.mp3');
        const { deps, searched } = makeDeps([{ hash: 'h-b', platform: 'b' }], {
            own: async () => own,
        });

        assert.equal(await fetchWithSimilarFallback(PARAMS, PLAY, deps), own);
        assert.deepEqual(searched, []);
    });

    it('开关关：与原来一致，不搜别的插件；本插件出错原样抛出', async () => {
        const { deps, searched } = makeDeps(
            [{ hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') }],
            { enabled: false },
        );
        assert.equal(await fetchWithSimilarFallback(PARAMS, PLAY, deps), null);

        const failing = makeDeps([{ hash: 'h-b', platform: 'b' }], {
            enabled: false,
            own: async () => {
                throw new Error('boom');
            },
        });
        await assert.rejects(fetchWithSimilarFallback(PARAMS, PLAY, failing.deps), /boom/);
        assert.deepEqual([...searched, ...failing.searched], []);
    });

    it('切换音质（不允许换源）：不搜别的插件', async () => {
        const { deps, searched } = makeDeps([
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);

        const result = await fetchWithSimilarFallback(
            PARAMS,
            { allowSimilarFallback: false, isStale: () => false },
            deps,
        );

        assert.equal(result, null);
        assert.deepEqual(searched, []);
    });

    it('地址播不了后的重试（similarOnly）：不再问本插件，直接换相似歌', async () => {
        const { deps, fetched } = makeDeps(
            [{ hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') }],
            { own: async () => pluginSource('https://origin/bad.mp3') },
        );

        const result = await fetchWithSimilarFallback(PARAMS, { ...PLAY, similarOnly: true }, deps);

        assert.equal(result?.url, 'https://b/1.mp3');
        assert.equal(result?.approximate, true);
        assert.deepEqual(
            fetched.map((f) => f.hash),
            ['h-b'],
        );
    });

    it('similarOnly 但开关关：不换源，返回空', async () => {
        const { deps, searched, fetched } = makeDeps(
            [{ hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') }],
            { enabled: false },
        );

        const result = await fetchWithSimilarFallback(PARAMS, { ...PLAY, similarOnly: true }, deps);

        assert.equal(result, null);
        assert.deepEqual([...searched, ...fetched.map((f) => f.hash)], []);
    });

    it('本插件出错：相似歌找到就用；找不到就原样抛出', async () => {
        const own = async () => {
            throw new Error('plugin error');
        };
        const found = makeDeps(
            [{ hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') }],
            { own },
        );
        assert.equal(
            (await fetchWithSimilarFallback(PARAMS, PLAY, found.deps))?.url,
            'https://b/1.mp3',
        );

        const none = makeDeps([{ hash: 'h-b', platform: 'b' }], { own });
        await assert.rejects(fetchWithSimilarFallback(PARAMS, PLAY, none.deps), /plugin error/);
    });

    it('跳过与原歌同平台的插件；按顺序第一个拿到音源的胜出', async () => {
        const { deps, searched } = makeDeps([
            { hash: 'h-same', platform: 'origin' },
            { hash: 'h-b', platform: 'b' },
            { hash: 'h-c', platform: 'c', source: pluginSource('https://c/1.mp3') },
            { hash: 'h-d', platform: 'd', source: pluginSource('https://d/1.mp3') },
        ]);

        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps);

        assert.equal(result?.url, 'https://c/1.mp3');
        assert.deepEqual(searched, ['h-b', 'h-c']);
    });

    it('插件搜索结果畸形或抛错：当作没找到，继续下一个插件，不抛出', async () => {
        const weird: Array<() => Promise<unknown>> = [
            async () => null,
            async () => 'not an object',
            async () => ({ data: 'not an array' }),
            async () => ({ data: [null, 42] }),
            async () => ({ data: [{ title: { bad: true }, artist: 1 }] }),
            async () => {
                throw new Error('search failed');
            },
        ];
        const plugins: IFakePlugin[] = weird.map((search, i) => ({
            hash: `h-${i}`,
            platform: `p${i}`,
            search,
            source: pluginSource(`https://p${i}/1.mp3`),
        }));
        plugins.push({ hash: 'h-ok', platform: 'ok', source: pluginSource('https://ok/1.mp3') });
        const { deps, searched } = makeDeps(plugins);

        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps);

        assert.equal(result?.url, 'https://ok/1.mp3');
        assert.equal(searched.length, weird.length + 1);
    });

    it('只看每个插件的前 2 条候选', async () => {
        const { deps } = makeDeps([
            {
                hash: 'h-b',
                platform: 'b',
                search: async () => ({
                    data: [
                        { platform: 'b', id: '1', title: '完全不同的歌一', artist: 'x' },
                        { platform: 'b', id: '2', title: '完全不同的歌二', artist: 'x' },
                        { platform: 'b', id: '3', title: '晴天', artist: '周杰伦' },
                    ],
                }),
                source: pluginSource('https://b/1.mp3'),
            },
        ]);

        assert.equal(await fetchWithSimilarFallback(PARAMS, PLAY, deps), null);
    });

    it('搜到的歌只有自带直链（插件取不到）：不采用', async () => {
        const { deps } = makeDeps([
            {
                hash: 'h-b',
                platform: 'b',
                source: { url: 'https://b/embedded.mp3', quality: 'standard', origin: 'embedded' },
            },
        ]);

        assert.equal(await fetchWithSimilarFallback(PARAMS, PLAY, deps), null);
    });

    it('单个插件搜索卡住：超时后试下一个', async () => {
        const { deps, searched } = makeDeps([
            { hash: 'h-hang', platform: 'hang', search: () => new Promise(() => {}) },
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);

        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps, {
            search: 20,
            budget: 1000,
        });

        assert.equal(result?.url, 'https://b/1.mp3');
        assert.deepEqual(searched, ['h-hang', 'h-b']);
    });

    it('整次时限用完：不再试后面的插件', async () => {
        const { deps, searched } = makeDeps([
            { hash: 'h-hang', platform: 'hang', search: () => new Promise(() => {}) },
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);

        const started = Date.now();
        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps, {
            search: 1000,
            budget: 30,
        });

        assert.equal(result, null);
        assert.deepEqual(searched, ['h-hang']);
        assert.ok(Date.now() - started < 500);
    });

    it('取音源卡住：按剩余时限放弃，不拖住播放', async () => {
        const { deps } = makeDeps([{ hash: 'h-b', platform: 'b' }]);
        deps.getMediaSource = (params) =>
            params.hash === PARAMS.hash ? Promise.resolve(null) : new Promise(() => {});

        const result = await fetchWithSimilarFallback(PARAMS, PLAY, deps, {
            search: 1000,
            budget: 30,
        });

        assert.equal(result, null);
    });

    it('已切到别的歌：不再继续找，旧歌的结果不返回', async () => {
        let stale = false;
        const { deps, searched } = makeDeps([
            {
                hash: 'h-b',
                platform: 'b',
                search: async (query) => {
                    stale = true; // 搜索期间用户切了歌
                    return hit('b', query);
                },
                source: pluginSource('https://b/1.mp3'),
            },
            { hash: 'h-c', platform: 'c', source: pluginSource('https://c/1.mp3') },
        ]);

        const result = await fetchWithSimilarFallback(
            PARAMS,
            { allowSimilarFallback: true, isStale: () => stale },
            deps,
        );

        assert.equal(result, null);
        assert.deepEqual(searched, ['h-b']);
    });

    it('换来的音源不写进原歌曲的音源缓存', async () => {
        const cache = new SourceCache();
        const { deps, searched } = makeDeps([
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);
        const own = deps.getMediaSource;
        deps.getOwnSource = (p) => cache.resolve(own, p);

        assert.equal((await fetchWithSimilarFallback(PARAMS, PLAY, deps))?.url, 'https://b/1.mp3');
        assert.equal((await fetchWithSimilarFallback(PARAMS, PLAY, deps))?.url, 'https://b/1.mp3');
        assert.equal(searched.length, 2);
    });

    it('换源不进在途去重：进行中的换源不会被开关已关、切换音质的请求复用', async () => {
        const cache = new SourceCache();
        let enabled = true;
        let release!: () => void;
        const { deps } = makeDeps([
            {
                hash: 'h-b',
                platform: 'b',
                search: (query) => new Promise((r) => (release = () => r(hit('b', query)))),
                source: pluginSource('https://b/1.mp3'),
            },
        ]);
        deps.isEnabled = () => enabled;
        const own = deps.getMediaSource;
        deps.getOwnSource = (p) => cache.resolve(own, p);

        const first = fetchWithSimilarFallback(PARAMS, PLAY, deps);
        await new Promise((r) => setImmediate(r)); // 第一个请求已在搜相似歌
        enabled = false;
        const afterOff = await fetchWithSimilarFallback(PARAMS, PLAY, deps);
        enabled = true; // 开关开着时切换音质也不复用
        const qualitySwitch = await fetchWithSimilarFallback(
            PARAMS,
            { allowSimilarFallback: false, isStale: () => false },
            deps,
        );
        release();

        assert.equal(afterOff, null);
        assert.equal(qualitySwitch, null);
        assert.equal((await first)?.url, 'https://b/1.mp3');
    });

    it('本地歌曲：本插件拿不到也不联网换源', async () => {
        const { deps, searched } = makeDeps([
            { hash: 'h-b', platform: 'b', source: pluginSource('https://b/1.mp3') },
        ]);
        const local = { ...PARAMS, musicItem: { ...SONG, platform: LOCAL_PLUGIN_NAME } };

        assert.equal(await fetchWithSimilarFallback(local, PLAY, deps), null);
        assert.deepEqual(searched, []);
    });
});

/** 可手动结束的重试，用来模拟「换源进行中」 */
function pendingRetry() {
    let done!: () => void;
    const promise = new Promise<void>((r) => (done = r));
    return { retry: () => promise, done: async () => (done(), await promise) };
}

const settled = () => Promise.resolve();

describe('SimilarRetryGuard', () => {
    it('开关开、在线歌曲：每次加载只换一次', async () => {
        const guard = new SimilarRetryGuard(() => true);

        assert.equal(guard.handle(SONG, 3, settled), true);
        await new Promise((r) => setImmediate(r)); // 换源结束
        assert.equal(guard.handle(SONG, 3, settled), false); // 换来的也播不了 → 照常停 / 跳
        assert.equal(guard.handle(SONG, 4, settled), true); // 重新加载（切歌、再播）后又可以换
    });

    it('换源进行中：同一次加载的重复报错忽略，不打断换源', async () => {
        const guard = new SimilarRetryGuard(() => true);
        const { retry, done } = pendingRetry();
        let retries = 0;

        assert.equal(
            guard.handle(SONG, 1, () => (retries++, retry())),
            true,
        );
        assert.equal(guard.handle(SONG, 1, settled), true); // HLS 致命错误 + audio onerror
        assert.equal(retries, 1);
        await done();
        assert.equal(guard.handle(SONG, 1, settled), false);
    });

    it('开关关：不换', () => {
        assert.equal(new SimilarRetryGuard(() => false).handle(SONG, 1, settled), false);
    });

    it('本地歌曲、没有当前歌：不换', () => {
        const guard = new SimilarRetryGuard(() => true);
        const local = { platform: LOCAL_PLUGIN_NAME, id: 'l', title: '本地曲' };

        assert.equal(guard.handle(local, 1, settled), false);
        assert.equal(guard.handle(null, 1, settled), false);
    });

    it('启动时恢复的歌（loadSeq 0）：出错也换（是否开播由调用方按播放意图决定）', () => {
        assert.equal(new SimilarRetryGuard(() => true).handle(SONG, 0, settled), true);
    });
});
