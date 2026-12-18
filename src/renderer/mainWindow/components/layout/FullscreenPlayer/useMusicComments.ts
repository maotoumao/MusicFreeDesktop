// ============================================================================
// useMusicComments — 当前歌曲的评论分页加载
// ============================================================================
//
// 一首歌 + 一个插件实例（hash）对应一个会话；切歌、插件更新（hash 变化）都换新会话，
// 旧会话迟到的结果直接丢掉，不会盖到新歌上。
//
// 自动翻页的两道闸：
//   - 连续空页（插件说还有下一页，但这页没有有效评论）含首页连续 3 个空页后暂停
//   - 非空页与上一页内容相同（插件忽略了页码），立即暂停，不重复显示
// 暂停后由用户点「继续加载」接着翻。只有插件确认到底，才算「没有更多」。

import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from 'react';
import type { IMusicItemSlim } from '@appTypes/infra/playlist';
import pluginManager from '@infra/pluginManager/renderer';
import { usePluginMeta, usePlugins } from '@infra/pluginManager/renderer/hooks';
import playlistManager from '@infra/playlist/renderer';

/**
 * - idle：还有下一页，等待触发
 * - loading：请求中
 * - error / timeout：本页失败 / 超时，等待重试
 * - paused：连续空页或重复页，等待「继续加载」
 * - end：插件确认到底
 */
export type CommentLoadStatus = 'idle' | 'loading' | 'error' | 'timeout' | 'paused' | 'end';

interface ISession {
    music: IMusicItemSlim;
    pluginHash: string;
    nextPage: number;
    emptyStreak: number;
    lastSignature: string | null;
    comments: IComment.IComment[];
    status: CommentLoadStatus;
    /** 从数据库补全后的完整歌曲，首次请求时取一次 */
    fullItem: IMusic.IMusicItem | null;
}

export interface IMusicComments {
    comments: IComment.IComment[];
    status: CommentLoadStatus;
    /** 加载下一页：只在 idle 时生效（列表滚到底、首屏不满一屏时调用） */
    loadMore: () => void;
    /** 失败 / 超时后重试本页；暂停后继续加载 */
    retry: () => void;
}

/** 单页请求的超时；超时后插件那边的请求不取消，结果迟到时丢掉 */
const PAGE_TIMEOUT = 10_000;
/** 含首页连续多少个空页后暂停自动续拉 */
const MAX_EMPTY_STREAK = 3;

const TIMEOUT = Symbol('timeout');

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * 一页评论的指纹（整页按顺序的 id、昵称、正文），用来识别插件忽略页码、重复返回同一页。
 * 不含发表时间：不少插件把「3 小时前」按当前时间换算，同一页每次请求的时间都不同
 */
function pageSignature(data: IComment.IComment[]): string {
    return data.map((c) => `${c.id ?? ''}\u0001${c.nickName}\u0001${c.comment}`).join('\u0002');
}

/** 发起插件请求前（补全歌曲后或直接）发现已经换歌、隐藏或超时：没有发起请求 */
const SKIPPED = Symbol('skipped');

/** 补全歌曲 + 请求一页：两步共用一次超时 */
async function fetchPage(s: ISession, canContinue: () => boolean) {
    if (!s.fullItem) {
        // 播放队列里是只含展示字段的精简条目，插件取评论可能要用其余字段
        const raw = await playlistManager.getRawMusicItem(s.music.platform, String(s.music.id));
        if (!canContinue()) return SKIPPED;
        s.fullItem = { ...raw, ...s.music } as IMusic.IMusicItem;
    }
    if (!canContinue()) return SKIPPED;
    return pluginManager.callPluginMethod({
        hash: s.pluginHash,
        method: 'getMusicComments',
        args: [s.fullItem, s.nextPage],
    });
}

/**
 * 当前歌曲来源中能提供评论的插件 hash：插件已安装、已启用、实现了 getMusicComments。
 * 不满足时返回 null（评论标签置灰）
 */
export function useCommentPluginHash(platform: string | undefined): string | null {
    const plugins = usePlugins();
    const meta = usePluginMeta();
    return useMemo(() => {
        if (!platform) return null;
        const plugin = plugins.find((p) => p.platform === platform);
        if (!plugin || meta[plugin.hash]?.enabled === false) return null;
        return plugin.supportedMethod.includes('getMusicComments') ? plugin.hash : null;
    }, [platform, plugins, meta]);
}

/**
 * 评论分页。active 为 false 时不发起首屏请求（停在歌词标签时不预拉）
 */
export function useMusicComments(
    music: IMusicItemSlim,
    pluginHash: string,
    active: boolean,
): IMusicComments {
    const [, render] = useReducer((n: number) => n + 1, 0);
    const session = useMemo<ISession>(
        () => ({
            music,
            pluginHash,
            nextPage: 1,
            emptyStreak: 0,
            lastSignature: null,
            comments: [],
            status: 'idle',
            fullItem: null,
        }),
        // 同一首歌补齐封面、歌手等信息时对象会变，但不算换歌，不重拉
        [music.platform, music.id, pluginHash],
    );
    // 卸载后置空：进行中的请求回来时发现会话已失效，不再续拉。
    // 用 layout effect 在提交时同步：换歌那一帧里滚动、尺寸回调触发的 loadMore 拿到的已是新会话
    const sessionRef = useRef<ISession | null>(session);
    useLayoutEffect(() => {
        sessionRef.current = session;
        return () => {
            sessionRef.current = null;
        };
    }, [session]);
    const activeRef = useRef(active);
    activeRef.current = active;

    const loadPage = useCallback(async (s: ISession) => {
        const isStale = () => sessionRef.current !== s;
        s.status = 'loading';
        render();
        let timedOut = false;
        try {
            const result = await withTimeout(
                fetchPage(s, () => !isStale() && !timedOut && activeRef.current),
                PAGE_TIMEOUT,
            );
            if (isStale()) return;
            if (result === TIMEOUT) {
                timedOut = true;
                s.status = 'timeout';
                return;
            }
            if (result === SKIPPED) {
                // 补全期间切回了歌词：页码不变，回到评论时接着拉
                s.status = 'idle';
                return;
            }
            s.nextPage += 1;
            const data = result?.data ?? [];
            const isEnd = result?.isEnd !== false;
            if (!data.length) {
                s.emptyStreak += 1;
                s.status = isEnd ? 'end' : s.emptyStreak >= MAX_EMPTY_STREAK ? 'paused' : 'idle';
                // 空页不会让列表变长，也就不会触发滚动加载：没到上限就直接续拉。
                // 评论标签已隐藏时停在 idle，回到评论时由首屏检查接着拉
                if (s.status === 'idle' && activeRef.current) void loadPage(s);
                return;
            }
            const signature = pageSignature(data);
            if (signature === s.lastSignature) {
                // 重复页不再显示；插件说到底了就按到底处理
                s.status = isEnd ? 'end' : 'paused';
                return;
            }
            s.lastSignature = signature;
            s.emptyStreak = 0;
            s.comments = s.comments.concat(data);
            s.status = isEnd ? 'end' : 'idle';
        } catch {
            if (!isStale()) s.status = 'error';
        } finally {
            if (!isStale()) render();
        }
    }, []);

    const loadMore = useCallback(() => {
        const s = sessionRef.current;
        if (s?.status === 'idle') void loadPage(s);
    }, [loadPage]);

    const retry = useCallback(() => {
        const s = sessionRef.current;
        if (s && (s.status === 'error' || s.status === 'timeout' || s.status === 'paused')) {
            s.emptyStreak = 0;
            void loadPage(s);
        }
    }, [loadPage]);

    // 首屏：评论标签可见、本会话还没有评论且停在 idle 时拉下一页（包括隐藏期间空页续拉停下的情况）。
    // 已有评论时停在 idle 的，由 CommentPanel 在重新显示时的触底检查接上
    useEffect(() => {
        if (active && !session.comments.length && session.status === 'idle') {
            void loadPage(session);
        }
    }, [active, session, loadPage]);

    return { comments: session.comments, status: session.status, loadMore, retry };
}
