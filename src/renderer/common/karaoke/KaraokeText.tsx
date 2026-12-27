// ============================================================================
// KaraokeText — 逐字歌词的片段渲染 + 逐帧驱动
// ============================================================================
//
// 主窗口歌词面板与桌面歌词窗共用：
//   - <KaraokeText> 把一行的片段渲染成一串 <span>，起止时间写在 data 属性上；
//   - useKaraoke() 在片段变化后重新收集元素，播放中用 requestAnimationFrame 逐帧绘制。
// 擦色的具体样式由各窗口自己的 SCSS 根据 --karaoke-progress 实现。

import {
    memo,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    type DependencyList,
    type RefObject,
} from 'react';
import type { IParsedLrcSegment } from '@common/lyricParser';
import { KaraokePainter } from './painter';
import { resolveSegmentSpans } from '@common/karaokeTiming';

interface KaraokeTextProps {
    /** 这一行的片段（先经 pickSegments 检查） */
    segments: IParsedLrcSegment[];
    /** 所在行的结束时间（秒），未知不传 */
    lineEnd?: number;
    /** 下一行的开始时间（秒），未知不传 */
    nextLineTime?: number;
    /** 片段元素的类名，各窗口用自己的 BEM 元素名 */
    segClassName: string;
    /**
     * 把文字再写一份到 data-text，供需要叠一层文字的样式（桌面歌词窗）使用。
     * 这类样式要保留片段首尾的空格（white-space: pre），所以顺带把换行折成空格，免得片段被撑成多行
     */
    withTextAttr?: boolean;
}

export const KaraokeText = memo(function KaraokeText({
    segments,
    lineEnd,
    nextLineTime,
    segClassName,
    withTextAttr,
}: KaraokeTextProps) {
    const spans = useMemo(
        () => resolveSegmentSpans(segments, lineEnd, nextLineTime),
        [segments, lineEnd, nextLineTime],
    );

    return (
        <>
            {segments.map((segment, i) => {
                const text = withTextAttr ? segment.text.replace(/[\r\n]+/g, ' ') : segment.text;
                return (
                    <span
                        key={i}
                        className={segClassName}
                        data-karaoke-time={spans[i].time}
                        data-karaoke-end={spans[i].end}
                        data-text={withTextAttr ? text : undefined}
                    >
                        {text}
                    </span>
                );
            })}
        </>
    );
});

interface IUseKaraokeOptions {
    /** 当前歌词位置（秒），每帧调用一次 */
    getPosition: () => number;
    /** 是否正在播放；为 false 时只在片段变化或手动 repaint 时画一帧 */
    running: boolean;
    /** 每画完一帧后调用（例如跟随高亮位置滚动） */
    onPaint?: (position: number) => void;
}

/**
 * 驱动 rootRef 下的逐字片段。
 * deps 变化（换行、开关切换等）后重新收集元素并立即画一帧；
 * 只有正在播放且确有片段时才启动 requestAnimationFrame，页面不可见时浏览器会自动停掉它。
 * 每帧只写 CSS 变量 / class，不触发 React 重渲染。
 *
 * @returns repaint —— 立即按当前位置重画一帧（暂停时拖动进度等场景）
 */
export function useKaraoke(
    rootRef: RefObject<ParentNode | null>,
    options: IUseKaraokeOptions,
    deps: DependencyList,
): () => void {
    const painterRef = useRef<KaraokePainter | null>(null);
    painterRef.current ??= new KaraokePainter();
    const painter = painterRef.current;

    const optionsRef = useRef(options);
    optionsRef.current = options;

    const repaint = useCallback(() => {
        const position = optionsRef.current.getPosition();
        painter.paint(position);
        optionsRef.current.onPaint?.(position);
    }, [painter]);

    useLayoutEffect(() => {
        painter.bind(rootRef.current);
        repaint();
    }, deps);

    useEffect(() => {
        if (!options.running || painter.isEmpty) return;

        let frame = requestAnimationFrame(function tick() {
            try {
                repaint();
            } catch {
                // 绘制出错就停在当前画面，不逐帧重复报错
                return;
            }
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [options.running, ...deps]);

    // 卸载时放掉对元素的引用
    useEffect(() => () => painter.bind(null), [painter]);

    return repaint;
}
