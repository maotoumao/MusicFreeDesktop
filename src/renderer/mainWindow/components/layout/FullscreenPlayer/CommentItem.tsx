// ============================================================================
// CommentItem — 一条评论（含一层回复）
// ============================================================================

import { memo, useLayoutEffect, useRef, useState } from 'react';
import { ThumbsUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import { showContextMenu } from '../../ui/ContextMenu/contextMenuManager';

/** 回复默认只露出前几条 */
const VISIBLE_REPLIES = 2;

/** 按语言缓存的格式化器：一页几百条评论，不必每条都新建 */
const formatters = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>();
function formatter<T extends Intl.DateTimeFormat | Intl.NumberFormat>(
    key: string,
    create: () => T,
): T {
    let f = formatters.get(key);
    if (!f) {
        f = create();
        formatters.set(key, f);
    }
    return f as T;
}

/** 今年的评论显示「月/日 时:分」，往年的显示「年/月/日」 */
function formatTime(createAt: number | undefined, locale: string): string | undefined {
    if (createAt === undefined) return undefined;
    const date = new Date(createAt);
    const sameYear = date.getFullYear() === new Date().getFullYear();
    const options: Intl.DateTimeFormatOptions = sameYear
        ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }
        : { year: 'numeric', month: '2-digit', day: '2-digit' };
    return formatter(
        `time:${locale}:${sameYear}`,
        () => new Intl.DateTimeFormat(locale, options),
    ).format(date);
}

function formatCount(value: number, locale: string): string {
    return formatter(
        `count:${locale}`,
        () => new Intl.NumberFormat(locale, { notation: 'compact' }),
    ).format(value);
}

/** 右键时这条评论（element 内）选中的文字 */
function selectionWithin(element: HTMLElement): string {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return '';
    const range = selection.getRangeAt(0);
    return element.contains(range.commonAncestorContainer) ? selection.toString() : '';
}

function openMenu(e: React.MouseEvent<HTMLElement>, text: string) {
    e.preventDefault();
    e.stopPropagation();
    showContextMenu(
        'CommentMenu',
        { x: e.clientX, y: e.clientY },
        { text, selection: selectionWithin(e.currentTarget) },
    );
}

/** 头像：没有地址或加载失败时显示昵称首字；small 用在回复里 */
function CommentAvatar({ src, name, small }: { src?: string; name: string; small?: boolean }) {
    const [failed, setFailed] = useState(false);
    return (
        <div
            className={cn(
                'l-fullscreen-player__comment-avatar',
                small && 'l-fullscreen-player__comment-avatar--sm',
            )}
            aria-hidden="true"
        >
            {src && !failed ? (
                <img
                    className="l-fullscreen-player__comment-avatar-img"
                    src={src}
                    alt=""
                    draggable={false}
                    onError={() => setFailed(true)}
                />
            ) : (
                <span>{Array.from(name.trim())[0] ?? '?'}</span>
            )}
        </div>
    );
}

/** 头部一行：昵称、时间 · 地点、点赞数 */
function CommentMeta({ comment }: { comment: IComment.IComment }) {
    const { t, i18n } = useTranslation();
    const time = formatTime(comment.createAt, i18n.language);
    const meta = [time, comment.location].filter(Boolean).join(' · ');
    return (
        <div className="l-fullscreen-player__comment-meta">
            {comment.nickName && (
                <span className="l-fullscreen-player__comment-name">{comment.nickName}</span>
            )}
            {meta && <span className="l-fullscreen-player__comment-time">{meta}</span>}
            {comment.like !== undefined && (
                <span
                    className="l-fullscreen-player__comment-like"
                    aria-label={t('comment.like_count', { count: comment.like })}
                >
                    <ThumbsUp size={12} aria-hidden="true" />
                    {formatCount(comment.like, i18n.language)}
                </span>
            )}
        </div>
    );
}

/** 正文：超过行数上限时折叠，给「展开 / 收起」 */
function CommentText({ text }: { text: string }) {
    const { t } = useTranslation();
    const ref = useRef<HTMLParagraphElement>(null);
    const [expanded, setExpanded] = useState(false);
    const [overflowing, setOverflowing] = useState(false);

    // 折叠状态下量一次是否被截断；宽度变化（窗口缩放）时重量
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el || expanded) return;
        const measure = () => {
            // 标签隐藏（display: none）时量不到尺寸，保留隐藏前的判断
            if (!el.clientHeight) return;
            setOverflowing(el.scrollHeight > el.clientHeight + 1);
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [expanded, text]);

    return (
        <>
            <p
                ref={ref}
                className={cn('l-fullscreen-player__comment-text', !expanded && 'is-clamped')}
            >
                {text}
            </p>
            {(overflowing || expanded) && (
                <button
                    type="button"
                    className="l-fullscreen-player__comment-link"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((v) => !v)}
                >
                    {expanded ? t('common.collapse') : t('common.expand')}
                </button>
            )}
        </>
    );
}

function CommentReply({ reply }: { reply: IComment.IComment }) {
    return (
        <div
            className="l-fullscreen-player__comment-reply"
            onContextMenu={(e) => openMenu(e, reply.comment)}
        >
            <CommentAvatar src={reply.avatar} name={reply.nickName} small />
            <div className="l-fullscreen-player__comment-main">
                <CommentMeta comment={reply} />
                <CommentText text={reply.comment} />
            </div>
        </div>
    );
}

const CommentItem = memo(function CommentItem({ comment }: { comment: IComment.IComment }) {
    const { t } = useTranslation();
    const [showAllReplies, setShowAllReplies] = useState(false);
    const replies = comment.replies ?? [];
    const visibleReplies = showAllReplies ? replies : replies.slice(0, VISIBLE_REPLIES);
    const hiddenCount = replies.length - visibleReplies.length;

    return (
        <article
            className="l-fullscreen-player__comment"
            onContextMenu={(e) => openMenu(e, comment.comment)}
        >
            <CommentAvatar src={comment.avatar} name={comment.nickName} />
            <div className="l-fullscreen-player__comment-main">
                <CommentMeta comment={comment} />
                <CommentText text={comment.comment} />
                {replies.length > 0 && (
                    <div className="l-fullscreen-player__comment-replies">
                        {visibleReplies.map((reply, index) => (
                            <CommentReply key={index} reply={reply} />
                        ))}
                        {hiddenCount > 0 && (
                            <button
                                type="button"
                                className="l-fullscreen-player__comment-link"
                                onClick={() => setShowAllReplies(true)}
                            >
                                {t('comment.show_more_replies', { count: hiddenCount })}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </article>
    );
});

export default CommentItem;
