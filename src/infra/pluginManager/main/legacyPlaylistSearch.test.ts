import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { searchUndeclaredPlaylist } from './legacyPlaylistSearch';
import { toPluginSearchType } from './normalizer';

const playlists = { isEnd: true, data: [{ id: 'p1', title: '歌单', playCount: 1 }] };
const songs = { isEnd: true, data: [{ id: 's1', title: '歌', album: 'a', duration: 1 }] };
const empty = { isEnd: true, data: [] as unknown[] };

/** 造一个插件：各类型返回给定结果（Error 表示抛错），并记下收到的类型 */
function pluginOf(results: Record<string, unknown>) {
    const calls: string[] = [];
    const instance = {};
    const run = (timeoutMs?: number) =>
        searchUndeclaredPlaylist(
            instance,
            async (type) => {
                calls.push(type);
                const result = results[type];
                if (result instanceof Error) throw result;
                return result;
            },
            timeoutMs,
        );
    return { calls, run };
}

describe('searchUndeclaredPlaylist', () => {
    it('认 playlist 的插件只调一次', async () => {
        const { calls, run } = pluginOf({ playlist: playlists, sheet: empty });
        assert.equal(await run(), playlists);
        assert.equal(await run(), playlists);
        assert.deepEqual(calls, ['playlist', 'playlist']);
    });

    for (const [name, first] of [
        ['空页', empty],
        ['单曲', songs],
        ['抛错', new Error('unknown type')],
    ] as const) {
        it(`playlist 得到${name}时改试 sheet，之后直接发 sheet`, async () => {
            const { calls, run } = pluginOf({ playlist: first, sheet: playlists });
            assert.equal(await run(), playlists);
            assert.equal(await run(), playlists);
            assert.deepEqual(calls, ['playlist', 'sheet', 'sheet']);
        });
    }

    it('两个都只给单曲：返回空页，不把歌当歌单', async () => {
        assert.deepEqual(await pluginOf({ playlist: songs, sheet: songs }).run(), empty);
    });

    it('两次都抛错：报第一次的错', async () => {
        const { run } = pluginOf({ playlist: new Error('first'), sheet: new Error('second') });
        await assert.rejects(run(), /first/);
    });

    it('sheet 那次一直不返回：到时限交还第一次的结果', async () => {
        const { run } = pluginOf({ playlist: empty, sheet: new Promise(() => undefined) });
        assert.equal(await run(5), empty);
    });
});

describe('toPluginSearchType', () => {
    it('声明了 sheet 的收到 sheet，其余收到 playlist', () => {
        assert.equal(toPluginSearchType('playlist', ['music', 'sheet']), 'sheet');
        assert.equal(toPluginSearchType('playlist', ['playlist']), 'playlist');
        assert.equal(toPluginSearchType('playlist', ['music']), 'playlist');
        assert.equal(toPluginSearchType('music', ['sheet']), 'music');
    });
});
