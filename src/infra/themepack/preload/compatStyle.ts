/**
 * themepack — 主题兼容段的注入（主窗口、辅助窗口共用）
 *
 * 兼容段（旧版主题变量映射、内容区遮罩默认值，见 common/themeCompat）放在主题 <style> 后面的
 * 单独节点里：注入时按主题原始 CSS 生成，缓存里存的仍是原始 CSS，已缓存的主题升级后同样生效；
 * 主题 CSS 写坏了也吞不掉兼容段。
 */
import { themeCompatCss } from '../common/themeCompat';

const COMPAT_STYLE_NODE_ID = 'themepack-style-compat';

/** 按主题原始 CSS 生成兼容段，放在主题 <style> 节点后面（主题节点还没插入文档时等它插入） */
export function injectCompatStyle(
    themeStyleNode: HTMLStyleElement,
    rawCss: string,
    hasIframe: boolean,
): void {
    let node = document.getElementById(COMPAT_STYLE_NODE_ID) as HTMLStyleElement | null;
    if (!node) {
        node = document.createElement('style');
        node.id = COMPAT_STYLE_NODE_ID;
    }
    node.textContent = themeCompatCss(rawCss, { hasIframe });

    const compatNode = node;
    const place = () => {
        if (compatNode.previousElementSibling !== themeStyleNode) themeStyleNode.after(compatNode);
    };
    if (themeStyleNode.isConnected) {
        place();
    } else {
        // 主题节点在 DOMContentLoaded 时插入（先注册的监听先执行），之后紧跟着放兼容段
        document.addEventListener('DOMContentLoaded', place, { once: true });
    }
}

/** 移除兼容段 */
export function removeCompatStyle(): void {
    document.getElementById(COMPAT_STYLE_NODE_ID)?.remove();
}

/** 主题节点存在时注入兼容段，否则移除（辅助窗口按缓存同步用） */
export function syncCompatStyle(
    themeStyleNode: HTMLStyleElement | null,
    rawCss: string,
    hasIframe: boolean,
): void {
    if (themeStyleNode) {
        injectCompatStyle(themeStyleNode, rawCss, hasIframe);
    } else {
        removeCompatStyle();
    }
}
