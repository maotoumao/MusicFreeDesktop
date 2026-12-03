/**
 * legacyMigration — 迁移的完成标记（localStorage，键名沿用）
 *
 * - migration.v1Completed：旧版数据已处理（导入或跳过），不再弹窗
 * - migration.v1OrderFixed：1.0.0 迁移的歌单顺序（按旧 → 新导入）已修正
 */

import { syncKV } from '@renderer/common/kvStore';

/** 旧版数据是否已处理过（导入或跳过） */
export function isMigrationCompleted(): boolean {
    return !!syncKV.get('migration.v1Completed');
}

/**
 * 标记旧版数据已处理。顺序修正一并标记：本次迁移已按新 → 旧导入，跳过或没有旧数据时也没有要修正的歌单。
 */
export function markMigrationCompleted(): void {
    syncKV.set('migration.v1Completed', true);
    syncKV.set('migration.v1OrderFixed', true);
}

/**
 * 修正 1.0.0 迁移的歌单顺序，只做一次：fix 返回 true（全部处理完）才标记完成，否则下次启动再试。
 */
export async function fixOrderOnce(fix: () => Promise<boolean>): Promise<void> {
    if (syncKV.get('migration.v1OrderFixed')) return;
    try {
        if (await fix()) syncKV.set('migration.v1OrderFixed', true);
    } catch (e) {
        console.error('[LegacyMigration] Order fix failed:', e);
    }
}
