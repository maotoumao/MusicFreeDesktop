/**
 * 音效包库：已安装列表（`audioEffect.packs` 索引）、两步导入（排队、一次确认一个）、导出、删除
 *
 * 索引只是缓存，数据来源是 fx/packs 下的原文件：
 * - 没有索引（从没装过）= 空；
 * - 索引读回不对、或与磁盘上的包对不上（上次提交中断）→ 后台从原文件重建，不阻塞启动；
 * 重建完成前 settled 为 false，门面据此不清用户选中的包预设。
 * ir 的引用与清理全在 preload（按磁盘上已提交的包自算），这里不再参与。
 */
import { getDefaultStore } from 'jotai';
import { graphicEqNode } from '@common/audioEffect/compose';
import { ID_PATTERN } from '@common/audioEffect/limits';
import { rewriteIrPaths } from '@common/audioEffect/manifest';
import { exportPackId } from '@common/audioEffect/packId';
import { isBuiltinPresetId } from '@common/audioEffect/presets';
import type { EffectPreset } from '@common/audioEffect/types';
import appConfig from '@infra/appConfig/renderer';
import effectPack from '@infra/effectPack/renderer';
import type {
    EffectPackImportSource,
    IEffectEngineSupport,
    IEffectPackImportPreview,
    IInstalledEffectPack,
} from '@appTypes/infra/effectPack';
import { readPackIndex } from './settings';
import {
    importingAtom,
    installedPacksAtom,
    pendingImportAtom,
    type IAudioEffectPreset,
    type IPendingEffectImport,
} from './store';

interface IQueuedImport {
    source: EffectPackImportSource;
    /** prepare 完成（结果已放进 pendingImport）时 resolve */
    done: () => void;
}

const store = getDefaultStore();

/** 导出用的包内预设 id：取完整 id 的最后一段，不合规就用 preset */
function exportPresetId(id: string): string {
    const short = id.slice(id.lastIndexOf('/') + 1);
    return ID_PATTERN.test(short) ? short : 'preset';
}

const sameId = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export class EffectPackLibrary {
    /** 索引已与磁盘一致（读回有效且对得上，或重建完成） */
    settled = false;
    private presetById = new Map<string, IAudioEffectPreset>();
    private queue: IQueuedImport[] = [];
    private preparing = false;
    /** 正在落盘确认的包：期间不准备下一项（免得下一项按旧状态判断覆盖） */
    private committing = false;

    /**
     * onChanged：已安装列表变了（选中的预设可能没了 / 内容变了，需要核对并重新编排）；
     * getSupport：等引擎加载完拿到它的能力，没有引擎返回 null
     */
    constructor(
        private readonly onChanged: () => void,
        private readonly getSupport: () => Promise<IEffectEngineSupport | null>,
    ) {}

    get packs(): IInstalledEffectPack[] {
        return store.get(installedPacksAtom);
    }

    /** 音效包里的预设（完整 id） */
    getPreset(id: string): IAudioEffectPreset | undefined {
        return this.presetById.get(id);
    }

    /** 启动：同步读回索引，核对与重建在后台进行 */
    setup(): void {
        const raw = appConfig.getConfigByKey('audioEffect.packs');
        const packs = raw === undefined ? [] : readPackIndex(raw);
        this.setPacks(packs ?? []);
        this.verify(packs).catch((err) => console.warn('[AudioEffect] verify packs failed:', err));
        // 深链远程安装：下载、校验后交给界面确认
        effectPack.receiveRemoteInstalls((url) => {
            this.requestImport({ url }).catch(() => {});
        });
    }

    /** 第一步：等引擎就绪后校验并暂存，返回给界面展示的摘要（不会抛错） */
    async prepareImport(source: EffectPackImportSource): Promise<IEffectPackImportPreview> {
        const support = await this.getSupport();
        if (!support) return { ok: false, error: 'engineUnavailable', dropped: [] };
        return effectPack
            .prepareImport(source, support)
            .catch((): IEffectPackImportPreview => ({ ok: false, error: 'invalid', dropped: [] }));
    }

    /** 外部入口：排队 prepare，轮到时放进 pendingImportAtom 由界面弹确认（一次一个） */
    requestImport(source: EffectPackImportSource): Promise<void> {
        return new Promise((done) => {
            this.queue.push({ source, done });
            this.pump();
        });
    }

    /** 第二步：确认落盘；同 id（大小写不敏感）覆盖。token 已失效返回 false */
    async confirmImport(token: string): Promise<boolean> {
        // 先清掉提示；排队的下一个等这次落盘完再准备
        this.committing = true;
        this.clearPending(token, false);
        try {
            const pack = await effectPack.confirmImport(token);
            if (!pack) return false;
            const packs = [...this.packs.filter((p) => !sameId(p.id, pack.id)), pack];
            this.persist(packs);
            this.setPacks(packs);
            this.onChanged();
            return true;
        } finally {
            this.committing = false;
            this.pump();
        }
    }

    async cancelImport(token: string): Promise<void> {
        this.clearPending(token);
        await effectPack.cancelImport(token).catch(() => {});
    }

    /** 关掉外部入口的导入提示（失败的提示，或用户取消） */
    async dismissPendingImport(): Promise<void> {
        const pending = store.get(pendingImportAtom);
        store.set(pendingImportAtom, null);
        this.pump();
        if (pending?.ok) await effectPack.cancelImport(pending.token).catch(() => {});
    }

    /** 删除音效包；不再被引用的 ir 由 preload 清理 */
    async deletePack(packId: string): Promise<void> {
        await effectPack.deletePack(packId);
        const packs = this.packs.filter((p) => !sameId(p.id, packId));
        this.persist(packs);
        this.setPacks(packs);
        this.onChanged();
    }

    /**
     * 导出若干预设为一个 .mfeffect。name 是界面给的显示名：
     * 内置预设（name 是 i18n key）一律用它，音效包里的预设保留原名。
     * 包 id 按内容哈希（与 Android 一致）：同一份内容重复导出，对方重复导入会覆盖而不是多一份
     */
    exportPresets(destPath: string, name: string, presets: EffectPreset[]): Promise<void> {
        const body = presets.map((p) => ({
            kind: p.kind,
            // ir 按包内相对路径算，不带本机目录
            nodes: rewriteIrPaths(p.nodes, (uri) => `ir/${uri.split('/').pop() ?? 'ir.wav'}`),
            knobs: p.knobs,
        }));
        return effectPack.exportPack(destPath, {
            id: exportPackId(JSON.stringify(body)),
            name,
            presets: presets.map((p) => ({
                ...p,
                id: exportPresetId(p.id),
                name: isBuiltinPresetId(p.id) || !p.name ? name : p.name,
            })),
        });
    }

    /** 10 段图形均衡曲线作为一个均衡预设 */
    graphicEqPreset(gains: readonly number[], name: string): EffectPreset {
        // 节点 id 不能用编排保留的 `_` 前缀（导入会拒）
        return { id: 'eq', name, kind: 'eq', nodes: [graphicEqNode(gains, 'eq')], knobs: [] };
    }

    /** 索引无效或与磁盘对不上 → 从原文件重建 */
    private async verify(indexed: IInstalledEffectPack[] | null): Promise<void> {
        if (indexed) {
            const consistent = await effectPack.checkIndex(
                indexed.map((pack) => ({
                    id: pack.id,
                    irUris: pack.presets.flatMap((p) =>
                        p.nodes.flatMap((n) => (n.type === 'convolver' ? [n.ir] : [])),
                    ),
                })),
            );
            if (consistent) {
                this.settled = true;
                // 现在才能判断选中的包预设是否真的没了
                this.onChanged();
                return;
            }
        }
        // 重建要引擎能力来校验；没有引擎或能力未知（内置清单损坏）就保持现状，不覆盖索引，下次启动再试
        const support = await this.getSupport();
        if (!support) return;
        const packs = await effectPack.loadInstalledPacks(support);
        this.persist(packs);
        this.setPacks(packs);
        this.settled = true;
        this.onChanged();
    }

    private async pump(): Promise<void> {
        if (this.preparing || this.committing || store.get(pendingImportAtom)) return;
        const next = this.queue.shift();
        if (!next) return;
        this.preparing = true;
        store.set(importingAtom, 'url' in next.source);
        try {
            // prepareImport 本身不抛；万一抛了也转成失败提示，让队列继续
            const preview = await this.prepareImport(next.source).catch(
                (): IEffectPackImportPreview => ({ ok: false, error: 'invalid', dropped: [] }),
            );
            const pending: IPendingEffectImport =
                'url' in next.source ? { ...preview, sourceUrl: next.source.url } : preview;
            store.set(pendingImportAtom, pending);
        } finally {
            this.preparing = false;
            store.set(importingAtom, false);
            next.done();
        }
    }

    private clearPending(token: string, next = true): void {
        const pending = store.get(pendingImportAtom);
        if (pending?.ok && pending.token === token) {
            store.set(pendingImportAtom, null);
            if (next) this.pump();
        }
    }

    private setPacks(packs: IInstalledEffectPack[]): void {
        this.presetById = new Map(
            packs.flatMap((pack) =>
                pack.presets.map((p): [string, IAudioEffectPreset] => [
                    `${pack.id}/${p.id}`,
                    { ...p, id: `${pack.id}/${p.id}`, packId: pack.id },
                ]),
            ),
        );
        store.set(installedPacksAtom, packs);
    }

    private persist(packs: IInstalledEffectPack[]): void {
        appConfig.setConfig({ 'audioEffect.packs': packs });
    }
}
