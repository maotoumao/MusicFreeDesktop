// ============================================================================
// CommentPanel — 全屏播放详情页右栏的「评论」标签内容
// ============================================================================
//
// 独立的滚动区：不沿用歌词的渐隐遮罩和半屏留白。
// 切到歌词标签时本组件不卸载（只隐藏），回来时恢复滚动位置和已加载的页。

import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Loader2, MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { IMusicItemSlim } from '@appTypes/infra/playlist';
import { RequestStatus } from '@common/constant';
import { StatusPlaceholder } from '../../ui/StatusPlaceholder';
import CommentItem from './CommentItem';
import { useMusicComments, type IMusicComments } from './useMusicComments';
import './commentPanel.scss';

/** 距离底部多远时开始加载下一页 */
const LOAD_MORE_THRESHOLD = 400;

interface CommentPanelProps {
    music: IMusicItemSlim;
    pluginHash: string;
    active: boolean;
    /** tabpanel 的 id 与对应标签的 id */
    panelId: string;
    tabId: string;
}

/** 列表底部：加载中 / 失败重试 / 继续加载 / 到底 */
function CommentFooter({ status, retry }: Pick<IMusicComments, 'status' | 'retry'>) {
    const { t } = useTranslation();
    switch (status) {
        case 'loading':
            return (
                <div className="l-fullscreen-player__comment-footer">
                    <Loader2 size={14} className="l-fullscreen-player__comment-spinner" />
                    {t('common.loading')}
                </div>
            );
        case 'error':
        case 'timeout':
            return (
                <div className="l-fullscreen-player__comment-footer">
                    {status === 'timeout' ? t('comment.load_timeout') : t('status.load_error')}
                    <button
                        type="button"
                        className="l-fullscreen-player__comment-chip"
                        onClick={retry}
                    >
                        {t('common.retry')}
                    </button>
                </div>
            );
        case 'paused':
            return (
                <div className="l-fullscreen-player__comment-footer">
                    <button
                        type="button"
                        className="l-fullscreen-player__comment-chip"
                        onClick={retry}
                    >
                        {t('status.continue_loading')}
                    </button>
                </div>
            );
        case 'end':
            return (
                <div className="l-fullscreen-player__comment-footer">{t('comment.no_more')}</div>
            );
        default:
            return null;
    }
}

const CommentPanel = memo(function CommentPanel({
    music,
    pluginHash,
    active,
    panelId,
    tabId,
}: CommentPanelProps) {
    const { t } = useTranslation();
    const { comments, status, loadMore, retry } = useMusicComments(music, pluginHash, active);
    const scrollRef = useRef<HTMLDivElement>(null);
    const scrollTopRef = useRef(0);
    const sessionKey = `${music.platform}\u0000${music.id}\u0000${pluginHash}`;

    /** 滚到接近底部、或内容不满一屏时加载下一页 */
    const checkLoadMore = useCallback(() => {
        const el = scrollRef.current;
        if (!el || !active) return;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_THRESHOLD) loadMore();
    }, [active, loadMore]);

    // 换歌：回到顶部
    useLayoutEffect(() => {
        scrollTopRef.current = 0;
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }, [sessionKey]);

    // 隐藏后再显示：恢复离开时的滚动位置
    useLayoutEffect(() => {
        if (active && scrollRef.current) scrollRef.current.scrollTop = scrollTopRef.current;
    }, [active]);

    // 首屏不满一屏、展开收起、窗口拉高后内容没填满时补一页
    useEffect(() => {
        checkLoadMore();
    }, [checkLoadMore, comments.length, status]);
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        const ro = new ResizeObserver(() => checkLoadMore());
        ro.observe(el);
        if (el.firstElementChild) ro.observe(el.firstElementChild);
        return () => ro.disconnect();
    }, [checkLoadMore, comments.length > 0]);

    const handleScroll = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        if (active) scrollTopRef.current = el.scrollTop;
        checkLoadMore();
    }, [active, checkLoadMore]);

    const isEmpty = comments.length === 0;
    let placeholder: React.ReactNode = null;
    if (isEmpty) {
        if (status === 'loading' || status === 'idle') {
            placeholder = <StatusPlaceholder status={RequestStatus.Pending} />;
        } else if (status === 'error' || status === 'timeout') {
            placeholder = (
                <StatusPlaceholder
                    status={RequestStatus.Error}
                    errorIcon={MessageCircle}
                    errorTitle={
                        status === 'timeout' ? t('comment.load_timeout') : t('comment.load_error')
                    }
                    onRetry={retry}
                />
            );
        } else if (status === 'end') {
            placeholder = (
                <StatusPlaceholder
                    status={RequestStatus.Done}
                    isEmpty
                    emptyIcon={MessageCircle}
                    emptyTitle={t('comment.empty')}
                />
            );
        } else {
            // paused：连续几页都是空的，但插件没说到底，不能显示「暂无评论」
            placeholder = (
                <div className="l-fullscreen-player__comment-center">
                    <CommentFooter status={status} retry={retry} />
                </div>
            );
        }
    }

    return (
        <div
            id={panelId}
            role="tabpanel"
            aria-labelledby={tabId}
            hidden={!active}
            className="l-fullscreen-player__comments"
        >
            <div
                ref={scrollRef}
                className="l-fullscreen-player__comment-scroll"
                onScroll={handleScroll}
                aria-busy={status === 'loading'}
            >
                {placeholder ?? (
                    <div>
                        <div role="list" aria-label={t('comment.list_label')}>
                            {comments.map((comment, index) => (
                                <div role="listitem" key={index}>
                                    <CommentItem comment={comment} />
                                </div>
                            ))}
                        </div>
                        <CommentFooter status={status} retry={retry} />
                    </div>
                )}
            </div>
        </div>
    );
});

export default CommentPanel;
