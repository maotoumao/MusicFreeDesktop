// ============================================================================
// AudioEffectPopover — 打开状态
// ============================================================================
//
// 底部播放栏和播放详情页各有一个音效按钮，同一时刻最多开一个面板。
// 状态放在 atom 里，详情页的 Esc 处理才能先看到「面板开着」、先关面板而不是收起详情页。

import { atom, getDefaultStore } from 'jotai';

/** 哪个位置的音效面板开着：底部播放栏 / 详情页；null 表示都关着 */
export type AudioEffectPopoverOwner = 'player-bar' | 'fullscreen';

export const audioEffectPopoverOwnerAtom = atom(null as AudioEffectPopoverOwner | null);

const store = getDefaultStore();

/** 关闭音效面板（不管在哪个位置） */
export function closeAudioEffectPopover(): void {
    store.set(audioEffectPopoverOwnerAtom, null);
}

/** 打开 / 关闭某个位置的音效面板；关闭只关自己那个位置的 */
export function setAudioEffectPopoverOpen(owner: AudioEffectPopoverOwner, open: boolean): void {
    if (open) store.set(audioEffectPopoverOwnerAtom, owner);
    else if (store.get(audioEffectPopoverOwnerAtom) === owner) closeAudioEffectPopover();
}
