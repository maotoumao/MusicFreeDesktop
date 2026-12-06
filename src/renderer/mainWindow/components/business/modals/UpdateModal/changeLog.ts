/**
 * 按界面语言选更新说明：中文界面（zh-CN / zh-TW，或语言尚未就绪）显示 changeLog，
 * 其他语言显示 changeLogEn，缺失或为空时回退 changeLog
 *
 * 清单来自多个更新源，其中有不归发布流程管的：两个字段都按不可信处理，非数组当空、只留字符串，
 * 条数与单条长度与发布脚本的上限一致（30 条；中文 200、英文 400 个 UTF-16 码元）
 */
const MAX_LINES = 30;
const MAX_LINE_LENGTH = 200;
const MAX_EN_LINE_LENGTH = 400;

export function pickChangeLog(
    update: { changeLog?: unknown; changeLogEn?: unknown },
    language: string,
): string[] {
    const chinese = toLines(update.changeLog, MAX_LINE_LENGTH);
    if (!language || language.toLowerCase().startsWith('zh')) {
        return chinese;
    }
    const english = toLines(update.changeLogEn, MAX_EN_LINE_LENGTH);
    return english.length > 0 ? english : chinese;
}

function toLines(value: unknown, maxLength: number): string[] {
    return Array.isArray(value)
        ? value
              .filter((line): line is string => typeof line === 'string' && line.trim() !== '')
              .slice(0, MAX_LINES)
              .map((line) => line.slice(0, maxLength))
        : [];
}

/** 发布脚本给每条加的类型前缀：中文【修复】，英文 [Fixed] */
const CHANGELOG_TAG = /^(?:【([^】]{1,8})】|\[([A-Z][A-Za-z ]{2,15})\])\s*(\S[\s\S]*)$/;

/** 拆出更新说明条目的类型前缀；没有前缀（旧清单、手写的条目）时 tag 为 null */
export function splitChangeLogTag(line: string): { tag: string | null; text: string } {
    const match = CHANGELOG_TAG.exec(line);
    const tag = match?.[1] ?? match?.[2];
    const text = match?.[3];
    return tag && text ? { tag, text } : { tag: null, text: line };
}
