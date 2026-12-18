import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCommentPage } from './normalizeComments';

describe('normalizeCommentPage', () => {
    it('treats non-object results as an empty last page', () => {
        for (const raw of [undefined, null, 1, 'x']) {
            assert.deepEqual(normalizeCommentPage(raw), { isEnd: true, data: [] });
        }
    });

    it('only continues paging when isEnd is explicitly false', () => {
        assert.equal(normalizeCommentPage({ data: [] }).isEnd, true);
        assert.equal(normalizeCommentPage({ isEnd: 0, data: [] }).isEnd, true);
        assert.equal(normalizeCommentPage({ isEnd: false, data: [] }).isEnd, false);
    });

    it('drops items without text and keeps only valid fields', () => {
        const page = normalizeCommentPage({
            isEnd: false,
            data: [
                null,
                { comment: '   ' },
                {
                    id: 7,
                    nickName: '  猫  ',
                    comment: ' 好听 ',
                    like: 12,
                    createAt: 1700000000000,
                    location: '浙江',
                    avatar: 'https://a/b.png',
                    extra: 'x',
                },
                { comment: 'b', like: -1, createAt: Infinity, nickName: 3, avatar: '' },
                { comment: 'c', like: 1.5, createAt: 9e15 },
            ],
        });
        assert.deepEqual(page.data, [
            {
                id: '7',
                nickName: '猫',
                avatar: 'https://a/b.png',
                comment: '好听',
                like: 12,
                createAt: 1700000000000,
                location: '浙江',
            },
            {
                id: undefined,
                nickName: '',
                avatar: undefined,
                comment: 'b',
                like: undefined,
                createAt: undefined,
                location: undefined,
            },
            {
                id: undefined,
                nickName: '',
                avatar: undefined,
                comment: 'c',
                like: undefined,
                createAt: undefined,
                location: undefined,
            },
        ]);
    });

    it('caps the whole page by a shared budget', () => {
        const longId = 'i'.repeat(1_000_000);
        const huge = Array.from({ length: 500 }, () => ({
            id: longId,
            comment: '字'.repeat(5000),
            replies: Array.from({ length: 50 }, () => ({ id: longId, comment: '回'.repeat(5000) })),
        }));
        const page = normalizeCommentPage({ data: huge });
        let chars = 0;
        let items = 0;
        for (const c of page.data) {
            items += 1 + (c.replies?.length ?? 0);
            chars += c.comment.length + (c.id?.length ?? 0);
            for (const r of c.replies ?? []) chars += r.comment.length + (r.id?.length ?? 0);
        }
        assert.ok(chars <= 1_000_000, String(chars));
        assert.ok(items <= 2000, String(items));
        assert.equal(page.data[0].id?.length, 100);
    });

    it('caps the whole page by item count', () => {
        const data = Array.from({ length: 500 }, () => ({
            comment: 'c',
            replies: Array.from({ length: 50 }, () => ({ comment: 'r' })),
        }));
        const page = normalizeCommentPage({ data });
        const items = page.data.reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0);
        assert.equal(items, 2000);
    });

    it('returns the item budget of a comment dropped after its replies', () => {
        // 这条计入预算后读时间抛错被丢弃：它占的条数要退还，后面的正常评论才能用满 2000 条
        const bad = Array.from({ length: 40 }, () => ({
            comment: 'c',
            replies: Array.from({ length: 49 }, () => ({ comment: 'r' })),
            get createAt(): number {
                throw new Error('boom');
            },
        }));
        const good = Array.from({ length: 40 }, () => ({
            comment: 'c',
            replies: Array.from({ length: 49 }, () => ({ comment: 'r' })),
        }));
        const page = normalizeCommentPage({ data: [...bad, ...good] });
        const items = page.data.reduce((n, c) => n + 1 + (c.replies?.length ?? 0), 0);
        assert.equal(items, 2000);
    });

    it('returns the budget of a dropped comment', () => {
        const bad = Array.from({ length: 200 }, () => ({
            comment: 'x'.repeat(5000),
            get like(): number {
                throw new Error('boom');
            },
        }));
        const page = normalizeCommentPage({ data: [...bad, { comment: 'ok' }] });
        assert.deepEqual(
            page.data.map((c) => c.comment),
            ['ok'],
        );
    });

    it('keeps one level of replies and caps counts and lengths', () => {
        const self: any = { comment: 'loop' };
        self.replies = [self];
        const replies = Array.from({ length: 60 }, (_, i) => ({
            comment: `r${i}`,
            replies: [self],
        }));
        const page = normalizeCommentPage({
            data: [{ comment: 'x'.repeat(6000), nickName: 'n'.repeat(200), replies }, self],
        });
        assert.equal(page.data[0].comment.length, 5000);
        assert.equal(page.data[0].nickName.length, 100);
        assert.equal(page.data[0].replies?.length, 50);
        assert.equal(page.data[0].replies?.[0].replies, undefined);
        assert.deepEqual(page.data[1].replies?.[0].replies, undefined);

        const many = Array.from({ length: 600 }, (_, i) => ({ comment: String(i) }));
        assert.equal(normalizeCommentPage({ data: many }).data.length, 500);
    });

    it('skips items whose getters throw and survives a throwing page', () => {
        const bad = Object.defineProperty({}, 'comment', {
            get() {
                throw new Error('boom');
            },
        });
        const list = [bad, { comment: 'ok' }];
        assert.deepEqual(
            normalizeCommentPage({ data: list }).data.map((c) => c.comment),
            ['ok'],
        );

        const page = Object.defineProperty({}, 'data', {
            get() {
                throw new Error('boom');
            },
        });
        // 整页读不出来按调用失败处理（界面给重试），不能当成「暂无评论」
        assert.throws(() => normalizeCommentPage(page), /boom/);

        const weirdLength = { length: 1e9 } as unknown;
        assert.deepEqual(normalizeCommentPage({ data: weirdLength }).data, []);
    });
});
