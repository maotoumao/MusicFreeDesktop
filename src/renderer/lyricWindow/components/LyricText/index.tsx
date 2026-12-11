// ============================================================================
// LyricText — 歌词文字渲染
// ============================================================================

import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    memo,
    type CSSProperties,
    type DependencyList,
    type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@common/cn';
import type { IParsedLrcItem } from '@common/lyricParser';
import appSyncAuxiliary, { useAppStatePartial } from '@infra/appSync/renderer/auxiliary';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import { KaraokeText, useKaraoke } from '@renderer/common/karaoke/KaraokeText';
import {
    extrapolateLyricClock,
    pickSegments,
    resolveSegmentSpans,
    spanProgress,
} from '@renderer/common/karaoke/timing';
import type { IAppState } from '@appTypes/infra/appSync';

import { parseHexColor, resolveDoubleLineSlot, type IDoubleLineSlot } from './helpers';

import './index.scss';

// ── 翻译行、音译行字号相对主句的比例（主句加其中一行合计不超过歌词窗口的文字区高度） ──
const TRANSLATION_FONT_SCALE = 0.6;

// ── 音译、主句、翻译三行同时显示时整体缩小的比例（三行合计不超过文字区高度） ──
const COMPACT_FONT_SCALE = 0.75;

// ── 逐字歌词未唱部分的默认颜色（与 defaultAppConfig 一致），配置缺失或不合法时回退用 ──
const DEFAULT_UNPLAYED_COLOR = '#ffffff66';

const SEG_CLASS = 'lyric-text__seg';

// ── 双行模式每行字号相对设置字号的比例（两行合计不超过歌词窗口的文字区高度） ──
const DOUBLE_LINE_FONT_SCALE = 0.8;

// ── 滚动平滑过渡时长（ms） ──
const SCROLL_TRANSITION_MS = 900;

// ── 没有下一句时（最后一句）用于估算滚动速度的时长（s） ──
const FALLBACK_LINE_DURATION = 5;

export default memo(function LyricText() {
    const [doubleLine] = useConfigValue('lyric.doubleLine');
    return doubleLine ? <DoubleLineLyric /> : <SingleLineLyric />;
});

/**
 * 驱动 rootRef 下的逐字片段。
 * 歌词窗拿不到播放器：主窗口约每秒同步一次歌词时钟采样（位置 + 采样时刻 + 速率），
 * 这里按本地时间外推出每一帧的位置；暂停（速率为 0）时不跑逐帧循环。
 */
function useLyricKaraoke(
    rootRef: RefObject<HTMLElement | null>,
    deps: DependencyList,
    onPaint?: (position: number) => void,
): void {
    const clockRef = useRef(appSyncAuxiliary.getAppState().lyricClock);
    const [running, setRunning] = useState(() => (clockRef.current?.rate ?? 0) > 0);

    const getPosition = useCallback(() => extrapolateLyricClock(clockRef.current, Date.now()), []);
    const repaint = useKaraoke(rootRef, { getPosition, running, onPaint }, deps);

    useEffect(() => {
        const handler = (_state: Partial<IAppState>, changed: Partial<IAppState>) => {
            if (!changed.lyricClock) return;
            clockRef.current = changed.lyricClock;
            setRunning(changed.lyricClock.rate > 0);
            // 暂停时拖动进度等：没有逐帧循环，收到新采样就补画一帧
            repaint();
        };
        return appSyncAuxiliary.onStateChange(handler);
    }, [repaint]);
}

/** 描边颜色；关掉描边时给透明色，描边宽度不变，排版不受影响 */
function useStrokeColor(): string {
    const [enableStroke] = useConfigValue('lyric.enableStroke');
    const [strokeColor] = useConfigValue('lyric.strokeColor');
    return (enableStroke ?? true) ? (strokeColor ?? '#f5c542') : 'transparent';
}

/** 逐字歌词的两种颜色：已唱为字体颜色，未唱为设置里的未播放颜色；写成 CSS 变量给片段样式用 */
function useKaraokeColors(fontColor: string): CSSProperties {
    const [unplayedColor] = useConfigValue('lyric.unplayedColor');
    return useMemo(
        () =>
            ({
                '--lyric-sung-color': fontColor,
                '--lyric-unsung-color': parseHexColor(unplayedColor) ?? DEFAULT_UNPLAYED_COLOR,
            }) as CSSProperties,
        [fontColor, unplayedColor],
    );
}

/** 下一句的开始时间，片段缺结束时间时回退用；与当前句同时开始（对唱）的不算 */
function getNextLineTime(
    current: IParsedLrcItem | null | undefined,
    next: IParsedLrcItem | null | undefined,
): number | undefined {
    return current && next && next.time > current.time ? next.time : undefined;
}

/** 单行：当前句过长时随播放进度横向滚动，可在上方显示音译、下方显示翻译 */
function SingleLineLyric() {
    const { t } = useTranslation();
    const currentMusic = useAppStatePartial('musicItem');
    const currentLrc = useAppStatePartial('currentLrc');
    const nextLrc = useAppStatePartial('nextLrc');

    const [fontData] = useConfigValue('lyric.fontData');
    const [fontSize] = useConfigValue('lyric.fontSize');
    const [fontColor] = useConfigValue('lyric.fontColor');
    const strokeColor = useStrokeColor();
    const [showTranslation] = useConfigValue('lyric.showTranslation');
    const [showRomanization] = useConfigValue('lyric.showRomanization');

    const fontFamily = fontData?.family || undefined;
    const translation = (showTranslation ?? true) ? currentLrc?.translation : undefined;
    const romanization = showRomanization ? currentLrc?.romanization : undefined;

    // 音译、主句、翻译三行同时显示时放不下窗口高度，整体缩小。
    // 一首歌里遇到过三行齐全的句子后就保持缩小，避免字号在句与句之间跳动。
    const compactRef = useRef<{ music: unknown; compact: boolean }>({
        music: null,
        compact: false,
    });
    if (compactRef.current.music !== currentMusic) {
        compactRef.current = { music: currentMusic, compact: false };
    }
    const canBeCompact = (showTranslation ?? true) && !!showRomanization;
    if (canBeCompact && [currentLrc, nextLrc].some((lrc) => lrc?.romanization && lrc.translation)) {
        compactRef.current.compact = true;
    }
    const isCompact = canBeCompact && compactRef.current.compact;
    const resolvedFontSize = isCompact
        ? Math.round((fontSize ?? 54) * COMPACT_FONT_SCALE)
        : (fontSize ?? 54);

    // 逐字片段：不可用（缺失、超量、字段异常）时为 undefined，退回整行文字
    const lrcSegments = pickSegments(currentLrc?.lrcSegments);
    const romanizationSegments = romanization
        ? pickSegments(currentLrc?.romanizationSegments)
        : undefined;
    const nextLineTime = getNextLineTime(currentLrc, nextLrc);
    const karaokeColors = useKaraokeColors(fontColor ?? '#ffffff');

    // musicItem 同步前为 undefined，同步后为 IMusicItemSlim | null，
    // 因此 undefined 可靠地表示“状态尚未从主窗口同步”
    const isStateReady = currentMusic !== undefined;

    // 歌词文本：状态未就绪前显示空白，避免闪烁 "no_lyric"
    const displayText = !isStateReady
        ? ''
        : (currentLrc?.lrc ??
          (currentMusic
              ? `${currentMusic.title} - ${currentMusic.artist ?? ''}`
              : t('lyric.no_lyric')));

    // ── DOM 测量：用实际渲染宽度判断是否需要滚动 ──
    const containerRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);

    const [textWidth, setTextWidth] = useState(0);
    const [containerWidth, setContainerWidth] = useState(0);

    const measureWidths = useCallback(() => {
        const content = contentRef.current;
        const container = containerRef.current;
        if (!content || !container) return;
        setTextWidth(content.scrollWidth);
        setContainerWidth(container.clientWidth);
    }, []);

    // 容器尺寸变化时重新测量
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;

        const ro = new ResizeObserver(measureWidths);
        ro.observe(container);
        measureWidths();

        return () => ro.disconnect();
    }, [measureWidths]);

    // 文本或字体变化时重新测量
    useLayoutEffect(measureWidths, [displayText, resolvedFontSize, fontFamily, measureWidths]);

    // 滚动状态
    const [left, setLeft] = useState<number | null>(null);
    const [enableTransition, setEnableTransition] = useState(false);

    // 歌词切换时重置滚动位置
    useLayoutEffect(() => {
        if (textWidth > containerWidth) {
            setEnableTransition(false);
            setLeft(0);
        } else {
            setLeft(null);
        }
    }, [textWidth, containerWidth]);

    // 监听 progress 变化实现平滑滚动（逐字歌词改为跟随高亮位置滚动，见下）
    const currentLrcRef = useRef(currentLrc);
    currentLrcRef.current = currentLrc;
    const nextLrcRef = useRef(nextLrc);
    nextLrcRef.current = nextLrc;
    const hasSegments = !!lrcSegments;

    useEffect(() => {
        if (textWidth <= containerWidth || hasSegments) return;

        const handler = (_state: Partial<IAppState>, changed: Partial<IAppState>) => {
            if (!changed.progress) return;
            const lrc = currentLrcRef.current;
            if (!lrc || lrc.index < 0) return;

            const progress = changed.progress.currentTime;
            const next = nextLrcRef.current;
            const lineDuration =
                lrc.end !== undefined && lrc.end > lrc.time
                    ? lrc.end - lrc.time
                    : next && next.time > lrc.time
                      ? next.time - lrc.time
                      : FALLBACK_LINE_DURATION;
            const virtualPointer = ((progress - lrc.time) / lineDuration) * textWidth;

            if (virtualPointer > containerWidth * 0.5) {
                setEnableTransition(true);
                setLeft(
                    -Math.min(
                        (virtualPointer - containerWidth * 0.5) * 1.1,
                        textWidth - containerWidth,
                    ),
                );
            } else {
                setEnableTransition(false);
                setLeft(0);
            }
        };

        const dispose = appSyncAuxiliary.onStateChange(handler);
        return dispose;
    }, [textWidth, containerWidth, hasSegments]);

    // ── 逐字歌词过长时：跟随高亮位置滚动 ──
    // 片段的位置只在换句、尺寸变化时量一次；每帧只做算术并写一次 transform。
    const headTrackRef = useRef<Array<{ time: number; end: number; left: number; width: number }>>(
        [],
    );
    const scrollRef = useRef({ offset: 0, overflow: 0, containerWidth: 0 });

    useLayoutEffect(() => {
        const content = contentRef.current;
        if (!content) return;
        content.style.transform = '';
        headTrackRef.current = [];
        scrollRef.current = { offset: 0, overflow: textWidth - containerWidth, containerWidth };
        if (!lrcSegments || textWidth <= containerWidth) return;

        setEnableTransition(false);
        setLeft(0);
        // 主句拆成片段时，子元素与片段一一对应
        const spans = resolveSegmentSpans(lrcSegments, currentLrcRef.current?.end, nextLineTime);
        const origin = content.getBoundingClientRect().left;
        const count = Math.min(content.children.length, spans.length);
        for (let i = 0; i < count; ++i) {
            const rect = content.children[i].getBoundingClientRect();
            headTrackRef.current.push({ ...spans[i], left: rect.left - origin, width: rect.width });
        }
    }, [lrcSegments, nextLineTime, textWidth, containerWidth, resolvedFontSize, fontFamily]);

    const followHighlight = useCallback((position: number) => {
        const track = headTrackRef.current;
        const content = contentRef.current;
        if (!track.length || !content) return;

        // 高亮推进到的位置：最后一个已经开唱的片段
        let head = 0;
        for (const seg of track) {
            if (!(position > seg.time)) break;
            head = seg.left + seg.width * spanProgress(seg.time, seg.end, position);
        }
        const scroll = scrollRef.current;
        const offset = Math.round(
            Math.min(Math.max(head - scroll.containerWidth * 0.5, 0), scroll.overflow),
        );
        if (offset !== scroll.offset) {
            scroll.offset = offset;
            content.style.transform = offset ? `translateX(${-offset}px)` : '';
        }
    }, []);

    useLyricKaraoke(
        containerRef,
        [
            currentLrc,
            romanization,
            nextLineTime,
            textWidth,
            containerWidth,
            resolvedFontSize,
            fontFamily,
        ],
        followHighlight,
    );

    // 缓存 style 对象避免每次渲染重建
    const contentStyle = useMemo(
        () => ({
            color: fontColor ?? '#ffffff',
            WebkitTextStrokeColor: strokeColor,
            fontSize: resolvedFontSize,
            fontFamily,
            left: left ?? undefined,
            transition: enableTransition ? `left ${SCROLL_TRANSITION_MS}ms linear` : 'none',
            position: (left != null ? 'relative' : undefined) as 'relative' | undefined,
        }),
        [fontColor, strokeColor, resolvedFontSize, fontFamily, left, enableTransition],
    );

    const needsScroll = textWidth > containerWidth;

    // 翻译行与音译行共用
    const translationStyle = useMemo(
        () => ({
            color: fontColor ?? '#ffffff',
            WebkitTextStrokeColor: strokeColor,
            fontSize: Math.round(resolvedFontSize * TRANSLATION_FONT_SCALE),
            fontFamily,
        }),
        [fontColor, strokeColor, resolvedFontSize, fontFamily],
    );

    return (
        <div
            ref={containerRef}
            className={cn('lyric-text', needsScroll && 'is-scrollable')}
            style={karaokeColors}
        >
            {romanization && (
                <div className="lyric-text__romanization" style={translationStyle}>
                    {romanizationSegments ? (
                        <KaraokeText
                            segments={romanizationSegments}
                            lineEnd={currentLrc?.end}
                            nextLineTime={nextLineTime}
                            segClassName={SEG_CLASS}
                            withTextAttr
                        />
                    ) : (
                        romanization
                    )}
                </div>
            )}
            <div ref={contentRef} className="lyric-text__content" style={contentStyle}>
                {lrcSegments ? (
                    <KaraokeText
                        segments={lrcSegments}
                        lineEnd={currentLrc?.end}
                        nextLineTime={nextLineTime}
                        segClassName={SEG_CLASS}
                        withTextAttr
                    />
                ) : (
                    displayText
                )}
            </div>
            {translation && (
                <div className="lyric-text__translation" style={translationStyle}>
                    {translation}
                </div>
            )}
        </div>
    );
}

/**
 * 双行：当前句与下一句交替占据上行（左对齐）和下行（右对齐），
 * 每推进一句两行互换角色（见 resolveDoubleLineSlot）；过长时省略，不显示翻译和音译。
 */
function DoubleLineLyric() {
    const { t } = useTranslation();
    const currentMusic = useAppStatePartial('musicItem');
    const currentLrc = useAppStatePartial('currentLrc');
    const nextLrc = useAppStatePartial('nextLrc');

    const [fontData] = useConfigValue('lyric.fontData');
    const [fontSize] = useConfigValue('lyric.fontSize');
    const [fontColor] = useConfigValue('lyric.fontColor');
    const strokeColor = useStrokeColor();

    const lineStyle = useMemo(
        () => ({
            color: fontColor ?? '#ffffff',
            WebkitTextStrokeColor: strokeColor,
            fontSize: Math.round((fontSize ?? 54) * DOUBLE_LINE_FONT_SCALE),
            fontFamily: fontData?.family || undefined,
        }),
        [fontColor, strokeColor, fontSize, fontData],
    );

    const isStateReady = currentMusic !== undefined;
    const currentText = !isStateReady
        ? ''
        : (currentLrc?.lrc ??
          (currentMusic
              ? `${currentMusic.title} - ${currentMusic.artist ?? ''}`
              : t('lyric.no_lyric')));
    const nextText = nextLrc?.lrc ?? '';

    const slotRef = useRef<IDoubleLineSlot | null>(null);
    slotRef.current = resolveDoubleLineSlot(slotRef.current, currentLrc?.index, nextLrc?.index);
    const currentOnTop = slotRef.current.currentOnTop;

    // 当前句有逐字片段时逐字高亮；下一句始终整行显示
    const lrcSegments = pickSegments(currentLrc?.lrcSegments);
    const nextLineTime = getNextLineTime(currentLrc, nextLrc);
    const karaokeColors = useKaraokeColors(fontColor ?? '#ffffff');
    const containerRef = useRef<HTMLDivElement>(null);
    useLyricKaraoke(containerRef, [currentLrc, nextLineTime, currentOnTop]);

    const currentContent = lrcSegments ? (
        <KaraokeText
            segments={lrcSegments}
            lineEnd={currentLrc?.end}
            nextLineTime={nextLineTime}
            segClassName={SEG_CLASS}
            withTextAttr
        />
    ) : (
        currentText
    );

    return (
        <div ref={containerRef} className="lyric-text lyric-text--double" style={karaokeColors}>
            <div className={cn('lyric-text__line', currentOnTop && 'is-current')} style={lineStyle}>
                {currentOnTop ? currentContent : nextText}
            </div>
            <div
                className={cn(
                    'lyric-text__line',
                    'lyric-text__line--end',
                    !currentOnTop && 'is-current',
                )}
                style={lineStyle}
            >
                {currentOnTop ? nextText : currentContent}
            </div>
        </div>
    );
}
