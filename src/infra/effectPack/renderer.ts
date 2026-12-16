/**
 * effectPack — 渲染进程层
 *
 * preload 能力的类型安全封装；导入确认、索引、选中状态等业务在 mainWindow/core/audioEffect。
 */
import type {
    EffectPackImportSource,
    IEffectPackExport,
    IEffectPackIndexEntry,
    IEffectPackImportPreview,
    IEffectEngineSupport,
    IInstalledEffectPack,
} from '@appTypes/infra/effectPack';
import { CONTEXT_BRIDGE_KEY } from './common/constant';

interface IMod {
    prepareImport(
        source: EffectPackImportSource,
        support: IEffectEngineSupport,
    ): Promise<IEffectPackImportPreview>;
    confirmImport(token: string): Promise<IInstalledEffectPack | null>;
    cancelImport(token: string): Promise<void>;
    loadInstalledPacks(support: IEffectEngineSupport): Promise<IInstalledEffectPack[]>;
    exportPack(destPath: string, pack: IEffectPackExport): Promise<void>;
    deletePack(packId: string): Promise<void>;
    checkIndex(entries: IEffectPackIndexEntry[]): Promise<boolean>;
    readIr(uri: string): Promise<ArrayBuffer | null>;
    takeRemoteInstalls(): Promise<string[]>;
    onRemoteInstall(callback: (url: string) => void): void;
}

const mod = window[CONTEXT_BRIDGE_KEY as any] as unknown as IMod;

class EffectPackRenderer {
    /** 校验并暂存，等待用户确认 */
    public prepareImport(
        source: EffectPackImportSource,
        support: IEffectEngineSupport,
    ): Promise<IEffectPackImportPreview> {
        return mod.prepareImport(source, support);
    }

    /** 确认导入（落盘）；token 失效返回 null */
    public confirmImport(token: string): Promise<IInstalledEffectPack | null> {
        return mod.confirmImport(token);
    }

    public cancelImport(token: string): Promise<void> {
        return mod.cancelImport(token);
    }

    /** 从 fx/packs 原文件重建已安装列表（索引缺失或损坏时用） */
    public loadInstalledPacks(support: IEffectEngineSupport): Promise<IInstalledEffectPack[]> {
        return mod.loadInstalledPacks(support);
    }

    public exportPack(destPath: string, pack: IEffectPackExport): Promise<void> {
        return mod.exportPack(destPath, pack);
    }

    /** 删除音效包（大小写不敏感），并清理不再被引用的脉冲响应 */
    public deletePack(packId: string): Promise<void> {
        return mod.deletePack(packId);
    }

    /** 启动核对：索引与磁盘上的包、引用表、ir 文件是否一致（不一致需从原包重建） */
    public checkIndex(entries: IEffectPackIndexEntry[]): Promise<boolean> {
        return mod.checkIndex(entries);
    }

    /** 读脉冲响应原始字节；不在私有目录或读不到返回 null */
    public readIr(uri: string): Promise<ArrayBuffer | null> {
        return mod.readIr(uri);
    }

    /** 订阅深链远程安装，并取走订阅前暂存的地址 */
    public receiveRemoteInstalls(callback: (url: string) => void): void {
        mod.onRemoteInstall(callback);
        mod.takeRemoteInstalls().then((urls) => urls.forEach(callback));
    }
}

const effectPack = new EffectPackRenderer();
export default effectPack;
