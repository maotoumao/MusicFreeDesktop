// ============================================================================
// PlaybackControls — 播放详情页底栏
// ============================================================================
//
// 与主界面底部播放栏（PlayerBar）同一套排布，只放大尺寸、去掉背景：
//   顶部：通栏进度条
//   左区：收藏 · 下载 · 加到歌单 ┃ 时间（主界面这里是封面和歌名，详情页上方已有，换成加到歌单）
//   中区：桌面歌词 · 上一首 · 播放 · 下一首 · 循环
//   右区：音效 · 音质 · 倍速 · 音量 ┃ 播放队列
// 音效、音质、倍速、音量直接复用主界面底栏的气泡组件，里外行为一致。
// FullscreenProgressBar 独立 memo 子组件，隔离 useProgress 高频更新。

import { memo, useEffect } from 'react';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { SkipBack, SkipForward, Play, Pause, FolderPlus, ListMusic } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DesktopLyric } from '@renderer/common/icons';
import { cn } from '@common/cn';
import { PlayerState } from '@common/constant';
import formatDuration from '@common/formatDuration';
import trackPlayer from '@renderer/mainWindow/core/trackPlayer';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import {
    useCurrentMusic,
    usePlayerState,
    useRepeatMode,
    useProgress,
} from '@renderer/mainWindow/core/trackPlayer/hooks';
import { REPEAT_MODE_MAP } from '@renderer/common/repeatModeMap';
import { useProgressDrag } from '@renderer/mainWindow/hooks/useProgressDrag';
import { FavoriteButton } from '../../business/FavoriteButton';
import { DownloadButton } from '../../business/DownloadButton';
import { ProgressBar } from '../../ui/ProgressBar';
import { showModal } from '../../ui/Modal/modalManager';
import { toggleQueueDrawer } from '../QueueDrawer/queueDrawerState';
import AudioEffectPopover from '../PlayerBar/AudioEffectPopover';
import QualityPopover from '../PlayerBar/QualityPopover';
import SpeedPopover from '../PlayerBar/SpeedPopover';
import VolumePopover from '../PlayerBar/VolumePopover';

// 拖动进度条时拖到的时间（不拖时为 null），左区时间拖动中显示它
const dragTimeAtom = atom(null as number | null);

// ─── FullscreenProgressBar — 隔离高频 progressAtom 更新 ───

const FullscreenProgressBar = memo(function FullscreenProgressBar() {
    const { t } = useTranslation();
    const progress = useProgress();
    const {
        displayValue,
        displayTime,
        keyboardStep,
        keyboardLargeStep,
        valueText,
        handleChange,
        handleDragStart,
        handleDragEnd,
    } = useProgressDrag(progress);
    const setDragTime = useSetAtom(dragTimeAtom);
    const dragTime = displayTime === progress.currentTime ? null : displayTime;
    useEffect(() => setDragTime(dragTime), [dragTime, setDragTime]);
    useEffect(() => () => setDragTime(null), [setDragTime]);

    return (
        <ProgressBar
            className="l-fullscreen-player__bar-progress"
            value={displayValue}
            variant="slim"
            interactive
            aria-label={t('playback.progress')}
            step={keyboardStep}
            largeStep={keyboardLargeStep}
            valueText={valueText}
            onChange={handleChange}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
        />
    );
});

// ─── FullscreenTime — 当前时间 / 总时长，同样隔离高频更新 ───

const FullscreenTime = memo(function FullscreenTime() {
    const dragTime = useAtomValue(dragTimeAtom);
    const { currentTime, duration } = useProgress();
    return (
        <span className="l-player-bar__time">
            {formatDuration(dragTime ?? currentTime)} / {formatDuration(duration)}
        </span>
    );
});

// ─── PlaybackControls ───

const PlaybackControls = memo(function PlaybackControls() {
    const { t } = useTranslation();
    const currentMusic = useCurrentMusic();
    const playerState = usePlayerState();
    const repeatMode = useRepeatMode();
    const [desktopLyricEnabled, setDesktopLyricEnabled] = useConfigValue(
        'lyric.enableDesktopLyric',
    );

    const isPlaying = playerState === PlayerState.Playing;
    const { Icon: RepeatIcon, tipKey: repeatTipKey } = REPEAT_MODE_MAP[repeatMode];
    const desktopLyricTitle = desktopLyricEnabled
        ? t('lyric.close_desktop')
        : t('lyric.open_desktop');

    return (
        <div className="l-fullscreen-player__bar">
            <FullscreenProgressBar />

            <div className="l-fullscreen-player__bar-row">
                {/* 左区：这首歌的操作 */}
                <div className="l-fullscreen-player__bar-left">
                    {currentMusic && (
                        <>
                            <FavoriteButton musicItem={currentMusic} size="md" />
                            <DownloadButton musicItem={currentMusic} size="md" />
                            <button
                                className="l-player-bar__ctrl-btn"
                                type="button"
                                title={t('playlist.add_to_sheet_menu')}
                                aria-label={t('playlist.add_to_sheet_menu')}
                                onClick={() =>
                                    showModal('AddMusicToPlaylistModal', {
                                        musicItems: [currentMusic],
                                    })
                                }
                            >
                                <FolderPlus size={15} />
                            </button>
                            <div className="l-player-bar__divider" />
                            <FullscreenTime />
                        </>
                    )}
                </div>

                {/* 中区：播放控制，与主界面底栏同序 */}
                <div className="l-fullscreen-player__bar-center">
                    <button
                        className={cn('l-player-bar__ctrl-btn', desktopLyricEnabled && 'is-active')}
                        type="button"
                        title={desktopLyricTitle}
                        aria-label={t('playback.desktop_lyric')}
                        aria-pressed={!!desktopLyricEnabled}
                        onClick={() => setDesktopLyricEnabled(!desktopLyricEnabled)}
                    >
                        <DesktopLyric size={15} />
                    </button>
                    <button
                        className="l-fullscreen-player__ctrl-btn"
                        type="button"
                        title={t('playback.previous')}
                        aria-label={t('playback.previous')}
                        onClick={() => trackPlayer.skipToPrev()}
                    >
                        <SkipBack size={22} fill="currentColor" />
                    </button>
                    <button
                        className="l-fullscreen-player__ctrl-btn l-fullscreen-player__ctrl-btn--play"
                        type="button"
                        title={isPlaying ? t('playback.pause') : t('playback.play')}
                        aria-label={isPlaying ? t('playback.pause') : t('playback.play')}
                        onClick={() => trackPlayer.togglePlayPause()}
                    >
                        {isPlaying ? (
                            <Pause size={24} fill="currentColor" />
                        ) : (
                            // 播放三角形视觉居中补偿 2px
                            <Play size={24} fill="currentColor" style={{ marginLeft: 2 }} />
                        )}
                    </button>
                    <button
                        className="l-fullscreen-player__ctrl-btn"
                        type="button"
                        title={t('playback.next')}
                        aria-label={t('playback.next')}
                        onClick={() => trackPlayer.skipToNext()}
                    >
                        <SkipForward size={22} fill="currentColor" />
                    </button>
                    <button
                        className="l-player-bar__ctrl-btn"
                        type="button"
                        title={t(repeatTipKey)}
                        aria-label={t(repeatTipKey)}
                        onClick={() => trackPlayer.toggleRepeatMode()}
                    >
                        <RepeatIcon size={15} />
                    </button>
                </div>

                {/* 右区：声音与播放队列，与主界面底栏同序 */}
                <div className="l-fullscreen-player__bar-right">
                    <AudioEffectPopover owner="fullscreen" />
                    <QualityPopover />
                    <SpeedPopover />
                    <VolumePopover />
                    <div className="l-player-bar__divider l-player-bar__divider--tall" />
                    <button
                        className="l-player-bar__ctrl-btn"
                        data-click-outside-ignore
                        type="button"
                        title={t('playback.show_queue')}
                        aria-label={t('playback.show_queue')}
                        onClick={toggleQueueDrawer}
                    >
                        <ListMusic size={15} />
                    </button>
                </div>
            </div>
        </div>
    );
});

export default PlaybackControls;
