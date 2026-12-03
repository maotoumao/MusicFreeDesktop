/**
 * playlist — 修正 1.0.0 旧版迁移留下的歌单顺序：进程间共用的通道、bridge 名和请求类型。
 * 判定和改写在主进程（main/legacyOrderFix），旧版歌单的对应在渲染进程（renderer/legacyOrderFix）。
 */

/** 修正顺序的 IPC 通道，以及暴露给渲染进程的 bridge 名（与正常歌单接口分开） */
export const FIX_LEGACY_ORDER_CHANNEL = '@infra/playlist/fix-legacy-order';
export const LEGACY_ORDER_BRIDGE_KEY = '@infra/playlist/legacy-order';

/** 渲染进程交给主进程的一个歌单：对应的旧版歌单按旧版顺序（旧 → 新）列出的歌 */
export interface ILegacyOrderEntry {
    playlistId: string;
    legacyKeys: IMedia.IMediaBase[];
}
