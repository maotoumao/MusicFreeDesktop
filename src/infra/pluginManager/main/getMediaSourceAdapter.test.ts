/**
 * getMediaSource 适配器：插件结果规整（含 cacheControl 折算）、内嵌音源的选择顺序与回退、approximate 标记、
 * 响度元数据透传。插件调用经真实的 normalizer，与 PluginManager.callPluginMethod 的处理一致
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_KEYS } from '@common/constant';
import { getMediaSourceAdapter } from './getMediaSourceAdapter';
import { methodNormalizers } from './normalizer';

const normalizer = methodNormalizers.getMediaSource!;

/** 模拟插件：按音质返回原始结果；未实现时走 defaultResult */
function fakePlugin(
    byQuality: Partial<Record<IMusic.IQualityKey, unknown>> | null,
    cacheControl?: IPlugin.IPluginDefine['cacheControl'],
) {
    const calls: IMusic.IQualityKey[] = [];
    const instance = { platform: 'P', cacheControl } as IPlugin.IPluginInstance;
    const call = async ({ args }: any) => {
        const quality = args[1] as IMusic.IQualityKey;
        calls.push(quality);
        if (byQuality === null) return normalizer.defaultResult!(args);
        return normalizer.afterCall!(byQuality[quality] ?? null, 'P', args, instance);
    };
    return { call, calls };
}

function resolve(
    musicItem: Partial<IMusic.IMusicItem>,
    plugin: ReturnType<typeof fakePlugin>,
    quality: IMusic.IQualityKey = 'standard',
    qualityFallbackOrder: 'higher' | 'lower' = 'higher',
) {
    return getMediaSourceAdapter(
        {
            hash: 'h',
            musicItem: { id: '1', platform: 'P', title: 't', artist: 'a', ...musicItem },
            quality,
            qualityOrder: QUALITY_KEYS,
            qualityFallbackOrder,
        },
        plugin.call,
    );
}

describe('getMediaSourceAdapter plugin result', () => {
    it('returns the requested quality as exact, with all fields and loudness kept', async () => {
        const plugin = fakePlugin({
            standard: {
                url: 'p',
                size: 10,
                maxAge: 30,
                loudness: -9.4,
                peak: -0.3,
                userAgent: 'UA',
            },
        });
        assert.deepEqual(await resolve({}, plugin), {
            url: 'p',
            quality: 'standard',
            origin: 'plugin',
            size: 10,
            maxAge: 30,
            loudness: -9.4,
            peak: -0.3,
            userAgent: 'UA',
        });
    });

    it('marks a quality fallback as approximate', async () => {
        const plugin = fakePlugin({ high: { url: 'p-high' } });
        const result = await resolve({}, plugin);
        assert.equal(result?.quality, 'high');
        assert.equal(result?.approximate, true);
        assert.deepEqual(plugin.calls, ['standard', 'high']);
    });

    it('marks a plugin-declared different quality as approximate', async () => {
        const plugin = fakePlugin({ standard: { url: 'p', quality: 'low' } });
        const result = await resolve({}, plugin);
        assert.equal(result?.quality, 'low');
        assert.equal(result?.approximate, true);
    });

    it('folds the legacy plugin cacheControl into maxAge only when maxAge is absent', async () => {
        assert.equal(
            (await resolve({}, fakePlugin({ standard: { url: 'p' } }, 'cache')))?.maxAge,
            -1,
        );
        assert.equal(
            (await resolve({}, fakePlugin({ standard: { url: 'p' } }, 'no-store')))?.maxAge,
            0,
        );
        const noCache = await resolve({}, fakePlugin({ standard: { url: 'p' } }, 'no-cache'));
        assert.equal(noCache && 'maxAge' in noCache, false);
        assert.equal(
            (await resolve({}, fakePlugin({ standard: { url: 'p', maxAge: 5 } }, 'cache')))?.maxAge,
            5,
        );
    });

    it('drops invalid loudness / peak from the plugin result', async () => {
        const plugin = fakePlugin({ standard: { url: 'p', loudness: 1, peak: 6 } });
        const result = await resolve({}, plugin);
        assert.equal(result && 'loudness' in result, false);
        assert.equal(result?.peak, 6);
    });

    it('prefers every plugin quality over the item’s own qualities[q].url', async () => {
        const plugin = fakePlugin({ high: { url: 'p-high' } });
        const result = await resolve({ qualities: { standard: { url: 'q-standard' } } }, plugin);
        assert.equal(result?.url, 'p-high');
    });
});

describe('getMediaSourceAdapter embedded source', () => {
    const none = () => fakePlugin({});

    it('uses source[q] after the plugin gives nothing, keeping headers / maxAge / loudness', async () => {
        const result = await resolve(
            {
                source: {
                    standard: {
                        url: 'e',
                        headers: { Referer: 'r' },
                        maxAge: 0,
                        loudness: -9.6,
                        peak: -0.8,
                    },
                },
            },
            none(),
        );
        assert.deepEqual(result, {
            url: 'e',
            headers: { Referer: 'r' },
            maxAge: 0,
            loudness: -9.6,
            peak: -0.8,
            quality: 'standard',
            origin: 'embedded',
        });
    });

    it('validates loudness / peak of source[q]', async () => {
        const result = await resolve(
            { source: { standard: { url: 'e', loudness: -71, peak: -0.8 } } },
            none(),
        );
        assert.equal(result && 'loudness' in result, false);
        assert.equal(result?.peak, -0.8);
    });

    it('checks source[q] before qualities[q].url within the same quality', async () => {
        const result = await resolve(
            {
                source: { standard: { url: 'e-standard' } },
                qualities: { standard: { url: 'q-standard' } },
            },
            none(),
        );
        assert.equal(result?.url, 'e-standard');
    });

    it('falls back to qualities[q].url when source[q] has no usable url', async () => {
        const result = await resolve(
            {
                source: { standard: { url: '  ' } },
                qualities: { standard: { url: 'q-standard' } },
            },
            none(),
        );
        assert.deepEqual(result, { url: 'q-standard', quality: 'standard', origin: 'embedded' });
    });

    it('walks qualities in the fallback order (higher first, then lower)', async () => {
        const item = {
            source: { low: { url: 'e-low' }, super: { url: 'e-super' } },
        };
        const higher = await resolve(item, none(), 'standard', 'higher');
        assert.equal(higher?.url, 'e-super');
        assert.equal(higher?.approximate, true);
        const lower = await resolve(item, none(), 'standard', 'lower');
        assert.equal(lower?.url, 'e-low');
        assert.equal(lower?.approximate, true);
    });

    it('a quality-by-quality qualities[q].url of a nearer quality beats a farther source[q]', async () => {
        const result = await resolve(
            {
                source: { super: { url: 'e-super' } },
                qualities: { high: { url: 'q-high' } },
            },
            none(),
        );
        assert.equal(result?.url, 'q-high');
        assert.equal(result?.quality, 'high');
    });

    it('takes the embedded quality field when given', async () => {
        const result = await resolve(
            { source: { standard: { url: 'e', quality: 'high' } } },
            none(),
        );
        assert.equal(result?.quality, 'high');
        assert.equal(result?.approximate, true);
    });

    it('uses the direct url last, as standard quality', async () => {
        const exact = await resolve({ url: 'd' }, none(), 'standard');
        assert.deepEqual(exact, { url: 'd', quality: 'standard', origin: 'embedded' });
        const other = await resolve({ url: 'd' }, none(), 'super');
        assert.equal(other?.quality, 'standard');
        assert.equal(other?.approximate, true);
    });

    it('also applies when the plugin does not implement getMediaSource', async () => {
        const result = await resolve({ source: { standard: { url: 'e' } } }, fakePlugin(null));
        assert.equal(result?.url, 'e');
        assert.equal(result?.approximate, undefined);
    });

    it('returns null when nothing is playable', async () => {
        assert.equal(await resolve({ source: { standard: { url: '' } } }, none()), null);
    });
});
