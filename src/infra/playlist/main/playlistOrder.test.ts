import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { ipcMain } from 'electron';
import { IPC, type IPlaylistEvent } from '../common/constant';
import { applyRequestedOrder } from '../common/playlistOrder';
import { createQueries } from './queries';
import { registerPlaylistOrder, toPlaylistIds, toStarredKeys } from './playlistOrder';

const SCHEMA = `
    CREATE TABLE music_sheets (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, artwork TEXT, description TEXT,
        type TEXT NOT NULL DEFAULT 'user', folder_path TEXT, sort_order INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE music_items (
        platform TEXT NOT NULL, id TEXT NOT NULL, title TEXT NOT NULL, artist TEXT DEFAULT '',
        album TEXT DEFAULT '', duration REAL, artwork TEXT, raw TEXT, PRIMARY KEY (platform, id)
    );
    CREATE TABLE sheet_music_relation (
        sheet_id TEXT NOT NULL, platform TEXT NOT NULL, music_id TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0, added_at INTEGER NOT NULL,
        PRIMARY KEY (sheet_id, platform, music_id)
    );
    CREATE TABLE starred_sheets (
        platform TEXT NOT NULL, id TEXT NOT NULL, title TEXT, artwork TEXT, raw TEXT,
        sort_order INTEGER DEFAULT 0, starred_at INTEGER NOT NULL, PRIMARY KEY (platform, id)
    );
`;

describe('applyRequestedOrder', () => {
    it('按请求排在前，没传到的按原顺序接在后面', () => {
        assert.deepEqual(applyRequestedOrder(['a', 'b', 'c', 'd'], ['c', 'a']), [
            'c',
            'a',
            'b',
            'd',
        ]);
    });

    it('忽略未知和重复的键，结果总是原列表的一个排列', () => {
        assert.deepEqual(applyRequestedOrder(['a', 'b', 'c'], ['x', 'b', 'b', 'a', 'y']), [
            'b',
            'a',
            'c',
        ]);
        assert.deepEqual(applyRequestedOrder(['a', 'b'], []), ['a', 'b']);
        assert.deepEqual(applyRequestedOrder([], ['a']), []);
    });
});

describe('入参清洗', () => {
    it('本地歌单只留字符串 id', () => {
        assert.deepEqual(toPlaylistIds(['a', 1, null, { id: 'b' }, 'c']), ['a', 'c']);
        assert.deepEqual(toPlaylistIds('a'), []);
        assert.deepEqual(toPlaylistIds(undefined), []);
    });

    it('收藏歌单只留 platform 为字符串、id 为字符串或数字的', () => {
        assert.deepEqual(
            toStarredKeys([
                { platform: 'p', id: '1' },
                { platform: 'p', id: 2 },
                { platform: 1, id: '3' },
                { platform: 'p' },
                null,
                'p\u00001',
            ]),
            ['p\u00001', 'p\u00002'],
        );
        assert.deepEqual(toStarredKeys({ platform: 'p', id: '1' }), []);
    });
});

describe('registerPlaylistOrder', () => {
    let db: Database.Database;
    let handlers: Map<string, (...args: unknown[]) => unknown>;
    let events: IPlaylistEvent[];
    let now = 1000;

    const insertSheet = (id: string, sortOrder: number, type = 'user') => {
        now += 1000;
        db.prepare(
            `INSERT INTO music_sheets (id, title, type, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(id, id, type, sortOrder, now, now);
    };
    const insertStarred = (platform: string, id: string) => {
        now += 1000;
        db.prepare(
            `INSERT INTO starred_sheets (platform, id, title, raw, sort_order, starred_at)
             VALUES (?, ?, ?, '{}', 0, ?)`,
        ).run(platform, id, id, now);
    };
    /** 侧栏看到的「我的歌单」顺序（与 GET_ALL_PLAYLISTS 一致：去掉系统歌单） */
    const sidebarOrder = () =>
        (createQueries(db).getAllPlaylists.all() as Array<{ id: string; type: string }>)
            .filter((s) => s.type !== 'system')
            .map((s) => s.id);
    const starredOrder = () =>
        (createQueries(db).getAllStarredPlaylists.all() as Array<{ id: string }>).map((s) => s.id);
    const invoke = (channel: string, payload: unknown) => handlers.get(channel)!({}, payload);

    beforeEach(() => {
        db = new Database(':memory:');
        db.exec(SCHEMA);
        handlers = new Map();
        events = [];
        (ipcMain as any).handle = (channel: string, fn: (...args: unknown[]) => unknown) =>
            handlers.set(channel, fn);
        registerPlaylistOrder({ getDatabase: () => db }, createQueries(db), (e) => events.push(e));

        // 与主进程一致：「我喜欢」-1，系统歌单更小，用户歌单新建时 0（新的在上）
        insertSheet('__play_queue__', -999, 'system');
        insertSheet('__downloaded__', -998, 'system');
        insertSheet('favorite', -1);
        insertSheet('a', 0);
        insertSheet('b', 0);
        insertSheet('c', 0);
    });

    it('按传入顺序重写，「我喜欢」固定在最前，只广播一次', () => {
        assert.deepEqual(sidebarOrder(), ['favorite', 'c', 'b', 'a']);
        invoke(IPC.SET_PLAYLIST_ORDER, ['a', 'c', 'b']);
        assert.deepEqual(sidebarOrder(), ['favorite', 'a', 'c', 'b']);
        assert.deepEqual(events, [{ origin: 'user' }]);
    });

    it('传入「我喜欢」、系统歌单、未知或重复的 id 都忽略；漏掉的保持相对顺序排在后面', () => {
        invoke(IPC.SET_PLAYLIST_ORDER, ['b', 'favorite', 'ghost', '__play_queue__', 'b', 42]);
        assert.deepEqual(sidebarOrder(), ['favorite', 'b', 'c', 'a']);
        const fixed = db
            .prepare(
                `SELECT id, sort_order AS s FROM music_sheets WHERE type = 'system' OR id = 'favorite' ORDER BY s`,
            )
            .all();
        assert.deepEqual(fixed, [
            { id: '__play_queue__', s: -999 },
            { id: '__downloaded__', s: -998 },
            { id: 'favorite', s: -1 },
        ]);
        // 不是数组也不会改乱
        invoke(IPC.SET_PLAYLIST_ORDER, 'oops');
        assert.deepEqual(sidebarOrder(), ['favorite', 'b', 'c', 'a']);
    });

    it('排过序后新建的歌单排在「我喜欢」之后的第一位（与排序前新歌单在上一致）', () => {
        invoke(IPC.SET_PLAYLIST_ORDER, ['a', 'b', 'c']);
        insertSheet('d', 0);
        assert.deepEqual(sidebarOrder(), ['favorite', 'd', 'a', 'b', 'c']);
        // 再排一次，新歌单也一起参与
        invoke(IPC.SET_PLAYLIST_ORDER, ['a', 'b', 'c', 'd']);
        assert.deepEqual(sidebarOrder(), ['favorite', 'a', 'b', 'c', 'd']);
    });

    it('收藏歌单按传入顺序重写，未知 / 畸形项忽略，新收藏的排最前', () => {
        insertStarred('p', '1');
        insertStarred('p', '2');
        insertStarred('q', '3');
        assert.deepEqual(starredOrder(), ['3', '2', '1']);

        invoke(IPC.SET_STARRED_ORDER, [
            { platform: 'p', id: '1' },
            { platform: 'x', id: '9' },
            { platform: 'q' },
            { platform: 'q', id: '3' },
        ]);
        assert.deepEqual(starredOrder(), ['1', '3', '2']);
        // 收藏歌单沿用现有做法，不广播
        assert.deepEqual(events, []);

        insertStarred('p', '4');
        assert.deepEqual(starredOrder(), ['4', '1', '3', '2']);
    });
});
