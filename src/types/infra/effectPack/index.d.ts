import type {
    BuiltinKnobSpec,
    DroppedPreset,
    EffectPreset,
    PackErrorCode,
} from '@common/audioEffect/types';

/**
 * 已安装的音效包（`audioEffect.packs` 索引里的一项）。
 * 预设 id 是包内 id，对外完整 id 为 `<id>/<preset.id>`；convolver.ir 已改写为私有目录的 file:// URI。
 */
export interface IInstalledEffectPack {
    id: string;
    name: string;
    author?: string;
    description?: string;
    license?: string;
    homepage?: string;
    presets: EffectPreset[];
}

/** 启动核对用的索引摘要：包 id 与它的预设引用的 ir（file:// URI） */
export interface IEffectPackIndexEntry {
    id: string;
    irUris: string[];
}

/**
 * 校验音效包时引擎的能力（契约 §11：取自引擎 fx_builtin_list，不用写死的清单）：
 * 支持的 chainVersion 与内置音效（id → 旋钮规格）。
 * 跨 contextBridge 的形态：spec 的 EngineSupport.builtins 是 Map，这里展开成数组，preload 里再还原
 */
export interface IEffectEngineSupport {
    chainVersion: number;
    builtins: Array<{ id: string; knobs: BuiltinKnobSpec[] }>;
}

/**
 * 导入失败的原因：音效包本身的问题（契约 §5.2）、远程下载失败，
 * 或音效引擎加载不了（无从校验 builtin 节点）
 */
export type EffectPackImportError = PackErrorCode | 'downloadFailed' | 'engineUnavailable';

/** 导入第一步（prepare）的结果：成功时等待用户确认，凭 token 落盘或取消 */
export type IEffectPackImportPreview =
    | {
          ok: true;
          token: string;
          pack: IInstalledEffectPack;
          /** 被丢弃的预设及原因 */
          dropped: DroppedPreset[];
          /** 已安装同 id 的音效包，确认后会被覆盖 */
          overwrites: boolean;
      }
    | { ok: false; error: EffectPackImportError; dropped: DroppedPreset[] };

/** 导入来源：本地 .mfeffect、远程 .mfeffect、Equalizer APO 参数文本文件 */
export type EffectPackImportSource = { path: string } | { url: string } | { apoPath: string };

/** 导出内容：会写成 format 1 / chainVersion 1 的 manifest */
export interface IEffectPackExport {
    id: string;
    name: string;
    author?: string;
    description?: string;
    license?: string;
    homepage?: string;
    /** convolver.ir 为私有目录的 file:// URI，导出时改回包内相对路径 */
    presets: EffectPreset[];
}
