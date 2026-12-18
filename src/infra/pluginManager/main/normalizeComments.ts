/**
 * pluginManager — 歌曲评论（getMusicComments 的返回值）校验
 *
 * 插件返回的数据按完全不可信处理：
 * - 只读已知字段、固定两层（评论 → 回复），回复里的回复直接丢掉，循环引用走不到
 * - 数组长度只读一次，确认是范围内的整数后按下标遍历，不走插件对象自带的迭代器
 * - 单条评论读取时抛错就跳过这条；整页（isEnd / data）读取时抛错按调用失败处理，界面给重试
 * - 条数、单字段字数和整页总字数都有上限，见下面的常量；整页预算用完就停止遍历
 *
 * 输出是只含协议字段的宿主侧纯对象，可直接过 IPC。
 */

/** 一页最多保留的评论数 */
const MAX_COMMENTS = 500;
/** 一条评论最多保留的回复数 */
const MAX_REPLIES = 50;
/** 一页最多保留的评论 + 回复总数 */
const MAX_ITEMS = 2000;
/** 一页所有字符串字段的总字数上限 */
const MAX_PAGE_CHARS = 1_000_000;
/** 正文的字数上限，超出部分截掉 */
const MAX_TEXT_LENGTH = 5000;
/** 昵称、地点、id 的字数上限，超出部分截掉 */
const MAX_LABEL_LENGTH = 100;
/** 头像地址的长度上限，超过视为没有头像 */
const MAX_URL_LENGTH = 4096;

/** 一次归一化内的累计用量 */
interface IBudget {
    items: number;
    chars: number;
}

/** 读数组长度：必须是非负整数，超过 max 时按 max 截断；不是数组返回 0 */
function readLength(value: unknown, max: number): number {
    if (!Array.isArray(value)) return 0;
    const length: unknown = value.length;
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 0) return 0;
    return Math.min(length, max);
}

/** 非空字符串：先截到 max 的两倍再去首尾空白、再截到 max，避免对超长串整体 trim；否则 undefined */
function readText(value: unknown, max: number): string | undefined {
    if (typeof value !== 'string') return undefined;
    const text = value.slice(0, max * 2).trim();
    return text ? text.slice(0, max) : undefined;
}

/** 毫秒时间戳：有限数值且在 Date 可表示的范围内，否则 undefined */
function readTimestamp(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15
        ? value
        : undefined;
}

/** 单条评论；没有正文、读取时抛错、或整页预算已用完返回 null */
function normalizeComment(
    raw: unknown,
    withReplies: boolean,
    budget: IBudget,
): IComment.IComment | null {
    // 这条最终被丢弃时退回它占用的预算（含已计入的回复），不挤占后面的正常评论
    const { items, chars: usedChars } = budget;
    try {
        if (typeof raw !== 'object' || raw === null) return null;
        const source = raw as Record<string, unknown>;
        const comment = readText(source.comment, MAX_TEXT_LENGTH);
        if (!comment) return null;

        const rawId = source.id;
        const id =
            typeof rawId === 'string'
                ? rawId.slice(0, MAX_LABEL_LENGTH)
                : typeof rawId === 'number'
                  ? String(rawId)
                  : undefined;
        const nickName = readText(source.nickName, MAX_LABEL_LENGTH) ?? '';
        const location = readText(source.location, MAX_LABEL_LENGTH);
        const rawAvatar = readText(source.avatar, MAX_URL_LENGTH + 1);
        const avatar = rawAvatar && rawAvatar.length <= MAX_URL_LENGTH ? rawAvatar : undefined;

        const chars =
            comment.length +
            nickName.length +
            (id?.length ?? 0) +
            (location?.length ?? 0) +
            (avatar?.length ?? 0);
        if (budget.items >= MAX_ITEMS || budget.chars + chars > MAX_PAGE_CHARS) return null;
        budget.items += 1;
        budget.chars += chars;

        const like = source.like;
        const out: IComment.IComment = {
            id,
            nickName,
            avatar,
            comment,
            // 点赞数只认非负整数
            like:
                typeof like === 'number' && Number.isSafeInteger(like) && like >= 0
                    ? like
                    : undefined,
            createAt: readTimestamp(source.createAt),
            location,
        };
        if (withReplies) {
            const replies = normalizeList(source.replies, MAX_REPLIES, false, budget);
            if (replies.length) out.replies = replies;
        }
        return out;
    } catch {
        budget.items = items;
        budget.chars = usedChars;
        return null;
    }
}

function normalizeList(
    raw: unknown,
    max: number,
    withReplies: boolean,
    budget: IBudget,
): IComment.IComment[] {
    const length = readLength(raw, max);
    const list = raw as unknown[];
    const out: IComment.IComment[] = [];
    for (let i = 0; i < length; i++) {
        if (budget.items >= MAX_ITEMS || budget.chars >= MAX_PAGE_CHARS) break;
        let item: unknown;
        try {
            item = list[i];
        } catch {
            continue;
        }
        const comment = normalizeComment(item, withReplies, budget);
        if (comment) out.push(comment);
    }
    return out;
}

/**
 * getMusicComments 的返回值 → { isEnd, data }。
 * - 插件返回 null / 非对象：按到底的空页处理（与手机端、旧版一致）
 * - isEnd 只有明确为 false 才算还有下一页，避免插件漏写时无限翻页
 * - 读 isEnd / data 时抛错：向上抛出，按调用失败处理
 */
export function normalizeCommentPage(result: unknown): Required<IPlugin.IGetCommentResult> {
    if (typeof result !== 'object' || result === null) return { isEnd: true, data: [] };
    const source = result as Record<string, unknown>;
    const isEnd = source.isEnd !== false;
    const data = source.data;
    return { isEnd, data: normalizeList(data, MAX_COMMENTS, true, { items: 0, chars: 0 }) };
}
