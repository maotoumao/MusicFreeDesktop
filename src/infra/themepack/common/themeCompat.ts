/**
 * 主题 CSS 兼容层（纯函数，注入主题 CSS 时调用；兼容分支只放在这里）。
 *
 * - 旧版主题（v0.x 格式）只写 `--textColor` 等旧变量，新版不读这些变量。检测到「`:root` 上有旧变量、
 *   样式表里没有 `--color-*`」时，生成一段映射，把旧变量接到新 token 上。
 * - 内容区遮罩 `--color-bg-content-scrim`：旧版主题和带 iframe 背景的主题没设置时，给一个保守值，
 *   保证动态背景上的文字看得清。
 * - 旧版主题的 `#root` 背景图不铺进桌面歌词窗口。
 *
 * 兼容段单独注入一个 <style>（主题 CSS 写坏了也吞不掉它）。映射里每个旧变量都带回退值——
 * 回退到默认主题的取值，派生色从映射后的 token 再派生——所以即便检测有误、某个旧变量其实
 * 没生效，对应 token 也只会回到 1.0.0 的样子，不会变成无效值。检测因此只需「大体准确」。
 * 歌词窗口规则没有回退值：误判为旧版时会清掉歌词窗口 `#root` 的背景。
 */

/** 旧版主题变量（v0.0.8 `app.scss` 中的动态主题变量，及主题包常用的 textSecondaryColor） */
const LEGACY_VARS = [
    'textColor',
    'textSecondaryColor',
    'primaryColor',
    'backgroundColor',
    'backdropColor',
    'dividerColor',
    'maskColor',
    'listHoverColor',
    'listActiveColor',
    'placeholderColor',
    'successColor',
    'dangerColor',
    'infoColor',
] as const;

type LegacyVar = (typeof LEGACY_VARS)[number];

const SCRIM_TOKEN = '--color-bg-content-scrim';

/** 超过这个嵌套深度的样式表不做兼容（正常主题不会超过个位数） */
const MAX_NESTING = 64;

interface IThemeDeclarations {
    /** 整个样式表里声明过的自定义属性 */
    all: Set<string>;
    /** 在 `:root` / `html` 上声明过的自定义属性（含 @media 等条件规则里的） */
    root: Set<string>;
}

const COMMENT = /\/\*[\s\S]*?(\*\/|$)/g;
const IDENT_CHAR = /[\w-]/;

/** 按顶层逗号拆分选择器列表（括号内的逗号不拆） */
function splitSelectorList(selector: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selector.length; i++) {
        const ch = selector[i];
        if (ch === '(') depth++;
        else if (ch === ')') depth = Math.max(0, depth - 1);
        else if (ch === ',' && depth === 0) {
            parts.push(selector.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(selector.slice(start));
    return parts;
}

function isRootSelector(selector: string): boolean {
    // `:root`、`html`，以及只由它们组成的复合选择器（`html:root`）
    return splitSelectorList(selector).some((part) => {
        const compound = part.trim();
        return compound !== '' && /^(html)?(:root)*$/i.test(compound);
    });
}

/** 解开标识符里的 CSS 转义（`\43 ` → `C`）；无效码点按规范换成 U+FFFD */
function unescapeIdent(name: string): string {
    return name.replace(/\\([0-9a-fA-F]{1,6})(\r\n|[ \t\n\r\f])?|\\([\s\S])/g, (_, hex, __, ch) => {
        if (!hex) return ch;
        const code = parseInt(hex, 16);
        const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
        return String.fromCodePoint(valid ? code : 0xfffd);
    });
}

/**
 * 线性扫描样式表，收集自定义属性声明。注释、字符串、括号（含 `url(...)` 的原始内容）
 * 都不参与结构判断；`@layer x;` 这类语句规则直接丢弃。只切片、不逐字拼接。
 */
function scanDeclarations(css: string): IThemeDeclarations {
    const result: IThemeDeclarations = { all: new Set(), root: new Set() };
    const stack: boolean[] = []; // 每层是否在 :root 上
    let segmentStart = 0;
    let parenDepth = 0;

    const flushDeclaration = (end: number) => {
        if (stack.length > 0) {
            const text = css.slice(segmentStart, end).replace(COMMENT, ' ');
            const colon = text.indexOf(':');
            const name = colon > 0 ? unescapeIdent(text.slice(0, colon).trim()) : '';
            if (name.startsWith('--')) {
                result.all.add(name);
                if (stack[stack.length - 1]) result.root.add(name);
            }
        }
        segmentStart = end + 1;
    };

    for (let i = 0; i < css.length; i++) {
        const ch = css[i];
        if (ch === '/' && css[i + 1] === '*') {
            const close = css.indexOf('*/', i + 2);
            if (close === -1) break;
            i = close + 1;
            continue;
        }
        if (ch === '\\') {
            i++;
            continue;
        }
        if (ch === '"' || ch === "'") {
            let j = i + 1;
            while (j < css.length && css[j] !== ch && css[j] !== '\n') {
                j += css[j] === '\\' ? 2 : 1;
            }
            i = j;
            continue;
        }
        if (ch === '(') {
            const isUrl =
                css.slice(Math.max(0, i - 3), i).toLowerCase() === 'url' &&
                !IDENT_CHAR.test(css[i - 4] ?? '') &&
                !/^\s*["']/.test(css.slice(i + 1, i + 64));
            if (isUrl) {
                // 不带引号的 url(...) 内容是原样的（转义除外），里面的 ; { } /* 都不算
                let j = i + 1;
                while (j < css.length && css[j] !== ')') j += css[j] === '\\' ? 2 : 1;
                i = j;
                continue;
            }
            parenDepth++;
            continue;
        }
        if (ch === ')') {
            parenDepth = Math.max(0, parenDepth - 1);
            continue;
        }
        if (parenDepth > 0) continue;

        if (ch === '{') {
            // 选择器里的注释直接丢掉、不留空格（html/**/:root 仍是复合选择器）
            const selector = css.slice(segmentStart, i).replace(COMMENT, '').trim();
            const parentRoot = stack.length > 0 && stack[stack.length - 1];
            // :root { @media (...) { ... } } 里的声明仍落在 :root 上
            stack.push(isRootSelector(selector) || (selector.startsWith('@') && parentRoot));
            if (stack.length > MAX_NESTING) throw new Error('Theme CSS nests too deeply');
            segmentStart = i + 1;
        } else if (ch === '}') {
            flushDeclaration(i);
            stack.pop();
        } else if (ch === ';') {
            flushDeclaration(i);
        }
    }
    // 结尾没闭合的规则块：浏览器照样接受最后一条声明
    flushDeclaration(css.length);
    return result;
}

function legacyVarsOf(declared: IThemeDeclarations): LegacyVar[] {
    if ([...declared.all].some((name) => name.startsWith('--color-'))) return [];
    return LEGACY_VARS.filter((name) => declared.root.has(`--${name}`));
}

/** 是否为旧版主题（`:root` 上有旧变量、没有任何 `--color-*`）；样式表异常时视为否 */
export function isLegacyThemeCss(css: string): boolean {
    try {
        return legacyVarsOf(scanDeclarations(css)).length > 0;
    } catch {
        return false;
    }
}

// ─── 映射 ───

/** 旧变量没生效时的回退值：默认主题里对应 token 的取值 */
const DEFAULTS: Partial<Record<LegacyVar, string>> = {
    textColor: 'rgb(255 255 255)',
    primaryColor: 'rgb(52 211 153)',
    backgroundColor: 'rgb(18 18 18)',
    maskColor: 'rgb(0 0 0 / 0.6)',
    placeholderColor: 'rgb(39 39 42)',
    successColor: 'rgb(110 231 183)',
    dangerColor: 'rgb(239 68 68 / 0.8)',
    infoColor: 'rgb(34 211 238)',
};

const legacy = (name: LegacyVar, fallback = DEFAULTS[name]) => `var(--${name}, ${fallback})`;
const mixVar = (name: string, percent: number, other = 'transparent') =>
    `color-mix(in srgb, var(${name}) ${percent}%, ${other})`;
const mixToken = (token: string, percent: number, other?: string) =>
    mixVar(`--color-${token}`, percent, other);

/**
 * 与主文字色对比最强的纯色：浅色字取黑、深色字取白（不透明）。
 * 按 WCAG 相对亮度判断（先线性化），阈值 0.179 处黑白两边的对比度相等；输出取整到 0 或 255。
 */
const CONTRAST_VAR = '--mf-compat-contrast';
// 色域外的颜色换算到 sRGB 后通道可能为负，先夹到 [0, 1] 再求幂，避免 NaN
const linear = (channel: string) => `pow(clamp(0, ${channel} / 255, 1), 2.2)`;
const LUMA = `(0.2126 * ${linear('r')} + 0.7152 * ${linear('g')} + 0.0722 * ${linear('b')})`;
const CONTRAST_CHANNEL = `round(clamp(0, (0.179 - ${LUMA}) * 100000, 255), 255)`;
const contrastOf = (color: string) =>
    `rgb(from ${color} ${CONTRAST_CHANNEL} ${CONTRAST_CHANNEL} ${CONTRAST_CHANNEL} / 1)`;
const CONTRAST_VALUE = contrastOf('var(--color-text-primary)');

/** 兼容段用到的 CSS 特性（color-mix、相对颜色、round()、pow()） */
const SUPPORTS =
    '(color: color-mix(in srgb, red, blue)) and (color: rgb(from red r g b)) and ' +
    '(width: round(1px, 1px)) and (opacity: pow(1, 2))';

/** 旧版主题面板底色：主题背景色往对比色方向压暗（或提亮），保证面板上的文字看得清 */
const SURFACE_VAR = '--mf-compat-surface';

/**
 * 内容区遮罩的保守默认值：对比色、35% 不透明度。
 * 浅色字配深色遮罩、深色字配浅色遮罩，只会提高文字对比度。
 */
export const DEFAULT_CONTENT_SCRIM = `rgb(from var(${CONTRAST_VAR}) r g b / 0.35)`;

/** 旧变量 → 新 token。派生色从映射后的 token 派生，旧变量缺失时整组回到默认主题 */
function legacyMapping(): string[] {
    const lines: string[] = [];
    const set = (token: string, value: string) => lines.push(`--color-${token}: ${value};`);

    // 文字、填充、描边：跟随主文字色
    // 没设文字色时取背景色的对比色（默认深色背景 → 白字，与默认主题一致；浅色背景 → 黑字）
    set('text-primary', legacy('textColor', contrastOf('var(--color-bg-base)')));
    set('text-secondary', legacy('textSecondaryColor', mixToken('text-primary', 75)));
    set('text-muted', mixToken('text-primary', 60));
    set('text-placeholder', mixToken('text-primary', 50));
    set('text-disabled', mixToken('text-primary', 30));
    set('fill-neutral', mixToken('text-primary', 10));
    set('fill-neutral-hover', mixToken('text-primary', 16));
    set('fill-subtle', mixToken('text-primary', 5));
    set('fill-subtle-hover', mixToken('text-primary', 10));
    set('fill-neutral-active', mixToken('text-primary', 20));
    set('border-default', mixToken('text-primary', 8));
    set('border-strong', mixToken('text-primary', 16));
    set('border-focus', mixToken('text-primary', 20));
    // 旧版分隔线、列表悬浮和选中色只用在对应位置（很多旧主题设成 transparent，
    // 不能拿来做按钮、输入框的悬浮、聚焦反馈和边框）
    set('border-subtle', legacy('dividerColor', mixToken('text-primary', 5)));
    set('bg-surface', legacy('listHoverColor', mixToken('text-primary', 4)));
    set('bg-surface-raised', legacy('listActiveColor', mixToken('text-primary', 8)));

    // 品牌色
    set('fill-brand', legacy('primaryColor'));
    set('fill-brand-hover', mixToken('fill-brand', 85));
    set('fill-brand-muted', mixToken('fill-brand', 15));
    set('text-brand', 'var(--color-fill-brand)');
    set('border-brand', mixToken('fill-brand', 30));

    // 背景：页面底色用主题背景色；侧栏、播放栏、弹窗用压过对比度的背景色
    set('bg-base', legacy('backgroundColor'));
    set('bg-fullscreen', 'var(--color-bg-base)');
    lines.push(`${SURFACE_VAR}: ${mixToken('bg-base', 60, `var(${CONTRAST_VAR})`)};`);
    set('bg-sidebar', mixVar(SURFACE_VAR, 50));
    set('bg-player', mixVar(SURFACE_VAR, 85));
    // 弹窗、浮层：优先用主题专门为它们设的 backdropColor
    set('bg-modal', `var(--backdropColor, var(${SURFACE_VAR}))`);
    set('bg-popover', mixToken('bg-modal', 97));
    set('bg-drawer', mixToken('bg-modal', 95));
    set('bg-overlay', legacy('maskColor'));
    // 旧版 placeholderColor 是占位块的背景色（封面、输入框），不是文字色
    set('bg-placeholder', legacy('placeholderColor'));

    // 状态色
    set('status-success-text', legacy('successColor'));
    set('status-info-text', legacy('infoColor'));
    set('status-info-border', mixToken('status-info-text', 30));
    set('status-danger-text', legacy('dangerColor'));
    set('status-danger-fill', legacy('dangerColor', 'rgb(239 68 68)'));
    set('status-danger-border', mixToken('status-danger-fill', 20));
    set('status-danger-bg', mixToken('status-danger-fill', 10));
    return lines;
}

/**
 * 旧版主题把背景图画在不带限定的 `#root` 上，桌面歌词窗口也有 `#root`，会被铺满背景图。
 * 歌词窗口浮在桌面上、背景必须透明，所以对旧版主题强制清掉；不依赖新颜色函数，放在 @supports 外面。
 */
const LEGACY_LYRIC_WINDOW_RULE = [
    "body[data-window='lyric'] #root {",
    '    background: transparent !important;',
    '}',
];

/**
 * 生成兼容段（单独注入，排在主题 CSS 之后）；不需要时返回空串。
 * 用 `:root:root` 提高优先级，保证盖过应用默认 token，又不影响主题自己写的更具体的选择器。
 */
export function themeCompatCss(css: string, options: { hasIframe: boolean }): string {
    let declared: IThemeDeclarations;
    try {
        declared = scanDeclarations(css);
    } catch {
        return '';
    }
    const isLegacy = legacyVarsOf(declared).length > 0;
    const lines = isLegacy ? legacyMapping() : [];
    // 主题在 :root 上自己设了遮罩（哪怕只在某些条件下）就不加默认值，否则 :root:root 会盖过它
    if ((isLegacy || options.hasIframe) && !declared.root.has(SCRIM_TOKEN)) {
        lines.push(`${SCRIM_TOKEN}: ${DEFAULT_CONTENT_SCRIM};`);
    }
    if (lines.length === 0) return '';
    lines.unshift(`${CONTRAST_VAR}: ${CONTRAST_VALUE};`);
    // 旧内核（Win7 版 Electron 22 / Chromium 108）不支持这些颜色函数：@supports 里的映射不生效，
    // 配色保持 1.0.0 的样子；放在 @supports 外的歌词窗口规则照常生效
    return [
        '/* MusicFree: theme compatibility */',
        `@supports ${SUPPORTS} {`,
        '    :root:root {',
        ...lines.map((line) => `        ${line}`),
        '    }',
        '}',
        ...(isLegacy ? LEGACY_LYRIC_WINDOW_RULE : []),
        '',
    ].join('\n');
}
