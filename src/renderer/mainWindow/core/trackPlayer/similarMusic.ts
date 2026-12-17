/**
 * 跨插件找「同一首歌」的匹配规则（纯函数），与 Android utils/media 的同名函数逐条一致：
 * 搜索用的标题和比对用的标题共用 similarSearchTitle；标题是门槛，歌手只负责择优。
 * 候选来自插件搜索结果，字段可能是任何类型，畸形字段一律按空串处理
 */

/** 相似曲目匹配：标题归一化编辑距离比例超过此值即拒绝，宁缺毋滥 */
const SIMILAR_MATCH_DISTANCE_RATIO = 0.5;

/** 编辑距离是 O(mn)，超过此长度的文本仅接受完整相等，避免不可信字段卡住渲染进程 */
const MATCH_TEXT_MAX_LENGTH = 256;

/** 编辑距离（Levenshtein）：a 变成 b 的最少单字符增删改次数；滚动数组实现 */
export function minDistance(a: string, b: string): number {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    let prev: number[] = Array.from({ length: n + 1 }, (_, i) => i);
    for (let i = 1; i <= m; i++) {
        const cur: number[] = [i];
        for (let j = 1; j <= n; j++) {
            const del = prev[j] + 1;
            const ins = cur[j - 1] + 1;
            const sub = prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
            cur[j] = Math.min(del, ins, sub);
        }
        prev = cur;
    }
    return prev[n];
}

/** 去空白并转小写，用于模糊匹配；插件返回的畸形字段按空串处理 */
export function normalizeMatchText(value: unknown): string {
    return (typeof value === 'string' ? value : '').toLowerCase().replace(/\s+/g, '');
}

/** 跨插件搜同一首歌时用的标题：非空 alias 优先，否则回落 title；查询和匹配必须共用这一规则 */
export function similarSearchTitle(item: IMusic.IMusicItem): string {
    const alias = typeof item.alias === 'string' ? item.alias.trim() : '';
    if (alias) return alias;
    return typeof item.title === 'string' ? item.title.trim() : '';
}

/** 归一化编辑距离比例：0=相同、1=完全不同；两边都空按最差处理，超长文本只认完整相等 */
function matchDistanceRatio(a: string, b: string): number {
    const maxLength = Math.max(a.length, b.length);
    if (maxLength === 0) return 1;
    if (a === b) return 0;
    if (maxLength > MATCH_TEXT_MAX_LENGTH) return 1;
    return minDistance(a, b) / maxLength;
}

/**
 * 从别的插件的搜索候选里挑与目标最像的一首：标题（按 similarSearchTitle）是门槛，歌手只负责择优
 * 标题分开算比例，避免「同歌手不同歌」被稀释接受；目标无标题或候选标题都不像则无匹配
 * 分档（档内按标题 + 歌手距离择优）：
 * 0 标题（含 alias）精确且歌手一致；1 原标题与歌手都完全一致（双方歌手非空，目标带 alias 时的回退）；
 * 2 标题精确但歌手不同（如撞名的翻唱）；3 模糊命中。回退不放宽模糊阈值
 */
export function pickSimilarMusic(
    target: IMusic.IMusicItem,
    candidates: readonly IMusic.IMusicItem[],
): IMusic.IMusicItem | null {
    const targetTitle = normalizeMatchText(similarSearchTitle(target));
    if (!targetTitle) return null;
    const targetArtist = normalizeMatchText(target.artist);
    const targetOriginalTitle = normalizeMatchText(target.title);
    /** 档位越小越优先，含义见函数注释 */
    let best: IMusic.IMusicItem | null = null;
    let bestTier = Infinity;
    let bestScore = Infinity;
    for (const candidate of candidates) {
        const candidateTitle = normalizeMatchText(candidate.title);
        const candidateArtist = normalizeMatchText(candidate.artist);
        const titleRatio = matchDistanceRatio(candidateTitle, targetTitle);
        const artistRatio = matchDistanceRatio(candidateArtist, targetArtist);
        let tier: number;
        if (titleRatio === 0 && candidateArtist === targetArtist) {
            tier = 0;
        } else if (
            targetOriginalTitle &&
            targetArtist &&
            candidateTitle === targetOriginalTitle &&
            candidateArtist === targetArtist
        ) {
            tier = 1;
        } else if (titleRatio === 0) {
            tier = 2;
        } else if (titleRatio <= SIMILAR_MATCH_DISTANCE_RATIO) {
            tier = 3;
        } else {
            continue;
        }
        const score = titleRatio + artistRatio;
        if (tier < bestTier || (tier === bestTier && score < bestScore)) {
            best = candidate;
            bestTier = tier;
            bestScore = score;
        }
    }
    return best;
}
