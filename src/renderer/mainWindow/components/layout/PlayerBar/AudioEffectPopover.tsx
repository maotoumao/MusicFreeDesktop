// ============================================================================
// AudioEffectPopover — 「音效」按钮与快捷面板（底部播放栏、播放详情页共用）
// ============================================================================
//
// 面板先显示「均衡器」「音效」两行当前选择，点进去在同一个面板里换成选项列表，选完回到两行；
// 「音量提升」一行直接拖；最后一行「打开音效页」进音效页（在详情页里会先收起详情页）。
// 其余只切预设，不放曲线、均衡滑块、旋钮和导入导出。
// 引擎是懒加载的：点按钮时还没加载就先加载，就绪后再弹面板；不可用（或加载失败）直接进音效页，由页面解释。
// 面板从按钮上方弹出、右边与按钮对齐；Esc、点外面、Tab 移出面板都会关闭。

import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useAtomValue } from 'jotai/react';
import { useNavigate } from 'react-router';
import { Check, ChevronLeft, ChevronRight, Loader2, SlidersVertical } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import {
    useAudioEffectActive,
    useEffectEngine,
    useEffectPresets,
    useEffectSlot,
    useEqPresets,
    useEqualizer,
    type IAudioEffectPreset,
} from '@renderer/mainWindow/core/audioEffect/hooks';
import { presetLabel } from '@renderer/mainWindow/core/audioEffect/presetLabel';
import { VolumeBoostSlider } from '@renderer/mainWindow/components/business/VolumeBoostSlider';
import { RoutePaths } from '@renderer/mainWindow/routes';
import {
    closeFullscreenPlayer,
    fullscreenPlayerOpenAtom,
} from '../FullscreenPlayer/fullscreenPlayerState';
import {
    audioEffectPopoverOwnerAtom,
    setAudioEffectPopoverOpen,
    type AudioEffectPopoverOwner,
} from './audioEffectPopoverState';
import './audioEffectPopover.scss';

type PanelView = 'overview' | 'eq' | 'effect';

interface QuickOption {
    /** null = 自定义（均衡）/ 无（音效） */
    id: string | null;
    label: string;
}

interface AudioEffectPopoverProps {
    /** 按钮所在位置，用来区分两处面板的打开状态 */
    owner: AudioEffectPopoverOwner;
}

/**
 * 上下方向键在选项间移动焦点（带修饰键的是全局快捷键，不拦）；回车 / 空格选中。
 * 菜单语义：方向键只移焦点、不改选择；Tab 停在当前焦点项（roving tabindex 跟着焦点走）
 */
function moveOptionFocus(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const index = options.indexOf(document.activeElement as HTMLElement);
    const next =
        options[
            Math.max(0, Math.min(options.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))
        ];
    if (!next) return;
    for (const option of options) option.tabIndex = option === next ? 0 : -1;
    next.focus();
}

/** 选项列表：单选，选中项带对勾；打开时焦点落在选中项，Tab 只停一次 */
function OptionList({
    title,
    options,
    selectedId,
    onSelect,
    onBack,
}: {
    title: string;
    options: QuickOption[];
    selectedId: string | null;
    onSelect: (id: string | null) => void;
    onBack: () => void;
}) {
    const { t } = useTranslation();
    return (
        <>
            <div className="l-audio-effect-popover__list-header">
                <button
                    type="button"
                    className="l-audio-effect-popover__back"
                    aria-label={t('common.back')}
                    title={t('common.back')}
                    onClick={onBack}
                >
                    <ChevronLeft size={16} />
                </button>
                <span className="l-audio-effect-popover__list-title">{title}</span>
            </div>
            <div
                className="l-audio-effect-popover__list"
                role="menu"
                aria-label={title}
                onKeyDown={moveOptionFocus}
            >
                {options.map((option) => {
                    const checked = option.id === selectedId;
                    return (
                        <button
                            key={option.id ?? ''}
                            type="button"
                            role="menuitemradio"
                            aria-checked={checked}
                            tabIndex={checked ? 0 : -1}
                            data-autofocus={checked || undefined}
                            title={option.label}
                            className="l-audio-effect-popover__option"
                            onClick={() => onSelect(option.id)}
                        >
                            <span className="l-audio-effect-popover__check">
                                {checked && <Check size={14} />}
                            </span>
                            <span className="l-audio-effect-popover__option-label">
                                {option.label}
                            </span>
                        </button>
                    );
                })}
            </div>
        </>
    );
}

/** 面板内容：只在打开时挂载，关掉再开回到两行概览 */
function QuickPanelBody({ onOpenPage }: { onOpenPage: () => void }) {
    const { t } = useTranslation();
    const [view, setView] = useState<PanelView>('overview');
    const bodyRef = useRef<HTMLDivElement>(null);
    const eq = useEqualizer();
    const eqPresets = useEqPresets();
    const effect = useEffectSlot();
    const effectPresets = useEffectPresets();

    // 打开、换视图时把焦点放进面板，键盘用户不用再 Tab 进来
    useEffect(() => {
        const root = bodyRef.current;
        const target =
            root?.querySelector<HTMLElement>('[data-autofocus]') ??
            root?.querySelector<HTMLElement>('button');
        target?.focus();
    }, [view]);

    const toOptions = (presets: IAudioEffectPreset[], first: string): QuickOption[] => [
        { id: null, label: first },
        ...presets.map((p) => ({ id: p.id, label: presetLabel(t, p) })),
    ];
    const eqOptions = toOptions(eqPresets, t('audio_effect.custom'));
    const effectOptions = toOptions(effectPresets, t('audio_effect.none'));
    // 选中的预设已不在列表里（如音效包刚被删）时按自定义 / 无显示
    const eqSelected = eqOptions.find((o) => o.id === (eq.presetId ?? null)) ?? eqOptions[0];
    const effectSelected =
        effectOptions.find((o) => o.id === (effect.presetId ?? null)) ?? effectOptions[0];

    return (
        <div ref={bodyRef} className="l-audio-effect-popover__body">
            {view === 'overview' && (
                <>
                    {(
                        [
                            ['eq', t('audio_effect.equalizer'), eqSelected.label],
                            ['effect', t('audio_effect.kind_effect'), effectSelected.label],
                        ] as const
                    ).map(([target, label, value]) => (
                        <button
                            key={target}
                            type="button"
                            className="l-audio-effect-popover__row"
                            onClick={() => setView(target)}
                        >
                            <span className="l-audio-effect-popover__row-label">{label}</span>
                            <span className="l-audio-effect-popover__row-value" title={value}>
                                {value}
                            </span>
                            <ChevronRight
                                size={14}
                                className="l-audio-effect-popover__row-chevron"
                                aria-hidden="true"
                            />
                        </button>
                    ))}
                    <VolumeBoostSlider className="l-audio-effect-popover__boost" />
                    <div className="l-audio-effect-popover__divider" />
                    <button
                        type="button"
                        className="l-audio-effect-popover__row"
                        onClick={onOpenPage}
                    >
                        <span className="l-audio-effect-popover__row-label">
                            {t('audio_effect.open_page')}
                        </span>
                        <ChevronRight
                            size={14}
                            className="l-audio-effect-popover__row-chevron"
                            aria-hidden="true"
                        />
                    </button>
                </>
            )}
            {view === 'eq' && (
                <OptionList
                    title={t('audio_effect.equalizer')}
                    options={eqOptions}
                    selectedId={eqSelected.id}
                    onSelect={(id) => {
                        audioEffect.selectEqPreset(id);
                        setView('overview');
                    }}
                    onBack={() => setView('overview')}
                />
            )}
            {view === 'effect' && (
                <OptionList
                    title={t('audio_effect.kind_effect')}
                    options={effectOptions}
                    selectedId={effectSelected.id}
                    onSelect={(id) => {
                        audioEffect.selectEffect(id);
                        setView('overview');
                    }}
                    onBack={() => setView('overview')}
                />
            )}
        </div>
    );
}

const AudioEffectPopover = memo(function AudioEffectPopover({ owner }: AudioEffectPopoverProps) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const engine = useEffectEngine();
    const active = useAudioEffectActive();
    const open = useAtomValue(audioEffectPopoverOwnerAtom) === owner;
    // 所在界面是否在前台：详情页打开时主界面底栏被盖住；详情页关闭后有约 0.5 秒退场动画，组件还挂着
    const fullscreenOpen = useAtomValue(fullscreenPlayerOpenAtom);
    const visible = owner === 'fullscreen' ? fullscreenOpen : !fullscreenOpen;
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const skipFocusReturn = useRef(false);

    const setOpen = useCallback((next: boolean) => setAudioEffectPopoverOpen(owner, next), [owner]);

    // 等引擎加载：令牌变了（再点一次取消、所在界面关闭）就丢弃这次结果
    const [pending, setPending] = useState(false);
    const pendingToken = useRef(0);
    useEffect(() => {
        if (visible) return;
        pendingToken.current++;
        setPending(false);
        skipFocusReturn.current = true; // 按钮已被盖住（或正随详情页退场），焦点不还给它
        setOpen(false);
    }, [visible, setOpen]);
    useEffect(
        () => () => {
            pendingToken.current++;
            setOpen(false);
        },
        [setOpen],
    );

    const goToAudioEffectPage = useCallback(() => {
        setOpen(false);
        closeFullscreenPlayer();
        navigate(`/${RoutePaths.AudioEffect}`);
    }, [navigate, setOpen]);

    const handleClick = () => {
        if (!visible) return;
        if (open) {
            setOpen(false);
            return;
        }
        if (pending) {
            pendingToken.current++;
            setPending(false);
            return;
        }
        if (engine.status === 'ready') {
            setOpen(true);
            return;
        }
        if (engine.status === 'unavailable') {
            goToAudioEffectPage();
            return;
        }
        const token = ++pendingToken.current;
        setPending(true);
        audioEffect
            .loadEngine()
            .catch((): null => null)
            .then((loaded) => {
                if (pendingToken.current !== token) return;
                setPending(false);
                if (loaded) setOpen(true);
                else goToAudioEffectPage();
            });
    };

    // 点面板和按钮以外的地方关闭；延迟绑定，避免打开面板的那次点击立刻把它关掉。
    // Esc 关闭：详情页的 Esc 处理在捕获阶段，会先看到面板开着并关掉它，不会连详情页一起收起
    useEffect(() => {
        if (!open) return;
        const onMouseDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
            skipFocusReturn.current = true;
            setOpen(false);
        };
        const onKeyDown = (e: globalThis.KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        const timer = setTimeout(() => document.addEventListener('mousedown', onMouseDown), 0);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', onMouseDown);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, setOpen]);

    // 面板关闭时焦点随面板一起消失（Esc 关闭）就还给按钮。
    // 点外面、Tab 移出关闭的不抢：焦点该去用户点的地方或下一个控件（这时 activeElement 可能暂时是 body）
    const wasOpen = useRef(open);
    useEffect(() => {
        if (
            wasOpen.current &&
            !open &&
            !skipFocusReturn.current &&
            document.activeElement === document.body
        ) {
            triggerRef.current?.focus({ preventScroll: true });
        }
        skipFocusReturn.current = false;
        wasOpen.current = open;
    }, [open]);

    const title = pending ? t('audio_effect.engine_loading') : t('audio_effect.title');

    return (
        <div
            className="l-audio-effect-popover"
            onBlur={(e) => {
                // Tab 把焦点移到按钮和面板以外时关闭，免得面板盖着的控件被看不见地聚焦。
                // relatedTarget 为空（面板内换视图时焦点短暂落空）不算移出
                const next = e.relatedTarget as Node | null;
                if (open && next && !e.currentTarget.contains(next)) {
                    skipFocusReturn.current = true;
                    setOpen(false);
                }
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                className={cn('l-player-bar__ctrl-btn', active && 'is-active', open && 'is-open')}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-busy={pending || undefined}
                aria-label={t('audio_effect.title')}
                title={title}
                onClick={handleClick}
            >
                {pending ? (
                    <Loader2 size={15} className="l-audio-effect-popover__spinner" />
                ) : (
                    <SlidersVertical size={15} />
                )}
            </button>
            {open && (
                <div
                    ref={panelRef}
                    className="l-audio-effect-popover__panel"
                    role="dialog"
                    aria-label={t('audio_effect.title')}
                >
                    <QuickPanelBody onOpenPage={goToAudioEffectPage} />
                </div>
            )}
        </div>
    );
});

export default AudioEffectPopover;
