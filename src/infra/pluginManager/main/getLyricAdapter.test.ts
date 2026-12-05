import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IMediaMetaProvider } from '@appTypes/infra/mediaMeta';
import type { IMusicItemProvider } from '@appTypes/infra/playlist';
import axios from 'axios';
import { getLyricAdapter, PLUGIN_LYRIC_TIMEOUT_MS } from './getLyricAdapter';

const song = { platform: 'p', id: '1', title: 't', artist: 'a' } as IMusic.IMusicItem;
const target = { platform: 'q', id: '2', title: 't2', artist: 'a' } as IMusic.IMusicItem;

function makeMediaMeta(associatedLyric?: unknown): IMediaMetaProvider {
    return {
        getAssociatedLyric: () => associatedLyric,
        getDownloadData: (): null => null,
        setMeta: (): undefined => undefined,
    } as unknown as IMediaMetaProvider;
}

const musicItemProvider = { getRawMusicItem: (): null => null } as unknown as IMusicItemProvider;

/** 永不结算的插件调用 */
const hanging = () => new Promise<never>(() => undefined);

describe('getLyricAdapter 插件超时', () => {
    it('插件 getLyric 永不结算时，超时后返回 null 而不是一直挂起', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const pending = getLyricAdapter(
            { musicItem: song },
            hanging,
            makeMediaMeta(),
            musicItemProvider,
        );
        let settled = false;
        void pending.then(() => (settled = true));
        t.mock.timers.tick(9_999); // 固定数值，独立校验 10 秒约定
        await new Promise((r) => setImmediate(r)); // 清空微任务（mock 只接管 setTimeout）
        assert.equal(settled, false, '未到 10 秒不应提前放弃');
        t.mock.timers.tick(1);
        assert.equal(await pending, null);
    });

    it('播放队列的精简条目不带 lrc 时，超时后用库里完整数据的歌词链接兜底', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const get = t.mock.method(axios, 'get', async () => ({ data: '[00:01.00]from-url' }));
        const provider = {
            getRawMusicItem: () => ({ ...song, lrc: 'http://lrc.example/1.lrc' }),
        } as unknown as IMusicItemProvider;
        const pending = getLyricAdapter({ musicItem: song }, hanging, makeMediaMeta(), provider);
        t.mock.timers.tick(PLUGIN_LYRIC_TIMEOUT_MS);
        const result = await pending;
        assert.equal(get.mock.calls[0]?.arguments[0], 'http://lrc.example/1.lrc');
        assert.equal(result?.rawLrc, '[00:01.00]from-url');
    });

    it('关联目标与本曲插件都超时时依次往下走，最终返回 null', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const calls: string[] = [];
        const pending = getLyricAdapter(
            { musicItem: { ...song, rawLrc: undefined } },
            async (params) => {
                calls.push(params.platform ?? '');
                return hanging();
            },
            makeMediaMeta({ musicItem: target }),
            musicItemProvider,
        );
        // 关联目标先超时，再轮到本曲插件，也超时
        await Promise.resolve();
        t.mock.timers.tick(PLUGIN_LYRIC_TIMEOUT_MS);
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
        t.mock.timers.tick(PLUGIN_LYRIC_TIMEOUT_MS);
        assert.equal(await pending, null);
        assert.deepEqual(calls, ['q', 'p']);
    });

    it('插件按时返回时照常取词', async () => {
        const result = await getLyricAdapter(
            { musicItem: song },
            async () => ({ rawLrc: '[00:01.00]hi' }),
            makeMediaMeta(),
            musicItemProvider,
        );
        assert.deepEqual(result, { rawLrc: '[00:01.00]hi', translation: undefined });
    });
});
