// ============================================================================
// LyricPopover — 歌词按钮与快捷开关气泡（底部播放栏、播放详情页共用）
// ============================================================================
//
// 点按钮直接开关桌面歌词。支持任务栏歌词的系统上，hover 按钮再弹出气泡，
// 可以分别开关桌面歌词、任务栏歌词，或跳到歌词设置；其他系统只有按钮。

import { useCallback, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { cn } from '@common/cn';
import { DesktopLyric } from '@renderer/common/icons';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import { RoutePaths } from '@renderer/mainWindow/routes';
import { closeFullscreenPlayer } from '../FullscreenPlayer/fullscreenPlayerState';
import { Toggle } from '../../ui/Toggle';

/**
 * LyricPopover
 *
 * - 任意一种歌词开着，按钮就高亮
 * - hover 延迟 120ms 打开 / 200ms 关闭，与音量、倍速气泡一致
 */
const LyricPopover = memo(function LyricPopover() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [desktopEnabled, setDesktopEnabled] = useConfigValue('lyric.enableDesktopLyric');
    const [taskbarEnabled, setTaskbarEnabled] = useConfigValue('lyric.enableTaskbarLyric');
    const hasTaskbarLyric = window.globalContext.isTaskbarLyricSupported;

    const popoverRef = useRef<HTMLDivElement>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const show = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            popoverRef.current?.classList.add('is-visible');
        }, 120);
    }, []);

    const hide = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            popoverRef.current?.classList.remove('is-visible');
        }, 200);
    }, []);

    const openSettings = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        popoverRef.current?.classList.remove('is-visible');
        // 气泡只是看不见，焦点留在里面的话再按 Enter 会重复跳转
        (document.activeElement as HTMLElement | null)?.blur();
        closeFullscreenPlayer();
        navigate(`/${RoutePaths.Setting}`, { state: { section: 'lyrics' } });
    }, [navigate]);

    const button = (
        <button
            className={cn(
                'l-player-bar__ctrl-btn',
                (desktopEnabled || (hasTaskbarLyric && taskbarEnabled)) && 'is-active',
            )}
            type="button"
            title={desktopEnabled ? t('lyric.close_desktop') : t('lyric.open_desktop')}
            aria-label={t('playback.desktop_lyric')}
            aria-pressed={!!desktopEnabled}
            onClick={() => setDesktopEnabled(!desktopEnabled)}
        >
            <DesktopLyric size={15} />
        </button>
    );

    if (!hasTaskbarLyric) return button;

    return (
        <div
            className="l-player-bar__popover-anchor l-player-bar__popover-anchor--no-ml"
            onMouseEnter={show}
            onMouseLeave={hide}
            onFocus={show}
            onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hide();
            }}
        >
            {button}

            {/* 气泡面板 */}
            <div ref={popoverRef} className="l-player-bar__popover l-player-bar__popover--lyric">
                <div className="l-player-bar__lyric-row">
                    <span>{t('playback.desktop_lyric')}</span>
                    <Toggle
                        checked={desktopEnabled ?? false}
                        onChange={setDesktopEnabled}
                        aria-label={t('playback.desktop_lyric')}
                    />
                </div>
                <div className="l-player-bar__lyric-row">
                    <span>{t('playback.taskbar_lyric')}</span>
                    <Toggle
                        checked={taskbarEnabled ?? false}
                        onChange={setTaskbarEnabled}
                        aria-label={t('playback.taskbar_lyric')}
                    />
                </div>
                <div className="l-player-bar__lyric-separator" />
                <button
                    type="button"
                    className="l-player-bar__lyric-row l-player-bar__lyric-row--link"
                    onClick={openSettings}
                >
                    <span>{t('lyric.settings')}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                </button>
            </div>
        </div>
    );
});

export default LyricPopover;
