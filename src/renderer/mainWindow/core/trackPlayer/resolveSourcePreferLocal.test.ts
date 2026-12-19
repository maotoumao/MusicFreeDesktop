import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_KEYS } from '@common/constant';
import { isHigherQuality, resolveSourcePreferLocal } from './resolveSourcePreferLocal';

type Source = IPlugin.IMediaSourceResult | null;

const LOCAL: IPlugin.IMediaSourceResult = { url: 'file:///song.mp3', quality: 'standard' };

/** 本地已下载 standard 音质文件 */
function localStandard(calls: Array<IMusic.IQualityKey | undefined> = []) {
    return async (targetQuality?: IMusic.IQualityKey): Promise<Source> => {
        calls.push(targetQuality);
        if (targetQuality && targetQuality !== 'standard') return null;
        return { ...LOCAL };
    };
}

/** setQuality 的规则：本地文件比正在播的音质更高才回退 */
const acceptAbove = (playing: IMusic.IQualityKey) => (local: IPlugin.IMediaSourceResult) =>
    isHigherQuality(local.quality, playing, QUALITY_KEYS);

const switchTo = (
    fetchFromPlugin: () => Promise<Source>,
    playing: IMusic.IQualityKey,
    calls?: Array<IMusic.IQualityKey | undefined>,
) =>
    resolveSourcePreferLocal({
        quality: 'super',
        requireQualityMatch: true,
        acceptLocalFallback: acceptAbove(playing),
        tryLocal: localStandard(calls),
        fetchFromPlugin,
    });

describe('resolveSourcePreferLocal', () => {
    it('keeps normal playback unchanged: local first, plugin errors pass through', async () => {
        const calls: Array<IMusic.IQualityKey | undefined> = [];
        let pluginCalls = 0;
        const result = await resolveSourcePreferLocal({
            quality: 'high',
            tryLocal: localStandard(calls),
            fetchFromPlugin: async () => {
                pluginCalls += 1;
                return null;
            },
        });
        assert.deepEqual(result, LOCAL);
        assert.deepEqual(calls, [undefined]);
        assert.equal(pluginCalls, 0);

        // skipLocal 时直接走插件，不尝试本地文件
        const remote = { url: 'https://remote/song.mp3', quality: 'high' as const };
        const skipped = await resolveSourcePreferLocal({
            quality: 'high',
            skipLocal: true,
            tryLocal: localStandard(calls),
            fetchFromPlugin: async () => remote,
        });
        assert.deepEqual(skipped, remote);
        assert.deepEqual(calls, [undefined]);

        await assert.rejects(
            resolveSourcePreferLocal({
                quality: 'high',
                tryLocal: async () => null,
                fetchFromPlugin: () => Promise.reject(new Error('plugin broken')),
            }),
            /plugin broken/,
        );
    });

    it('prefers the plugin when switching to a quality the local file does not have', async () => {
        // 插件按回退顺序给了别的音质，也用插件的
        const result = await switchTo(
            async () => ({ url: 'https://remote', quality: 'high' }),
            'low',
        );
        assert.deepEqual(result, { url: 'https://remote', quality: 'high' });
    });

    it('falls back to a better local file when the plugin fails', async () => {
        for (const fetchFromPlugin of [
            async (): Promise<Source> => null,
            async (): Promise<Source> => ({ url: '' }),
            (): Promise<Source> => Promise.reject(new Error('plugin broken')),
        ]) {
            const calls: Array<IMusic.IQualityKey | undefined> = [];
            // 正在播在线 low：本地 standard 更好，换过去并回显 standard
            assert.deepEqual(await switchTo(fetchFromPlugin, 'low', calls), LOCAL);
            assert.deepEqual(calls, ['super', undefined]);
        }
    });

    it('keeps the current playback when the local file is not better', async () => {
        // 正在播的就是本地 standard，或在线 high 更好：不回退，按原来的失败处理
        for (const playing of ['standard', 'high'] as const) {
            assert.equal(await switchTo(async () => null, playing), null);
            await assert.rejects(
                switchTo(() => Promise.reject(new Error('plugin broken')), playing),
                /plugin broken/,
            );
        }
    });

    it('rethrows the plugin rejection even when it has no value', async () => {
        await assert.rejects(
            resolveSourcePreferLocal({
                quality: 'super',
                requireQualityMatch: true,
                acceptLocalFallback: () => true,
                tryLocal: async () => null,
                fetchFromPlugin: () => Promise.reject(undefined),
            }),
            (e) => e === undefined,
        );
    });
});

describe('isHigherQuality', () => {
    it('compares by quality order', () => {
        assert.equal(isHigherQuality('standard', 'low', QUALITY_KEYS), true);
        assert.equal(isHigherQuality('standard', 'standard', QUALITY_KEYS), false);
        assert.equal(isHigherQuality('standard', 'high', QUALITY_KEYS), false);
        assert.equal(isHigherQuality(undefined, 'low', QUALITY_KEYS), false);
        // 插件自定义的音质名无法比较，不当作更高或更低
        const lossless = 'lossless' as IMusic.IQualityKey;
        assert.equal(isHigherQuality('standard', lossless, QUALITY_KEYS), false);
        assert.equal(isHigherQuality(lossless, 'low', QUALITY_KEYS), false);
        assert.equal(isHigherQuality('standard', undefined, QUALITY_KEYS), false);
    });
});
