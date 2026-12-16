/**
 * getMediaSource 适配器的防护：超时后改用条目兜底、没有插件时跳过插件、quality 校验、
 * 下载只收 progressive 直链、旧插件只给 headers 时同档 qualities[q].url 带上 headers、结果可安全跨 IPC
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_KEYS } from '@common/constant';
import { getMediaSourceAdapter } from './getMediaSourceAdapter';
import { methodNormalizers } from './normalizer';

const normalizer = methodNormalizers.getMediaSource!;
const instance = { platform: 'P' } as IPlugin.IPluginInstance;

type Raw = Partial<Record<IMusic.IQualityKey, unknown | (() => Promise<unknown>)>>;

/** 模拟插件：按音质返回原始结果（函数表示自己控制何时返回） */
function fakePlugin(byQuality: Raw) {
    const calls: IMusic.IQualityKey[] = [];
    const call = async ({ args }: any) => {
        const quality = args[1] as IMusic.IQualityKey;
        calls.push(quality);
        const raw = byQuality[quality];
        const value = typeof raw === 'function' ? await (raw as () => Promise<unknown>)() : raw;
        return normalizer.afterCall!(value ?? null, 'P', args, instance);
    };
    return { call, calls };
}

const never = () => new Promise<unknown>(() => {});

function resolve(
    musicItem: Partial<IMusic.IMusicItem>,
    plugin: ReturnType<typeof fakePlugin>,
    opts: { hash?: string; downloadable?: boolean; quality?: IMusic.IQualityKey } = {},
    timeouts = { call: 30, budget: 60 },
) {
    return getMediaSourceAdapter(
        {
            hash: opts.hash ?? 'h',
            downloadable: opts.downloadable,
            musicItem: { id: '1', platform: 'P', title: 't', artist: 'a', ...musicItem },
            quality: opts.quality ?? 'standard',
            qualityOrder: QUALITY_KEYS,
            qualityFallbackOrder: 'higher',
        },
        plugin.call,
        timeouts,
    );
}

describe('getMediaSourceAdapter timeouts', () => {
    it('stops trying the plugin after a call times out and uses the embedded source', async () => {
        const plugin = fakePlugin({ standard: never, high: { url: 'p-high' } });
        const result = await resolve({ source: { standard: { url: 'e' } } }, plugin);
        assert.equal(result?.url, 'e');
        assert.deepEqual(plugin.calls, ['standard']);
    });

    it('returns null instead of hanging when nothing else is available', async () => {
        assert.equal(await resolve({}, fakePlugin({ standard: never })), null);
    });

    it('gives up on the plugin once the overall budget is used up', async () => {
        const slow = () => new Promise<unknown>((r) => setTimeout(() => r(null), 25));
        const plugin = fakePlugin({ standard: slow, high: slow, super: slow, low: slow });
        const result = await resolve({ url: 'd' }, plugin, {}, { call: 30, budget: 60 });
        assert.equal(result?.url, 'd');
        assert.ok(plugin.calls.length < 4);
    });
});

describe('getMediaSourceAdapter guards', () => {
    it('skips the plugin entirely when there is no plugin hash', async () => {
        const plugin = fakePlugin({ standard: { url: 'p' } });
        const result = await resolve({ url: 'd' }, plugin, { hash: '' });
        assert.equal(result?.url, 'd');
        assert.deepEqual(plugin.calls, []);
    });

    it('uses the tried quality when the plugin or embedded quality is not one of the four', async () => {
        const fromPlugin = await resolve(
            {},
            fakePlugin({ standard: { url: 'p', quality: { x: 1 } } }),
        );
        assert.equal(fromPlugin?.quality, 'standard');
        assert.equal(fromPlugin?.approximate, undefined);
        const embedded = await resolve(
            { source: { high: { url: 'e', quality: ['bad'] as any } } },
            fakePlugin({}),
        );
        assert.equal(embedded?.quality, 'high');
    });

    it('returns a plain object that survives structuredClone', async () => {
        const raw: Record<string, unknown> = { url: 'p', fn: () => 1, loudness: -9 };
        raw.self = raw;
        const result = await resolve({}, fakePlugin({ standard: raw }));
        assert.deepEqual(structuredClone(result), {
            url: 'p',
            quality: 'standard',
            loudness: -9,
            origin: 'plugin',
        });
    });
});

describe('getMediaSourceAdapter origin', () => {
    it('marks plugin results and item fallbacks differently', async () => {
        const item = { source: { standard: { url: 'e' } } };
        assert.equal(
            (await resolve(item, fakePlugin({ standard: { url: 'p' } })))?.origin,
            'plugin',
        );
        assert.equal((await resolve(item, fakePlugin({ standard: never })))?.origin, 'embedded');
        assert.equal(
            (await resolve({ url: 'd' }, fakePlugin({}), { hash: '' }))?.origin,
            'embedded',
        );
    });
});

describe('getMediaSourceAdapter downloads', () => {
    it('skips HLS / DASH / non-http candidates and keeps looking', async () => {
        const plugin = fakePlugin({
            standard: { url: 'https://a/list.m3u8?x=1' },
            high: { url: 'https://a/manifest.MPD' },
            super: { url: 'file:///a.mp3' },
            low: { url: 'https://a/low.mp3' },
        });
        const result = await resolve({}, plugin, { downloadable: true });
        assert.equal(result?.url, 'https://a/low.mp3');
        assert.equal(result?.approximate, true);
    });

    it('keeps static direct links of old items as a download fallback', async () => {
        const result = await resolve(
            {
                source: { standard: { url: 'https://a/s.m3u8' } },
                qualities: { high: { url: 'https://a/h.flac' } },
            },
            fakePlugin({}),
            { downloadable: true },
        );
        assert.equal(result?.url, 'https://a/h.flac');
    });

    it('still accepts HLS for playback', async () => {
        const result = await resolve({}, fakePlugin({ standard: { url: 'https://a/l.m3u8' } }));
        assert.equal(result?.url, 'https://a/l.m3u8');
    });
});

describe('getMediaSourceAdapter legacy headers', () => {
    it('attaches plugin headers when the same quality qualities[q].url is used', async () => {
        const plugin = fakePlugin({ standard: { headers: { Referer: 'r', 'User-Agent': 'UA' } } });
        const result = await resolve({ qualities: { standard: { url: 'q' } } }, plugin);
        assert.deepEqual(result, {
            url: 'q',
            quality: 'standard',
            headers: { Referer: 'r', 'User-Agent': 'UA' },
            userAgent: 'UA',
            // 拿不到插件给的 maxAge / cacheControl：不缓存
            maxAge: 0,
            origin: 'embedded',
        });
    });

    it('does not carry headers to another quality', async () => {
        const plugin = fakePlugin({ standard: { headers: { Referer: 'r' } } });
        const result = await resolve({ qualities: { high: { url: 'q-high' } } }, plugin);
        assert.deepEqual(result, {
            url: 'q-high',
            quality: 'high',
            approximate: true,
            origin: 'embedded',
        });
    });

    it('does not attach headers to source[q] or the direct url', async () => {
        const plugin = fakePlugin({ standard: { headers: { Referer: 'r' } } });
        const embedded = await resolve({ source: { standard: { url: 'e' } } }, plugin);
        assert.equal(embedded?.headers, undefined);
        const direct = await resolve({ url: 'd' }, plugin);
        assert.equal(direct?.headers, undefined);
    });
});
