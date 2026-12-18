// ============================================================================
// FullscreenPlayer — 全屏播放详情页
// ============================================================================

import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, MoreHorizontal, Languages, TextCursorInput } from 'lucide-react';
import { DesktopLyric, Romanization } from '@renderer/common/icons';
import { useAtomValue, useStore } from 'jotai/react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import { transition as motionTransition } from '@common/motionTokens';
import { useCurrentMusic, useLyric } from '@renderer/mainWindow/core/trackPlayer/hooks';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import { syncKV } from '@renderer/common/kvStore';
import defaultCover from '@assets/imgs/album-cover.jpg';
import { fullscreenPlayerOpenAtom, closeFullscreenPlayer } from './fullscreenPlayerState';
import LyricPanel from './LyricPanel';
import LyricSettingsPopover from './LyricSettingsPopover';
import PlaybackControls from './PlaybackControls';
import PanelTabs, { PANEL_IDS, type PanelTab } from './PanelTabs';
import CommentPanel from './CommentPanel';
import { useCommentPluginHash } from './useMusicComments';
import { modalStackAtom } from '../../ui/Modal/modalManager';
import { contextMenuAtom } from '../../ui/ContextMenu/contextMenuManager';
import { WindowControls } from '../WindowControls';
import './index.scss';
import './lyricKaraoke.scss';
import './panelLayout.scss';

// ─── 动画配置 ───

const overlayVariants = {
    hidden: { y: '100%', opacity: 0 },
    visible: { y: 0, opacity: 1 },
};

// ─── 平台差异：Header 与窗口按钮对齐（见 main/core/windowChrome.ts） ───

const PLATFORM = window.globalContext.platform;
/** macOS 收起按钮放右上（左上是红绿灯）；Linux 与系统按钮同一水平线；Windows 不变 */
const HEADER_PLATFORM_CLASS =
    PLATFORM === 'darwin'
        ? 'l-fullscreen-player__header--mac'
        : PLATFORM === 'linux'
          ? 'l-fullscreen-player__header--linux'
          : undefined;
/** 非 Windows 的收起图标缩小一档，与原生窗口按钮的分量相称 */
const COLLAPSE_ICON_SIZE = PLATFORM === 'win32' ? 32 : 28;

/**
 * FullscreenPlayer — 布局组件
 *
 * 全屏覆盖层，展示当前播放歌曲的封面、歌词。
 * 从底部滑入，Escape 或点击 Header 返回按钮关闭。
 */
const FullscreenPlayer = memo(function FullscreenPlayer() {
    const open = useAtomValue(fullscreenPlayerOpenAtom);
    const currentMusic = useCurrentMusic();
    const { t } = useTranslation();

    // 歌词设置状态
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [fontScale, setFontScale] = useState(() => syncKV.get('player.lyricFontScale') ?? 1);
    const [showTranslation, setShowTranslation] = useState(
        () => syncKV.get('player.showLyricTranslation') ?? true,
    );
    const [showRomanization, setShowRomanization] = useState(
        () => syncKV.get('player.showLyricRomanization') ?? false,
    );
    const [isSelectable, setIsSelectable] = useState(false);

    // 右栏标签：每次打开都先显示歌词；评论标签首次打开后保持挂载，切回来时保留已加载的内容
    const [tab, setTab] = useState<PanelTab>('lyric');
    const [commentsMounted, setCommentsMounted] = useState(false);
    const commentPluginHash = useCommentPluginHash(currentMusic?.platform);
    const commentsAvailable = !!currentMusic && !!commentPluginHash;
    const activeTab: PanelTab = commentsAvailable ? tab : 'lyric';

    // 换到不支持评论的歌（或插件被停用、更新后失去能力）时退回歌词，之后不自动跳回评论
    useEffect(() => {
        if (!commentsAvailable) setTab('lyric');
    }, [commentsAvailable]);

    const handleTabChange = useCallback((next: PanelTab) => {
        setTab(next);
        setSettingsOpen(false);
        if (next === 'comment') setCommentsMounted(true);
    }, []);

    // Escape 一次只关一层：上面还有弹窗、右键菜单时交给它们；歌词设置开着时先关设置。
    // 捕获阶段监听，才能在右键菜单（document 上监听）关掉自己之前看到它还开着
    const settingsOpenRef = useRef(settingsOpen);
    settingsOpenRef.current = settingsOpen;
    const store = useStore();
    useEffect(() => {
        if (!open) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return;
            if (store.get(modalStackAtom).length || store.get(contextMenuAtom)) return;
            if (settingsOpenRef.current) {
                setSettingsOpen(false);
                return;
            }
            closeFullscreenPlayer();
        };
        window.addEventListener('keydown', handler, true);
        return () => window.removeEventListener('keydown', handler, true);
    }, [open, store]);

    // 关闭时收起设置面板，标签回到歌词
    useEffect(() => {
        if (!open) {
            setSettingsOpen(false);
            setIsSelectable(false);
            setTab('lyric');
            setCommentsMounted(false);
        }
    }, [open]);

    /** 字号缩放变化 — 持久化到 SyncKV */
    const handleFontScaleChange = useCallback((scale: number) => {
        setFontScale(scale);
        syncKV.set('player.lyricFontScale', scale);
    }, []);

    /** 翻译开关变化 — 持久化到 SyncKV */
    const handleShowTranslationChange = useCallback((show: boolean) => {
        setShowTranslation(show);
        syncKV.set('player.showLyricTranslation', show);
    }, []);

    /** 音译开关变化 — 持久化到 SyncKV */
    const handleShowRomanizationChange = useCallback((show: boolean) => {
        setShowRomanization(show);
        syncKV.set('player.showLyricRomanization', show);
    }, []);

    /** 关闭设置面板 */
    const handleSettingsClose = useCallback(() => {
        setSettingsOpen(false);
    }, []);

    const settingsTriggerRef = useRef<HTMLButtonElement>(null);

    const artworkSrc = currentMusic?.artwork;

    // 歌词状态（翻译 / 音译可用性）
    const lyricState = useLyric();
    const hasTranslation = lyricState?.parser?.hasTranslation ?? false;
    const hasRomanization = lyricState?.parser?.hasRomanization ?? false;

    // 桌面歌词状态
    const [desktopLyricEnabled, setDesktopLyricEnabled] = useConfigValue(
        'lyric.enableDesktopLyric',
    );

    const handleDesktopLyricToggle = useCallback(() => {
        setDesktopLyricEnabled(!desktopLyricEnabled);
    }, [desktopLyricEnabled, setDesktopLyricEnabled]);

    const handleTranslationToggle = useCallback(() => {
        handleShowTranslationChange(!showTranslation);
    }, [showTranslation, handleShowTranslationChange]);

    const handleRomanizationToggle = useCallback(() => {
        handleShowRomanizationChange(!showRomanization);
    }, [showRomanization, handleShowRomanizationChange]);

    const handleSelectableToggle = useCallback(() => {
        setIsSelectable((prev) => !prev);
    }, []);

    return createPortal(
        <AnimatePresence>
            {open && (
                <motion.div
                    className="l-fullscreen-player"
                    variants={overlayVariants}
                    initial="hidden"
                    animate="visible"
                    exit="hidden"
                    transition={motionTransition.slow}
                >
                    {/* ── 动态模糊背景 ── */}
                    <div className="l-fullscreen-player__bg">
                        {artworkSrc && (
                            <img
                                className="l-fullscreen-player__bg-img"
                                src={artworkSrc}
                                alt=""
                                draggable={false}
                            />
                        )}
                        <div className="l-fullscreen-player__bg-overlay" />
                    </div>

                    {/* ── Header ── */}
                    <div className={cn('l-fullscreen-player__header', HEADER_PLATFORM_CLASS)}>
                        <button
                            type="button"
                            className="l-fullscreen-player__close-btn"
                            onClick={closeFullscreenPlayer}
                            title={t('common.collapse')}
                            aria-label={t('playback.collapse_player_detail')}
                        >
                            <ChevronDown size={COLLAPSE_ICON_SIZE} />
                        </button>
                        <WindowControls />
                    </div>

                    {/* ── Body — 左封面 + 右歌词 ── */}
                    <div className="l-fullscreen-player__body">
                        {/* 左: 封面 */}
                        <div className="l-fullscreen-player__artwork-wrapper">
                            <div className="l-fullscreen-player__artwork">
                                <img
                                    className="l-fullscreen-player__artwork-img"
                                    src={artworkSrc || defaultCover}
                                    alt={currentMusic?.title ?? ''}
                                    draggable={false}
                                    onError={(e) => {
                                        const img = e.target as HTMLImageElement;
                                        if (!img.src.endsWith(defaultCover)) {
                                            img.src = defaultCover;
                                        }
                                    }}
                                />
                            </div>

                            {/* 播放控制面板 */}
                            <PlaybackControls />
                        </div>

                        {/* 右: 歌词区域 */}
                        <div className="l-fullscreen-player__right">
                            {/* 歌曲信息 */}
                            <div className="l-fullscreen-player__song-info">
                                <h2 className="l-fullscreen-player__song-title">
                                    {currentMusic?.title ?? t('playback.not_playing')}
                                </h2>
                                <p className="l-fullscreen-player__song-artist">
                                    {currentMusic?.artist && (
                                        <>
                                            {currentMusic.artist}
                                            {currentMusic.album && (
                                                <>
                                                    <span className="l-fullscreen-player__dot">
                                                        •
                                                    </span>
                                                    {currentMusic.album}
                                                </>
                                            )}
                                        </>
                                    )}
                                </p>
                            </div>

                            <PanelTabs
                                active={activeTab}
                                commentsAvailable={commentsAvailable}
                                onChange={handleTabChange}
                            />

                            {/* 歌词 / 评论 */}
                            <div className="l-fullscreen-player__lyric-container">
                                {activeTab === 'lyric' && (
                                    <div
                                        id={PANEL_IDS.lyric.panel}
                                        role="tabpanel"
                                        aria-labelledby={PANEL_IDS.lyric.tab}
                                        className="l-fullscreen-player__tabpanel"
                                    >
                                        <LyricPanel
                                            fontScale={fontScale}
                                            showTranslation={showTranslation}
                                            showRomanization={showRomanization}
                                            isSelectable={isSelectable}
                                        />
                                    </div>
                                )}
                                {commentsMounted && currentMusic && commentPluginHash && (
                                    <CommentPanel
                                        music={currentMusic}
                                        pluginHash={commentPluginHash}
                                        active={activeTab === 'comment'}
                                        panelId={PANEL_IDS.comment.panel}
                                        tabId={PANEL_IDS.comment.tab}
                                    />
                                )}

                                {/* 右下角工具栏：选择 / 翻译 / 音译 / 桌面歌词 / 设置（只属于歌词） */}
                                <div
                                    className="l-fullscreen-player__settings-anchor"
                                    hidden={activeTab !== 'lyric'}
                                >
                                    <button
                                        className={cn(
                                            'l-fullscreen-player__tool-btn',
                                            isSelectable && 'is-active',
                                        )}
                                        type="button"
                                        title={t('lyric.select_mode')}
                                        aria-label={t('lyric.select_mode')}
                                        aria-pressed={isSelectable}
                                        onClick={handleSelectableToggle}
                                    >
                                        <TextCursorInput size={16} />
                                    </button>
                                    <button
                                        className={cn(
                                            'l-fullscreen-player__tool-btn',
                                            showTranslation && hasTranslation && 'is-active',
                                            !hasTranslation && 'is-disabled',
                                        )}
                                        type="button"
                                        title={
                                            !hasTranslation
                                                ? t('lyric.no_translation')
                                                : showTranslation
                                                  ? t('lyric.hide_translation')
                                                  : t('lyric.show_translation')
                                        }
                                        aria-label={t('lyric.translation')}
                                        aria-pressed={showTranslation && hasTranslation}
                                        disabled={!hasTranslation}
                                        onClick={handleTranslationToggle}
                                    >
                                        <Languages size={16} />
                                    </button>
                                    <button
                                        className={cn(
                                            'l-fullscreen-player__tool-btn',
                                            showRomanization && hasRomanization && 'is-active',
                                            !hasRomanization && 'is-disabled',
                                        )}
                                        type="button"
                                        title={
                                            !hasRomanization
                                                ? t('lyric.no_romanization')
                                                : showRomanization
                                                  ? t('lyric.hide_romanization')
                                                  : t('lyric.show_romanization')
                                        }
                                        aria-label={t('lyric.romanization')}
                                        aria-pressed={showRomanization && hasRomanization}
                                        disabled={!hasRomanization}
                                        onClick={handleRomanizationToggle}
                                    >
                                        <Romanization size={16} />
                                    </button>
                                    <button
                                        className={cn(
                                            'l-fullscreen-player__tool-btn',
                                            desktopLyricEnabled && 'is-active',
                                        )}
                                        type="button"
                                        title={
                                            desktopLyricEnabled
                                                ? t('lyric.close_desktop')
                                                : t('lyric.open_desktop')
                                        }
                                        aria-label={t('playback.desktop_lyric')}
                                        aria-pressed={!!desktopLyricEnabled}
                                        onClick={handleDesktopLyricToggle}
                                    >
                                        <DesktopLyric size={16} />
                                    </button>
                                    <button
                                        ref={settingsTriggerRef}
                                        type="button"
                                        className={cn(
                                            'l-fullscreen-player__settings-trigger',
                                            settingsOpen && 'is-active',
                                        )}
                                        onClick={() => setSettingsOpen((prev) => !prev)}
                                        title={t('lyric.settings')}
                                        aria-label={t('lyric.settings')}
                                    >
                                        <MoreHorizontal size={16} />
                                    </button>

                                    <LyricSettingsPopover
                                        open={settingsOpen}
                                        onClose={handleSettingsClose}
                                        triggerRef={settingsTriggerRef}
                                        fontScale={fontScale}
                                        onFontScaleChange={handleFontScaleChange}
                                    />
                                </div>
                            </div>
                        </div>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>,
        document.body,
    );
});

export default FullscreenPlayer;
