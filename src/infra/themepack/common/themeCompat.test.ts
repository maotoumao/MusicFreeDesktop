import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isLegacyThemeCss, themeCompatCss } from './themeCompat';

const LEGACY = `
/* --color-text-primary: red; 注释里的不算 */
:root {
  --textColor: #ffffff !important;
  --primaryColor: #ffb3bd !important;
  --backgroundColor: rgb(172, 159, 158) !important;
  --placeholderColor: rgb(164, 141, 138) !important;
}`;

const MODERN = `:root { --color-text-primary: #fff; --color-bg-base: #000; }`;

describe('isLegacyThemeCss', () => {
    it('detects legacy variables declared on :root', () => {
        assert.equal(isLegacyThemeCss(LEGACY), true);
        assert.equal(isLegacyThemeCss('html { --textColor: #fff }'), true);
        assert.equal(isLegacyThemeCss('html:root { --textColor: #fff }'), true);
        // 条件规则里、:root 里嵌套的 @media 里都算
        assert.equal(isLegacyThemeCss('@media (x) { :root { --textColor: #fff } }'), true);
        assert.equal(isLegacyThemeCss(':root { @media (x) { --textColor: #fff } }'), true);
        assert.equal(isLegacyThemeCss('@layer a; @layer a { :root { --textColor: #fff } }'), true);
    });

    it('treats any --color-* declaration as the new format', () => {
        assert.equal(isLegacyThemeCss(MODERN), false);
        assert.equal(isLegacyThemeCss(`${LEGACY}\n.x{--color-fill-brand: red}`), false);
    });

    it('ignores variables that are only used, or declared off :root', () => {
        assert.equal(isLegacyThemeCss('.a { color: var(--textColor); }'), false);
        assert.equal(isLegacyThemeCss('body { --textColor: #123; }'), false);
        assert.equal(isLegacyThemeCss(':root .foo { --textColor: red; }'), false);
        assert.equal(isLegacyThemeCss(':not(.a,:root,.b) { --textColor: red; }'), false);
        assert.equal(isLegacyThemeCss(''), false);
    });

    it('is not fooled by strings, comments, url() or parentheses', () => {
        assert.equal(
            isLegacyThemeCss(`${LEGACY} .bg { background: url("a --color-demo: 1.jpg"); }`),
            true,
        );
        assert.equal(
            isLegacyThemeCss('.a{content:"/*"} :root{--textColor:white} .b{content:"*/"}'),
            true,
        );
        assert.equal(isLegacyThemeCss(':root{/* note: */--textColor:white}'), true);
        assert.equal(
            isLegacyThemeCss(':root{background:url(data:text/plain,});--textColor:white}'),
            true,
        );
        assert.equal(isLegacyThemeCss(':root{background:URL("a)b.png");--textColor:white}'), true);
        assert.equal(isLegacyThemeCss(':root{background:url(a\\)b);--textColor:white}'), true);
        assert.equal(
            isLegacyThemeCss(':root{--textColor:white;--a:var(--x,foo;--color-fake:red)}'),
            true,
        );
        assert.equal(isLegacyThemeCss(':root{--text\\43 olor:#fff}'), true);
    });

    it('never throws on odd input', () => {
        assert.equal(isLegacyThemeCss(':root{--\\ffffff:x;--textColor:#fff}'), true);
        assert.equal(isLegacyThemeCss('{'.repeat(10_000)), false);
        assert.equal(isLegacyThemeCss(':root{--textColor:#fff'), true);
    });

    it('scans large inline images quickly', () => {
        const started = Date.now();
        const big = `:root{--textColor:#fff;background:url(data:image/png;base64,${'A'.repeat(4_000_000)})}`;
        assert.equal(isLegacyThemeCss(big), true);
        assert.ok(Date.now() - started < 300);
    });
});

describe('themeCompatCss', () => {
    it('maps legacy variables with fallbacks to the default theme', () => {
        const out = themeCompatCss(LEGACY, { hasIframe: false });
        assert.match(
            out,
            /^\/\* MusicFree: theme compatibility \*\/\n@supports \(color: color-mix/,
        );
        assert.match(out, /\n {4}:root:root \{\n/);
        // 没设文字色时取背景的对比色
        assert.match(
            out,
            /--color-text-primary: var\(--textColor, rgb\(from var\(--color-bg-base\) /,
        );
        assert.match(out, /--color-fill-brand: var\(--primaryColor, rgb\(52 211 153\)\);/);
        assert.match(out, /--color-bg-base: var\(--backgroundColor, rgb\(18 18 18\)\);/);
        assert.match(out, /--color-bg-placeholder: var\(--placeholderColor, /);
        // 派生色从映射后的 token 派生，旧变量缺失时整组回到默认主题
        assert.match(
            out,
            /--color-text-muted: color-mix\(in srgb, var\(--color-text-primary\) 60%, transparent\);/,
        );
        assert.match(out, /--color-border-subtle: var\(--dividerColor, color-mix\(/);
    });

    it('uses theme-chosen secondary text, list and panel colors when present', () => {
        const out = themeCompatCss(':root{--textColor:#fff}', { hasIframe: false });
        assert.match(out, /--color-text-secondary: var\(--textSecondaryColor, color-mix\(/);
        // 列表行读的是 surface token
        assert.match(out, /--color-bg-surface: var\(--listHoverColor, /);
        assert.match(out, /--color-bg-surface-raised: var\(--listActiveColor, /);
        // 通用的悬浮、按下、边框从文字色派生：很多旧主题把列表色、分隔线设成 transparent
        for (const token of ['fill-subtle-hover', 'fill-neutral-active', 'border-default']) {
            assert.match(
                out,
                new RegExp(`--color-${token}: color-mix\\(in srgb, var\\(--color-text-primary\\) `),
            );
        }
        assert.equal(
            out.match(/var\(--(listHoverColor|listActiveColor|dividerColor),/g)?.length,
            3,
        );
        // 弹窗优先 backdropColor，否则用压过对比度的背景色
        assert.match(out, /--color-bg-modal: var\(--backdropColor, var\(--mf-compat-surface\)\);/);
    });

    it('adds a default content scrim to legacy and iframe themes', () => {
        assert.match(themeCompatCss(LEGACY, { hasIframe: false }), /--color-bg-content-scrim:/);
        const modernIframe = themeCompatCss(MODERN, { hasIframe: true });
        assert.match(modernIframe, /--color-bg-content-scrim:/);
        assert.doesNotMatch(modernIframe, /--textColor/);
    });

    it('keeps a scrim the theme sets on :root, even conditionally', () => {
        for (const css of [
            `${MODERN} :root { --color-bg-content-scrim: rgba(0,0,0,.2); }`,
            `${MODERN} @media (x) { :root { --color-bg-content-scrim: red; } }`,
            `${MODERN} :root { @media (x) { --color-bg-content-scrim: red } }`,
            `${MODERN} html:root { --color-bg-content-scrim: #000 }`,
            `${MODERN} html/**/:root { --color-bg-content-scrim: #000 }`,
        ]) {
            assert.equal(themeCompatCss(css, { hasIframe: true }), '', css);
        }
        // 写在无关元素上的遮罩传不到内容区，照常给默认值
        assert.match(
            themeCompatCss(`${MODERN} .x { --color-bg-content-scrim: red; }`, { hasIframe: true }),
            /--color-bg-content-scrim:/,
        );
    });

    it('clears the legacy #root background in the lyric window, outside @supports', () => {
        const out = themeCompatCss(LEGACY, { hasIframe: false });
        const rule =
            "body[data-window='lyric'] #root {\n    background: transparent !important;\n}";
        assert.ok(out.includes(rule));
        // 排在 @supports 块闭合之后，旧内核上也生效
        assert.ok(out.indexOf(rule) > out.indexOf('    }\n}'));
        assert.doesNotMatch(themeCompatCss(MODERN, { hasIframe: true }), /data-window='lyric'/);
    });

    it('returns nothing for modern themes without an iframe, or unreadable CSS', () => {
        assert.equal(themeCompatCss(MODERN, { hasIframe: false }), '');
        assert.equal(themeCompatCss('', { hasIframe: false }), '');
        assert.equal(themeCompatCss('{'.repeat(10_000), { hasIframe: true }), '');
    });
});
