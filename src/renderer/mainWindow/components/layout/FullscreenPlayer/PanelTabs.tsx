// ============================================================================
// PanelTabs — 右栏「歌词 | 评论」标签
// ============================================================================
//
// 键盘：两个标签只占一个 Tab 停靠点，左右方向键在可用标签间移动并切换。
// 当前歌曲来源不支持评论时，评论标签置灰但仍可聚焦，悬停 / 读屏能知道原因。

import { memo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';

export type PanelTab = 'lyric' | 'comment';

export const PANEL_IDS = {
    lyric: { tab: 'fullscreen-player-tab-lyric', panel: 'fullscreen-player-panel-lyric' },
    comment: { tab: 'fullscreen-player-tab-comment', panel: 'fullscreen-player-panel-comment' },
} as const;

const TABS: PanelTab[] = ['lyric', 'comment'];

interface PanelTabsProps {
    active: PanelTab;
    commentsAvailable: boolean;
    onChange: (tab: PanelTab) => void;
}

const PanelTabs = memo(function PanelTabs({ active, commentsAvailable, onChange }: PanelTabsProps) {
    const { t } = useTranslation();
    const refs = useRef<Partial<Record<PanelTab, HTMLButtonElement | null>>>({});

    const isDisabled = (tab: PanelTab) => tab === 'comment' && !commentsAvailable;

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        // 带修饰键的方向键是切歌等全局快捷键，不拦
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
        e.preventDefault();
        const step = e.key === 'ArrowRight' ? 1 : -1;
        // 从当前聚焦的标签算下一个（置灰的标签能聚焦但不会成为选中项）
        const focused = TABS.findIndex((tab) => refs.current[tab] === e.target);
        const index = focused >= 0 ? focused : TABS.indexOf(active);
        const next = TABS[(index + step + TABS.length) % TABS.length];
        refs.current[next]?.focus();
        if (!isDisabled(next)) onChange(next);
    };

    return (
        <div
            className="l-fullscreen-player__tabs"
            role="tablist"
            aria-orientation="horizontal"
            onKeyDown={handleKeyDown}
        >
            {TABS.map((tab) => {
                const selected = tab === active;
                const disabled = isDisabled(tab);
                return (
                    <button
                        key={tab}
                        ref={(el) => {
                            refs.current[tab] = el;
                        }}
                        id={PANEL_IDS[tab].tab}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={PANEL_IDS[tab].panel}
                        aria-disabled={disabled || undefined}
                        aria-description={disabled ? t('comment.unsupported') : undefined}
                        tabIndex={selected ? 0 : -1}
                        title={disabled ? t('comment.unsupported') : undefined}
                        className={cn(
                            'l-fullscreen-player__tab',
                            selected && 'is-active',
                            disabled && 'is-disabled',
                        )}
                        onClick={() => {
                            if (!disabled && !selected) onChange(tab);
                        }}
                    >
                        {tab === 'lyric' ? t('plugin.method_get_lyric') : t('comment.title')}
                    </button>
                );
            })}
        </div>
    );
});

export default PanelTabs;
