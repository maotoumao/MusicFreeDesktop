import { useLayoutEffect, useRef } from 'react';

interface IScrollAnchorOptions {
    data: IMusic.IMusicItemBase[];
    rowHeight: number;
    /** 表格外层元素 */
    container: HTMLElement | null;
    scrollParent: HTMLElement | undefined;
    /** 不传则不处理；变化时（换了排序或搜索词）也不处理 */
    anchorKey: string | undefined;
}

/** 同一首歌可能有两个本地文件，优先按路径区分 */
const keyOf = (item: IMusic.IMusicItemBase) =>
    (item as IMusic.IMusicItem).localPath ?? `${item.platform}|${item.id}`;

/**
 * 在可见区域上方增删行时同步调整滚动位置，让正在看的行留在原处。
 * 停在列表顶部时不调整，新行直接出现。
 */
export function useScrollAnchor({
    data,
    rowHeight,
    container,
    scrollParent,
    anchorKey,
}: IScrollAnchorOptions) {
    const previousRef = useRef({ data, anchorKey });

    useLayoutEffect(() => {
        const previous = previousRef.current;
        previousRef.current = { data, anchorKey };
        if (
            anchorKey === undefined ||
            previous.anchorKey !== anchorKey ||
            previous.data === data ||
            !scrollParent ||
            !container
        ) {
            return;
        }

        const headerHeight = container.querySelector('thead')?.offsetHeight ?? 0;
        const scrolled =
            scrollParent.getBoundingClientRect().top -
            container.getBoundingClientRect().top -
            headerHeight;
        if (scrolled < rowHeight) return;
        /** 第一个完整可见的行 */
        const firstVisible = Math.ceil(scrolled / rowHeight);

        const indexes = new Map(data.map((item, index) => [keyOf(item), index]));
        for (let i = firstVisible; i < previous.data.length; i++) {
            const index = indexes.get(keyOf(previous.data[i]));
            if (index === undefined) continue;
            if (index === i) return;
            // 虚拟列表此时还没更新高度，先撑开，否则滚动位置会被截断
            container.style.minHeight = `${headerHeight + data.length * rowHeight}px`;
            scrollParent.scrollTop += (index - i) * rowHeight;
            requestAnimationFrame(() => container.style.removeProperty('min-height'));
            return;
        }
    }, [data, anchorKey, rowHeight, container, scrollParent]);
}
