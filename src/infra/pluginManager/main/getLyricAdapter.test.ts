import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import axios from 'axios';
import type { IMediaMetaProvider } from '@appTypes/infra/mediaMeta';
import type { IMusicItemProvider } from '@appTypes/infra/playlist';
import { getLyricAdapter, PLUGIN_LYRIC_TIMEOUT_MS } from './getLyricAdapter';
import { normalizeLyricSource } from './normalizeLyricLines';

const song = { platform: 'P', id: '1', title: 't', artist: 'a' };
const linked = { platform: 'Q', id: '9', title: 'l', artist: 'b' };

/** mediaMeta 桩：associated 是当前歌曲的关联歌词，writes 记录写入的 patch（按落库的 JSON 形状） */
function fakeMeta(associated: any = null) {
    const state = { associated, writes: [] as any[] };
    const provider: any = {
        getAssociatedLyric: () => state.associated,
        getDownloadData: (): any => null,
        setMeta: (_platform: string, _id: string, patch: any) => {
            state.writes.push(JSON.parse(JSON.stringify(patch)));
        },
    };
    return { state, provider };
}

const noRawItem: any = { getRawMusicItem: (): any => null };

/** 插件 getLyric 返回 result（过一遍 normalizer，与真实调用链一致） */
const plugin = (result: any) => async () => (result ? normalizeLyricSource(result) : result);
const neverCalled = async () => {
    throw new Error('plugin should not be called');
};

/** 去掉值为 undefined 的键，按过 IPC / 落库后的形状比较 */
const strip = (value: any) => (value == null ? value : JSON.parse(JSON.stringify(value)));

async function run(call: any, meta = fakeMeta(), musicItem: any = song) {
    return strip(await getLyricAdapter({ musicItem }, call, meta.provider, noRawItem));
}

describe('getLyricAdapter: line-level plugins', () => {
    it('returns rawLrc / translation and promotes a lone translation', async () => {
        assert.equal(await run(plugin(null)), null);
        assert.equal(await run(plugin({})), null);
        assert.equal(await run(plugin({ rawLrc: '', translation: '' })), null);
        assert.deepStrictEqual(await run(plugin({ rawLrc: 'r' })), { rawLrc: 'r' });
        assert.deepStrictEqual(await run(plugin({ rawLrc: 'r', translation: 't' })), {
            rawLrc: 'r',
            translation: 't',
        });
        assert.deepStrictEqual(await run(plugin({ translation: 't' })), { rawLrc: 't' });
        assert.deepStrictEqual(await run(plugin({ rawLrc: '', translation: 't' })), {
            rawLrc: 't',
        });
    });

    it('returns musicItem.rawLrc without calling the plugin', async () => {
        const out = await run(neverCalled, fakeMeta(), { ...song, rawLrc: 'self', lrc: 'u' });
        assert.deepStrictEqual(out, { rawLrc: 'self', lrc: 'u' });
    });

    it('serves associated lyrics from the cache, or fetches and caches them', async () => {
        const cached = { musicItem: linked, rawLrc: 'c', translation: 'ct' };
        assert.deepStrictEqual(await run(neverCalled, fakeMeta(cached)), {
            rawLrc: 'c',
            translation: 'ct',
        });

        const meta = fakeMeta({ musicItem: linked });
        assert.deepStrictEqual(await run(plugin({ rawLrc: 'r', translation: 't' }), meta), {
            rawLrc: 'r',
            translation: 't',
        });
        assert.deepStrictEqual(meta.state.writes, [
            { associatedLyric: { musicItem: linked, rawLrc: 'r', translation: 't' } },
        ]);
    });

    it('keeps the old associated-lyric result for an empty rawLrc with a translation', async () => {
        // 关联路径历来用 rawLrc ?? translation：缺失才提升翻译，空串不提升
        const meta = fakeMeta({ musicItem: linked });
        assert.deepStrictEqual(await run(plugin({ rawLrc: '', translation: 't' }), meta), {
            rawLrc: '',
        });
        assert.deepStrictEqual(meta.state.writes, [
            { associatedLyric: { musicItem: linked, rawLrc: '' } },
        ]);

        const promoted = fakeMeta({ musicItem: linked });
        assert.deepStrictEqual(await run(plugin({ translation: 't' }), promoted), { rawLrc: 't' });
    });
});

describe('getLyricAdapter: structured lyrics', () => {
    it('passes lines and romanization through without promoting the translation', async () => {
        const out = await run(
            plugin({
                translation: '[00:01.00]甲',
                romanization: 'ro',
                lines: [{ start: 1000.2, original: 'A' }, { bad: 1 }],
            }),
        );
        assert.deepStrictEqual(out, {
            translation: '[00:01.00]甲',
            romanization: 'ro',
            lines: [{ start: 1000, original: 'A' }],
        });
    });

    it('falls back to the line-level result when no line survives validation', async () => {
        const out = await run(plugin({ rawLrc: 'r', lines: [{ start: -1, original: 'x' }] }));
        assert.deepStrictEqual(out, { rawLrc: 'r' });
    });

    it('caches the new fields for associated lyrics and reads them back', async () => {
        const meta = fakeMeta({ musicItem: linked });
        const source = {
            rawLrc: 'r',
            romanization: 'ro',
            lines: [{ start: 1000, original: [{ start: 1000, text: 'A' }] }],
        };
        const first = await run(plugin(source), meta);
        assert.deepStrictEqual(first, source);
        assert.deepStrictEqual(meta.state.writes, [
            { associatedLyric: { musicItem: linked, ...source } },
        ]);

        meta.state.associated = meta.state.writes[0].associatedLyric;
        assert.deepStrictEqual(await run(neverCalled, meta), first);

        // 只有 lines、没有 rawLrc 的缓存也命中
        meta.state.associated = { musicItem: linked, lines: [{ start: 0, original: 'only' }] };
        assert.deepStrictEqual(await run(neverCalled, meta), {
            lines: [{ start: 0, original: 'only' }],
        });
    });
});

describe('getLyricAdapter: cached associated lyrics', () => {
    it('validates cached lines again and ignores them when invalid', async () => {
        const corrupted = [
            [{ start: -1, original: 'x' }],
            [{ start: 0 }],
            'not an array',
            { length: 1, 0: { start: 0, original: 'x' } },
        ];
        for (const lines of corrupted) {
            // 还有 rawLrc：退回行级歌词，不带坏掉的 lines
            const withRaw = fakeMeta({ musicItem: linked, rawLrc: 'c', translation: 'ct', lines });
            assert.deepStrictEqual(await run(neverCalled, withRaw), {
                rawLrc: 'c',
                translation: 'ct',
            });
            // 只有坏掉的 lines：当作没有缓存，重新向插件取
            const onlyLines = fakeMeta({ musicItem: linked, lines });
            assert.deepStrictEqual(await run(plugin({ rawLrc: 'fresh' }), onlyLines), {
                rawLrc: 'fresh',
            });
        }
    });

    it('normalizes cached lines on the way out', async () => {
        const meta = fakeMeta({
            musicItem: linked,
            lines: [
                { start: 2000.4, original: 'b', junk: 1 },
                { start: 1000, original: [{ start: 1000, text: 'a' }], isBackground: true },
            ],
        });
        assert.deepStrictEqual(await run(neverCalled, meta), {
            lines: [
                { start: 1000, original: [{ start: 1000, text: 'a' }], isBackground: true },
                { start: 2000, original: 'b' },
            ],
        });
    });
});

describe('getLyricAdapter: hostile plugin results', () => {
    const throwing = (key: string, base: Record<string, unknown> = {}) =>
        Object.defineProperty({ ...base }, key, {
            enumerable: true,
            get() {
                throw new Error(`getter ${key}`);
            },
        });

    it('falls back to the line-level lyric when lines cannot be read', async () => {
        const out = await run(plugin(throwing('lines', { rawLrc: 'r', translation: 't' })));
        assert.deepStrictEqual(out, { rawLrc: 'r', translation: 't' });
    });

    it('reports no lyric instead of throwing when the line-level fields cannot be read', async () => {
        assert.equal(await run(plugin(throwing('rawLrc'))), null);
        // 关联歌词取词失败后继续走自己的歌词
        const meta = fakeMeta({ musicItem: linked });
        assert.equal(await run(plugin(throwing('rawLrc')), meta), null);
        assert.deepStrictEqual(meta.state.writes, []);
    });

    it('returns data that can be cloned across IPC for a cyclic structured result', async () => {
        const result: any = { lines: [{ start: 0, original: 'a' }], rawLrc: () => {} };
        result.self = result;
        result.lines[0].parent = result;
        const out = await getLyricAdapter(
            { musicItem: song },
            plugin(result),
            fakeMeta().provider,
            noRawItem,
        );
        assert.deepStrictEqual(strip(structuredClone(out)), {
            lines: [{ start: 0, original: 'a' }],
        });
    });
});

describe('getLyricAdapter: lrc url fallback', () => {
    it('keeps the romanization returned along with the url', async () => {
        const get = mock.method(axios, 'get', async () => ({ data: '[00:01.00]remote' }));
        try {
            const out = await run(
                plugin({ lrc: 'http://example.invalid/a.lrc', romanization: 'ro' }),
            );
            assert.deepStrictEqual(out, {
                rawLrc: '[00:01.00]remote',
                lrc: 'http://example.invalid/a.lrc',
                romanization: 'ro',
            });
            assert.equal(get.mock.callCount(), 1);
        } finally {
            get.mock.restore();
        }
    });
});

// ─── 宿主超时（上游 #477） ───

const tSong = { platform: 'p', id: '1', title: 't', artist: 'a' } as IMusic.IMusicItem;
const tTarget = { platform: 'q', id: '2', title: 't2', artist: 'a' } as IMusic.IMusicItem;

function makeMediaMeta(associatedLyric?: unknown): IMediaMetaProvider {
    return {
        getAssociatedLyric: () => associatedLyric,
        getDownloadData: (): null => null,
        setMeta: (): undefined => undefined,
    } as unknown as IMediaMetaProvider;
}

const tMusicItemProvider = { getRawMusicItem: (): null => null } as unknown as IMusicItemProvider;

/** 永不结算的插件调用 */
const hanging = () => new Promise<never>(() => undefined);

describe('getLyricAdapter 插件超时', () => {
    it('插件 getLyric 永不结算时，超时后返回 null 而不是一直挂起', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const pending = getLyricAdapter(
            { musicItem: tSong },
            hanging,
            makeMediaMeta(),
            tMusicItemProvider,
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
            getRawMusicItem: () => ({ ...tSong, lrc: 'http://lrc.example/1.lrc' }),
        } as unknown as IMusicItemProvider;
        const pending = getLyricAdapter({ musicItem: tSong }, hanging, makeMediaMeta(), provider);
        t.mock.timers.tick(PLUGIN_LYRIC_TIMEOUT_MS);
        const result = await pending;
        assert.equal(get.mock.calls[0]?.arguments[0], 'http://lrc.example/1.lrc');
        assert.equal(result?.rawLrc, '[00:01.00]from-url');
    });

    it('关联目标与本曲插件都超时时依次往下走，最终返回 null', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const calls: string[] = [];
        const pending = getLyricAdapter(
            { musicItem: { ...tSong, rawLrc: undefined } },
            async (params) => {
                calls.push(params.platform ?? '');
                return hanging();
            },
            makeMediaMeta({ musicItem: tTarget }),
            tMusicItemProvider,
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
            { musicItem: tSong },
            async () => ({ rawLrc: '[00:01.00]hi' }),
            makeMediaMeta(),
            tMusicItemProvider,
        );
        // 忽略值为 undefined 的可选字段，只比较歌词内容
        assert.deepEqual(strip(result), { rawLrc: '[00:01.00]hi' });
    });
});
