/**
 * 相似歌匹配规则：用例从 Android src/utils/media.test.ts（pickSimilarMusic）与 src/utils/text.test.ts（minDistance）移植
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { minDistance, pickSimilarMusic, similarSearchTitle } from './similarMusic';

describe('minDistance', () => {
    it('空串：距离等于另一串长度', () => {
        assert.equal(minDistance('', ''), 0);
        assert.equal(minDistance('abc', ''), 3);
        assert.equal(minDistance('', 'ab'), 2);
    });

    it('相同串距离为 0', () => {
        assert.equal(minDistance('kitten', 'kitten'), 0);
    });

    it('单次增删改距离为 1', () => {
        assert.equal(minDistance('abc', 'abd'), 1); // 替换
        assert.equal(minDistance('abc', 'abcd'), 1); // 插入
        assert.equal(minDistance('abcd', 'abc'), 1); // 删除
    });

    it('经典 Levenshtein 例子', () => {
        assert.equal(minDistance('kitten', 'sitting'), 3);
        assert.equal(minDistance('flaw', 'lawn'), 2);
    });
});

describe('pickSimilarMusic', () => {
    const song = (title: string, artist = '歌手', alias?: string): IMusic.IMusicItem =>
        ({ platform: 'p', id: title, title, artist, alias }) as IMusic.IMusicItem;

    it('有 alias 时按 alias 比对，与搜索用的标题一致', () => {
        const target = song('原名（Live）', '歌手', '原名');
        const hit = song('原名');

        assert.equal(similarSearchTitle(target), '原名');
        assert.equal(pickSimilarMusic(target, [hit]), hit);
    });

    it('有 alias 时，候选标题与原标题、歌手都完全一致也接受', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const exact = song('original name', '歌手');

        assert.equal(pickSimilarMusic(target, [exact]), exact);
    });

    it('原标题一致但歌手不同：不放宽，仍按 alias 模糊比对拒绝', () => {
        const target = song('Original Name', '歌手', '中文别名');

        assert.equal(pickSimilarMusic(target, [song('Original Name', '别人')]), null);
    });

    it('目标有别名而无歌手：原标题一致也不按回退接受', () => {
        const target = {
            platform: 'p',
            id: 't',
            title: 'Original Name',
            alias: '中文别名',
        } as unknown as IMusic.IMusicItem;

        assert.equal(
            pickSimilarMusic(target, [
                { platform: 'q', id: 'x', title: 'Original Name' } as unknown as IMusic.IMusicItem,
            ]),
            null,
        );
    });

    it('别名精确且歌手一致优先于原标题 + 歌手回退', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const byOriginal = song('Original Name', '歌手');
        const byAlias = song('中文别名', '歌手');

        assert.equal(pickSimilarMusic(target, [byOriginal, byAlias]), byAlias);
    });

    it('翻唱撞别名不压过同歌手原曲', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const cover = song('中文别名', '翻唱者');
        const original = song('Original Name', '歌手');

        assert.equal(pickSimilarMusic(target, [cover, original]), original);
    });

    it('别名精确但歌手不同：没有更好的候选时仍接受', () => {
        const target = song('Original Name', '歌手', '中文别名');
        const cover = song('中文别名', '翻唱者');

        assert.equal(pickSimilarMusic(target, [cover]), cover);
    });

    it('标题不像就拒绝，即使歌手相同', () => {
        assert.equal(pickSimilarMusic(song('甲乙丙'), [song('丁戊己')]), null);
    });

    it('同标题候选里按歌手择优', () => {
        const other = song('同一首', '别人');
        const best = song('同一首', '歌手');

        assert.equal(pickSimilarMusic(song('同一首'), [other, best]), best);
    });

    it('超长标题只接受完整相等，不跑编辑距离', () => {
        const long = 'a'.repeat(300);
        const nearly = song(`${long}b`);
        const exact = song(long);

        assert.equal(pickSimilarMusic(song(long), [nearly]), null);
        assert.equal(pickSimilarMusic(song(long), [nearly, exact]), exact);
    });

    it('候选字段畸形（非字符串）按空串处理，不抛错', () => {
        const bad = { platform: 'q', id: 'x', title: 42, artist: { a: 1 } } as never;

        assert.equal(pickSimilarMusic(song('同一首'), [bad]), null);
    });
});
