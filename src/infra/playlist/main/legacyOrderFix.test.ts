import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    LEGACY_CREATE_WINDOW_MS,
    findLegacyBatch,
    reverseLegacyBatch,
    selectLegacyFixes,
    type ILegacyFixCandidate,
    type ILegacyOrderRow,
} from './legacyOrderFix';

const MIGRATED_AT = 1000;
const legacy = (...ids: string[]) => ids.map((id) => ({ platform: 'p', id }));

/** 按给定顺序生成行：[id, addedAt]，sort_order 从 0 递增 */
const rows = (...items: Array<[string, number]>): ILegacyOrderRow[] =>
    items.map(([id, addedAt], i) => ({ platform: 'p', musicId: id, sortOrder: i, addedAt }));

/** 把修正应用到行上，返回修正后的顺序 */
function apply(current: ILegacyOrderRow[], legacyKeys = legacy('a', 'b', 'c')): string[] | null {
    const batch = findLegacyBatch(legacyKeys, current);
    if (!batch) return null;
    const updates = reverseLegacyBatch(batch);
    const next = current.map((r) => ({ ...r }));
    for (const u of updates) {
        next.find((r) => r.platform === u.platform && r.musicId === u.musicId)!.sortOrder =
            u.sortOrder;
    }
    return next.sort((x, y) => x.sortOrder - y.sortOrder).map((r) => r.musicId);
}

describe('findLegacyBatch + reverseLegacyBatch', () => {
    it('reverses the migrated batch in place and leaves other songs alone', () => {
        // 迁移后新加的 n2、n1 在最前，迁移来的 a b c（同一 added_at）在后面
        assert.deepEqual(
            apply(
                rows(
                    ['n2', 5000],
                    ['n1', 4000],
                    ['a', MIGRATED_AT],
                    ['b', MIGRATED_AT],
                    ['c', MIGRATED_AT],
                ),
            ),
            ['n2', 'n1', 'c', 'b', 'a'],
        );
    });

    it('still applies after the user removed some migrated songs', () => {
        assert.deepEqual(
            apply(rows(['a', MIGRATED_AT], ['c', MIGRATED_AT]), legacy('a', 'b', 'c')),
            ['c', 'a'],
        );
    });

    it('only moves rows from the migration batch', () => {
        // 收藏里迁移前就有的 b（added_at 不同）保持原位
        assert.deepEqual(apply(rows(['b', 10], ['a', MIGRATED_AT], ['c', MIGRATED_AT])), [
            'b',
            'c',
            'a',
        ]);
    });

    it('leaves playlists that were not migrated', () => {
        // 跳过迁移后手动一首首加回来的歌：added_at 各不相同
        assert.equal(apply(rows(['a', 1], ['b', 2], ['c', 3])), null);
        // 两批数量相同，判断不了哪批是迁移的
        assert.equal(
            apply(rows(['a', 1], ['b', 1], ['c', 2], ['d', 2]), legacy('a', 'b', 'c', 'd')),
            null,
        );
    });

    it('leaves playlists the user has reordered, and is idempotent', () => {
        assert.equal(apply(rows(['a', MIGRATED_AT], ['c', MIGRATED_AT], ['b', MIGRATED_AT])), null);
        // 已修正过（新 → 旧）再跑一次不会反转回去
        assert.equal(apply(rows(['c', MIGRATED_AT], ['b', MIGRATED_AT], ['a', MIGRATED_AT])), null);
    });

    it('needs at least two migrated songs', () => {
        assert.equal(apply(rows(['x', 1], ['a', MIGRATED_AT])), null);
    });

    it('uses the first occurrence of duplicated legacy entries', () => {
        assert.deepEqual(
            apply(rows(['a', MIGRATED_AT], ['b', MIGRATED_AT]), legacy('a', 'b', 'a')),
            ['b', 'a'],
        );
    });

    it('does not confuse ids that contain separators', () => {
        const current: ILegacyOrderRow[] = [
            { platform: 'p', musicId: 'r@x', sortOrder: 0, addedAt: MIGRATED_AT },
            { platform: 'p@r', musicId: 'x', sortOrder: 1, addedAt: MIGRATED_AT },
        ];
        const batch = findLegacyBatch(
            [
                { platform: 'p', id: 'r@x' },
                { platform: 'p@r', id: 'x' },
            ],
            current,
        );
        assert.deepEqual(reverseLegacyBatch(batch!), [
            { platform: 'p', musicId: 'r@x', sortOrder: 1 },
            { platform: 'p@r', musicId: 'x', sortOrder: 0 },
        ]);
    });
    it('leaves playlists where the user dragged a song into the migrated block', () => {
        assert.equal(
            apply(rows(['a', MIGRATED_AT], ['x', 5000], ['b', MIGRATED_AT], ['c', MIGRATED_AT])),
            null,
        );
    });

    it('needs the batch to cover most of the legacy playlist', () => {
        const big = legacy('a', 'b', 'c', 'd', 'e');
        // 手动挑了两首旧歌（同一批）加进来：只占 5 首里的 2 首，不是迁移
        assert.equal(apply(rows(['a', 7000], ['b', 7000]), big), null);
        // 迁移导入后删掉两首：仍占 5 首里的 3 首
        assert.deepEqual(
            apply(rows(['a', MIGRATED_AT], ['c', MIGRATED_AT], ['e', MIGRATED_AT]), big),
            ['e', 'c', 'a'],
        );
        // 迁移前收藏里已有的旧歌不计在内：5 首里 3 首早就在，迁移只写入 d、e
        assert.deepEqual(
            apply(
                rows(['a', 10], ['b', 20], ['c', 30], ['d', MIGRATED_AT], ['e', MIGRATED_AT]),
                big,
            ),
            ['a', 'b', 'c', 'e', 'd'],
        );
    });

    it('does not count songs added after the batch as pre-existing', () => {
        // 手动批量加了 a、b，之后又逐首加了 c、d、e：a、b 只占 5 首里的 2 首
        assert.equal(
            apply(
                rows(['e', 9000], ['d', 8000], ['c', 7000], ['a', 5000], ['b', 5000]),
                legacy('a', 'b', 'c', 'd', 'e'),
            ),
            null,
        );
    });

    it('reports whether the batch starts or ends the playlist', () => {
        const at = (current: ILegacyOrderRow[]) => {
            const batch = findLegacyBatch(legacy('a', 'b', 'c'), current)!;
            return [batch.atHead, batch.atTail];
        };
        assert.deepEqual(at(rows(['a', MIGRATED_AT], ['b', MIGRATED_AT])), [true, true]);
        assert.deepEqual(at(rows(['n', 5000], ['a', MIGRATED_AT], ['b', MIGRATED_AT])), [
            false,
            true,
        ]);
        assert.deepEqual(at(rows(['a', MIGRATED_AT], ['b', MIGRATED_AT], ['n', 5000])), [
            true,
            false,
        ]);
    });
});

describe('selectLegacyFixes', () => {
    const t = 1_700_000_000_000;
    const candidate = (
        playlistId: string,
        createdAt: number | null,
        addedAt: number,
        { sortOrders = [1, 2], atHead = false, atTail = true } = {},
    ): ILegacyFixCandidate => ({
        playlistId,
        isFavorite: playlistId === 'favorite',
        createdAt,
        batch: {
            addedAt,
            rows: sortOrders.map((sortOrder, i) => ({
                platform: 'p',
                musicId: String(i),
                sortOrder,
                addedAt,
            })),
            atHead,
            atTail,
        },
    });
    const ids = (list: ILegacyFixCandidate[]) => list.map((c) => c.playlistId);

    it('accepts playlists created together with their batch (the import did both at once)', () => {
        assert.deepEqual(ids(selectLegacyFixes([candidate('rock', t, t + 5)])), ['rock']);
        // 先建歌单、过一阵再批量加歌：不是导入
        assert.deepEqual(
            ids(selectLegacyFixes([candidate('rock', t, t + LEGACY_CREATE_WINDOW_MS + 1)])),
            [],
        );
        assert.deepEqual(ids(selectLegacyFixes([{ ...candidate('rock', t, t), batch: null }])), []);
    });

    it('needs the batch at the end of the playlist, where the append import put it', () => {
        assert.deepEqual(ids(selectLegacyFixes([candidate('rock', t, t, { atTail: false })])), []);
        assert.deepEqual(
            ids(selectLegacyFixes([candidate('favorite', null, t, { atTail: false })])),
            [],
        );
    });

    it('accepts favorites appended by an import, not ones added by hand', () => {
        // 上面还有别的歌、这批在末尾，序号 > 0：追加导入
        assert.deepEqual(
            ids(selectLegacyFixes([candidate('favorite', null, t, { sortOrders: [3, 4] })])),
            ['favorite'],
        );
        // 整张收藏只有这批：追加导入从 1 开始
        assert.deepEqual(
            ids(
                selectLegacyFixes([
                    candidate('favorite', null, t, { sortOrders: [1, 2], atHead: true }),
                ]),
            ),
            ['favorite'],
        );
        // 整张收藏只有这批、序号为负：手动（批量）收藏
        assert.deepEqual(
            ids(
                selectLegacyFixes([
                    candidate('favorite', null, t, { sortOrders: [-3, -2], atHead: true }),
                ]),
            ),
            [],
        );
    });

    it('leaves a playlist created together with a bulk add (bulk add into an empty playlist)', () => {
        // 新建歌单时顺手批量加歌：同一时刻、在末尾，但批量加歌往前排，空歌单里是负数
        assert.deepEqual(
            ids(
                selectLegacyFixes([
                    candidate('rock', t, t, { sortOrders: [-2, -1], atHead: true }),
                ]),
            ),
            [],
        );
    });

    it('leaves favorites bulk-added first and then followed by another song', () => {
        // 先批量加进「我喜欢」（-3..-1），之后又加一首排到开头（-4）：这批在末尾但不是导入
        assert.deepEqual(
            ids(selectLegacyFixes([candidate('favorite', null, t, { sortOrders: [-3, -2, -1] })])),
            [],
        );
    });
});
