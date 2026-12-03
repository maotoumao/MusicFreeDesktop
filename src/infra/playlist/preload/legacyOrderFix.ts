/**
 * playlist — 旧版歌单顺序修正的 Preload 桥接（与正常歌单接口分开，见 common/legacyOrderFix）
 */
import { contextBridge, ipcRenderer } from 'electron';
import {
    FIX_LEGACY_ORDER_CHANNEL,
    LEGACY_ORDER_BRIDGE_KEY,
    type ILegacyOrderEntry,
} from '../common/legacyOrderFix';

contextBridge.exposeInMainWorld(LEGACY_ORDER_BRIDGE_KEY, {
    fixLegacyOrder: (entries: ILegacyOrderEntry[]): Promise<number> =>
        ipcRenderer.invoke(FIX_LEGACY_ORDER_CHANNEL, entries),
});
