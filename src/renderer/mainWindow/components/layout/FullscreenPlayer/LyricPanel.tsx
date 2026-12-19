// ============================================================================
// LyricPanel — 歌词滚动面板
// ============================================================================
//
// 独立订阅 currentLyricAtom，隔离高频更新，避免整个 FullscreenPlayer 重渲染。
// 高亮行变化时通过手动 scrollTo（非 scrollIntoView）滚动到对应位置。
//
// 逐字歌词：只有当前主行和它相邻的背景行按片段渲染，由 useKaraoke 逐帧写 CSS 变量；
// 没有片段的歌词（旧插件）不渲染片段、不启动逐帧循环，结构与样式和原来一致。

import { useRef, useEffect, useCallback, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import { PlayerState } from '@common/constant';
import { useLyric, usePlayerState } from '@renderer/mainWindow/core/trackPlayer/hooks';
import { getLyricPosition } from '@renderer/mainWindow/core/trackPlayer/lyricClock';
import { store, progressAtom } from '@renderer/mainWindow/core/trackPlayer/store';
import type { IParsedLrcItem } from '@common/lyricParser';
import trackPlayer from '@renderer/mainWindow/core/trackPlayer';
import { KaraokeText, useKaraoke } from '@renderer/common/karaoke/KaraokeText';
import {
    collectBackgroundNeighbors,
    findNextLineTime,
    pickSegments,
    resolveLineEnd,
} from '@renderer/common/karaoke/timing';

interface LyricPanelProps {
    /** 字号缩放比例 (0.8 ~ 1.3) */
    fontScale: number;
    /** 是否显示翻译 */
    showTranslation: boolean;
    /** 是否显示音译 */
    showRomanization: boolean;
    /** 是否处于文本选择模式 */
    isSelectable: boolean;
}

/** 活跃行基准字号 (px) — 对标设计稿 32px */
const ACTIVE_BASE_SIZE = 32;
/** 非活跃行基准字号 (px) — 对标设计稿 22px */
const INACTIVE_BASE_SIZE = 22;
/** 背景人声行基准字号 (px) — 比普通行小一档，唱到时也不放大 */
const BACKGROUND_BASE_SIZE = 17;

/** 拖拽判定阈值 (px)，移动距离超过此值视为拖拽而非点击 */
const DRAG_THRESHOLD = 5;
/** 用户拖拽后暂停自动滚动的时长 (ms) */
const USER_SCROLL_PAUSE = 4000;

/** 检测用户是否偏好减少动画 */
const prefersReducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface LyricLineProps {
    item: IParsedLrcItem;
    /** 是否为当前行（背景行不会成为当前行） */
    isActive: boolean;
    /** 是否按片段渲染并参与逐帧高亮：当前行，或它相邻的背景行 */
    isLive: boolean;
    /** 下一行的开始时间（秒），片段缺结束时间时回退用；只在 isLive 时提供 */
    nextLineTime: number | undefined;
    fontScale: number;
    showTranslation: boolean;
    showRomanization: boolean;
    onSeek: (item: IParsedLrcItem) => void;
}

const SEG_CLASS = 'l-fullscreen-player__lyric-seg';

/** 单行歌词：音译（上）/ 原文 / 翻译（下） */
const LyricLine = memo(function LyricLine({
    item,
    isActive,
    isLive,
    nextLineTime,
    fontScale,
    showTranslation,
    showRomanization,
    onSeek,
}: LyricLineProps) {
    const isBackground = !!item.isBackground;
    const baseSize = isBackground
        ? BACKGROUND_BASE_SIZE
        : isActive
          ? ACTIVE_BASE_SIZE
          : INACTIVE_BASE_SIZE;

    // 片段不可用（缺失、超量、字段异常）时为 undefined，退回整行文字
    const lrcSegments = isLive ? pickSegments(item.lrcSegments) : undefined;
    const romanization = showRomanization ? item.romanization : undefined;
    const romanizationSegments =
        isLive && romanization ? pickSegments(item.romanizationSegments) : undefined;

    return (
        <div
            data-lyric-index={item.index}
            // 背景行按自身的起止时间独立高亮，由逐帧循环切换 is-active
            data-karaoke-range-start={isLive && isBackground ? item.time : undefined}
            data-karaoke-range-end={
                isLive && isBackground ? resolveLineEnd(item, nextLineTime) : undefined
            }
            className={cn(
                'l-fullscreen-player__lyric-line',
                isBackground && 'l-fullscreen-player__lyric-line--background',
                isActive && 'is-active',
            )}
            style={{ fontSize: `${baseSize * fontScale}px` }}
            onDoubleClick={() => onSeek(item)}
        >
            {romanization && (
                <div className="l-fullscreen-player__lyric-roma">
                    {romanizationSegments ? (
                        <KaraokeText
                            segments={romanizationSegments}
                            lineEnd={item.end}
                            nextLineTime={nextLineTime}
                            segClassName={SEG_CLASS}
                        />
                    ) : (
                        romanization
                    )}
                </div>
            )}
            <div className="l-fullscreen-player__lyric-text">
                {lrcSegments ? (
                    <KaraokeText
                        segments={lrcSegments}
                        lineEnd={item.end}
                        nextLineTime={nextLineTime}
                        segClassName={SEG_CLASS}
                    />
                ) : (
                    item.lrc
                )}
            </div>
            {showTranslation && item.translation && (
                <div className="l-fullscreen-player__lyric-trans">{item.translation}</div>
            )}
        </div>
    );
});

const LyricPanel = memo(function LyricPanel({
    fontScale,
    showTranslation,
    showRomanization,
    isSelectable,
}: LyricPanelProps) {
    const { t } = useTranslation();
    const lyricState = useLyric();
    const isPlaying = usePlayerState() === PlayerState.Playing;
    const containerRef = useRef<HTMLDivElement>(null);
    const activeIndexRef = useRef<number>(-1);
    const isInitialRef = useRef(true);

    const isSelectableRef = useRef(false);
    isSelectableRef.current = isSelectable;

    // 拖拽滚动状态
    const dragState = useRef({
        isDragging: false,
        startY: 0,
        startScrollTop: 0,
        hasMoved: false,
    });

    // 拖拽完成标记，供 click 事件判断（click 在 pointerup 之后触发）
    const wasDraggedRef = useRef(false);

    // 用户交互暂停自动滚动
    const userScrollPauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isUserScrolling = useRef(false);

    const parser = lyricState?.parser;
    const currentLrc = lyricState?.currentLrc;
    const lyricItems = parser?.getLyricItems() ?? [];
    const activeIndex = currentLrc?.index ?? -1;
    // 文本选择模式下不拆片段，整行按原样显示，避免影响选区
    const backgroundNeighbors = isSelectable
        ? []
        : collectBackgroundNeighbors(lyricItems, activeIndex);

    // 逐字高亮：换行、换歌词、开关变化后重新收集片段；只在播放中且确有片段时逐帧绘制
    const repaintKaraoke = useKaraoke(
        containerRef,
        { getPosition: getLyricPosition, running: isPlaying },
        [parser, activeIndex, showRomanization, isSelectable],
    );

    // 暂停时拖动进度不会换行，也没有逐帧循环，跟着进度事件补画一帧
    useEffect(() => store.sub(progressAtom, repaintKaraoke), [repaintKaraoke]);

    /** 标记用户正在手动滚动，暂停自动跟随 */
    const pauseAutoScroll = useCallback(() => {
        isUserScrolling.current = true;
        if (userScrollPauseTimer.current) {
            clearTimeout(userScrollPauseTimer.current);
        }
        userScrollPauseTimer.current = setTimeout(() => {
            isUserScrolling.current = false;
        }, USER_SCROLL_PAUSE);
    }, []);

    // 当高亮行变化时滚动到对应位置（用户拖拽期间暂停）
    useEffect(() => {
        if (activeIndex === activeIndexRef.current) return;
        activeIndexRef.current = activeIndex;

        if (isUserScrolling.current) return;

        const container = containerRef.current;
        if (!container || activeIndex < 0) return;

        const activeEl = container.querySelector<HTMLElement>(
            `[data-lyric-index="${activeIndex}"]`,
        );
        if (!activeEl) return;

        const isInitial = isInitialRef.current;
        if (isInitial) isInitialRef.current = false;

        const scrollTop =
            activeEl.offsetTop - container.offsetHeight / 2 + activeEl.offsetHeight / 2;
        container.scrollTo({
            top: scrollTop,
            behavior: isInitial || prefersReducedMotion ? 'auto' : 'smooth',
        });
    }, [activeIndex]);

    // 歌词区高度变化（缩放窗口）时把高亮行重新居中：暂停时高亮行不变，不重排就会落进底部渐隐里
    const hasLyric = lyricItems.length > 0;
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        let lastHeight = container.offsetHeight;
        const observer = new ResizeObserver(() => {
            const height = container.offsetHeight;
            if (height === lastHeight) return;
            lastHeight = height;
            if (isUserScrolling.current) return;
            const activeEl = container.querySelector<HTMLElement>(
                `[data-lyric-index="${activeIndexRef.current}"]`,
            );
            if (!activeEl) return;
            container.scrollTop = activeEl.offsetTop - height / 2 + activeEl.offsetHeight / 2;
        });
        observer.observe(container);
        return () => observer.disconnect();
    }, [hasLyric]);

    /** 拖拽开始（文本选择模式下跳过） */
    const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (isSelectableRef.current) return;

        const container = containerRef.current;
        if (!container) return;

        dragState.current = {
            isDragging: true,
            startY: e.clientY,
            startScrollTop: container.scrollTop,
            hasMoved: false,
        };

        wasDraggedRef.current = false;
    }, []);

    /** 拖拽移动（文本选择模式下跳过） */
    const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
        if (isSelectableRef.current) return;

        const state = dragState.current;
        if (!state.isDragging) return;

        const container = containerRef.current;
        if (!container) return;

        const deltaY = e.clientY - state.startY;

        if (!state.hasMoved && Math.abs(deltaY) > DRAG_THRESHOLD) {
            state.hasMoved = true;
            container.classList.add('is-dragging');
            container.setPointerCapture(e.pointerId);
        }

        if (state.hasMoved) {
            container.scrollTop = state.startScrollTop - deltaY;
        }
    }, []);

    /** 拖拽结束 */
    const handlePointerUp = useCallback(
        (e: React.PointerEvent<HTMLDivElement>) => {
            const state = dragState.current;
            const container = containerRef.current;

            if (container) {
                container.classList.remove('is-dragging');
                container.releasePointerCapture(e.pointerId);
            }

            wasDraggedRef.current = state.hasMoved;

            if (state.hasMoved) {
                pauseAutoScroll();
            }

            dragState.current = {
                isDragging: false,
                startY: 0,
                startScrollTop: 0,
                hasMoved: false,
            };
        },
        [pauseAutoScroll],
    );

    /** 双击歌词行跳转播放位置（拖拽或文本选择模式下不触发） */
    const handleLyricClick = useCallback((item: IParsedLrcItem) => {
        if (wasDraggedRef.current || isSelectableRef.current) return;
        trackPlayer.seekTo(item.time);
    }, []);

    // 清理定时器
    useEffect(() => {
        return () => {
            if (userScrollPauseTimer.current) {
                clearTimeout(userScrollPauseTimer.current);
            }
        };
    }, []);

    if (lyricItems.length === 0) {
        return (
            <div className="l-fullscreen-player__lyric-empty">
                <span
                    className="l-fullscreen-player__lyric-empty-text"
                    style={{ fontSize: `${INACTIVE_BASE_SIZE * fontScale}px` }}
                >
                    {t('lyric.no_lyric')}
                </span>
            </div>
        );
    }

    return (
        <div
            ref={containerRef}
            className={`l-fullscreen-player__lyric-scroll${isSelectable ? ' is-selectable' : ''}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
        >
            {lyricItems.map((item) => {
                const isActive = item.index === activeIndex;
                const isLive =
                    !isSelectable && (isActive || backgroundNeighbors.includes(item.index));

                return (
                    <LyricLine
                        key={item.index}
                        item={item}
                        isActive={isActive}
                        isLive={isLive}
                        nextLineTime={isLive ? findNextLineTime(lyricItems, item.index) : undefined}
                        fontScale={fontScale}
                        showTranslation={showTranslation}
                        showRomanization={showRomanization}
                        onSeek={handleLyricClick}
                    />
                );
            })}
            {/* 底部留白，确保最后一行能滚动到容器中心 */}
            <div className="l-fullscreen-player__lyric-spacer" />
        </div>
    );
});

export default LyricPanel;
