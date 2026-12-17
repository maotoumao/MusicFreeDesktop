import { useCallback, useRef, type MouseEvent, type ReactNode } from 'react';
import {
    DndContext,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';

/** 按下后移动超过这个距离才算拖动，普通点击和轻微手抖不会触发 */
const DRAG_ACTIVATION_DISTANCE = 8;
const MODIFIERS = [restrictToVerticalAxis, restrictToParentElement];

interface SortableGroupProps {
    className: string;
    /** 组内可拖动项的 id，按当前顺序（固定项不放进来） */
    ids: string[];
    /** 拖动完成后的新顺序 */
    onReorder: (ids: string[]) => void;
    children: ReactNode;
}

/**
 * SortableGroup — 侧栏的一组歌单，组内可拖动排序（只在组内，不跨组）
 *
 * 项本身用 useSortable 注册（见 LocalPlaylistNavItem / StarredPlaylistNavItem）。
 * 拖动松手时指针还在被拖的项上，会补发一次 click：这里在捕获阶段吞掉它，避免松手后跳转。
 */
export default function SortableGroup({ className, ids, onReorder, children }: SortableGroupProps) {
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: { distance: DRAG_ACTIVATION_DISTANCE },
        }),
    );
    const suppressClickRef = useRef(false);

    const endDrag = useCallback(() => {
        // click 紧跟在 pointerup 之后同步派发，下一个任务再解除
        setTimeout(() => {
            suppressClickRef.current = false;
        });
    }, []);

    const handleDragStart = useCallback(() => {
        suppressClickRef.current = true;
    }, []);

    const handleDragEnd = useCallback(
        ({ active, over }: DragEndEvent) => {
            endDrag();
            if (!over || active.id === over.id) return;
            const from = ids.indexOf(String(active.id));
            const to = ids.indexOf(String(over.id));
            if (from === -1 || to === -1) return;
            onReorder(arrayMove(ids, from, to));
        },
        [ids, onReorder, endDrag],
    );

    const handleClickCapture = useCallback((e: MouseEvent) => {
        if (!suppressClickRef.current) return;
        e.preventDefault();
        e.stopPropagation();
    }, []);

    return (
        <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={MODIFIERS}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={endDrag}
        >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <div className={className} onClickCapture={handleClickCapture}>
                    {children}
                </div>
            </SortableContext>
        </DndContext>
    );
}
