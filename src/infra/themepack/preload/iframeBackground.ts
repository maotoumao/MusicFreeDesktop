/**
 * themepack — 动态背景 iframe（只在主窗口）
 *
 * - applyIframe / destroyIframe：带代际计数，读本地 HTML 回来时已切了主题或重新加载就丢弃结果；
 *   销毁时移除所有同 id 的节点（并发加载可能留下多个）。本地 HTML 读不了时不加 iframe，不让启动失败。
 * - setNoBackdrop：动态背景每帧重绘，叠在上面的 backdrop-filter 每帧都要重算模糊，GPU 开销大。
 *   带 iframe 的主题只关 backdrop-filter（见 bootstrap/themeExtras.scss），全屏播放器背景等 filter 模糊不受影响。
 */
import fsp from 'fs/promises';
import type { IThemePack } from '@appTypes/infra/themepack';
import { THEMEPACK_IFRAME_NODE_ID } from '../common/constant';
import { Generation } from '../common/generation';

const NO_BACKDROP_CLASS = 'no-backdrop';

/** 主题包路径处理和 blurHash 占位层（在 preload/main 里） */
export interface IIframeDeps {
    resolveThemePath(rawPath: string, basePath: string): string | null;
    replaceAlias(rawText: string, basePath: string): string;
    removeBlurHash(): void;
}

let noBackdrop = false;

export function setNoBackdrop(enabled: boolean): void {
    noBackdrop = enabled;
    // preload 同步阶段 <html> 可能还没创建；回调里读最新的状态
    const apply = () => document.documentElement?.classList.toggle(NO_BACKDROP_CLASS, noBackdrop);
    if (document.documentElement) {
        apply();
    } else {
        document.addEventListener('DOMContentLoaded', apply, { once: true });
    }
}

/** 当前 iframe 的代际：每次销毁都递增，异步加载回来时代际变了就丢弃结果 */
const iframeGeneration = new Generation();

/** 移除背景 iframe（并发加载可能留下多个同 id 节点，全部移除） */
export function destroyIframe(): void {
    iframeGeneration.bump();
    document
        .querySelectorAll(`iframe#${THEMEPACK_IFRAME_NODE_ID}`)
        .forEach((node) => node.remove());
}

/**
 * 创建背景 iframe。
 * 本地 HTML 使用 srcdoc 加载，远程 URL 使用 src。
 * iframe onload 后淡出 blurHash。
 */
export async function applyIframe(themePack: IThemePack, deps: IIframeDeps): Promise<void> {
    destroyIframe();
    const generation = iframeGeneration.current;

    if (!themePack.iframe?.app) return;

    const iframeSource = themePack.iframe.app;
    const iframe = document.createElement('iframe');
    iframe.id = THEMEPACK_IFRAME_NODE_ID;
    iframe.setAttribute('scrolling', 'no');
    iframe.setAttribute('frameborder', '0');
    // sandbox: 允许脚本执行（动画）但限制同源访问，防止主题包访问父窗口 API
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('allow', 'autoplay; fullscreen'); // 允许自动播放和全屏（如果主题需要）
    iframe.style.cssText = [
        'position: fixed',
        'top: 0',
        'left: 0',
        'width: 100%',
        'height: 100%',
        'border: none',
        'z-index: 0',
        'pointer-events: none',
        'opacity: 0',
        'transition: opacity 0.3s ease-in',
    ].join(';');

    iframe.onload = () => {
        iframe.style.opacity = '1';
        deps.removeBlurHash();
    };

    if (iframeSource.startsWith('http://') || iframeSource.startsWith('https://')) {
        iframe.src = iframeSource;
    } else {
        // 本地文件路径 — 安全解析后读取并注入
        const htmlPath = deps.resolveThemePath(iframeSource, themePack.path);
        if (htmlPath) {
            let rawHtml: string;
            try {
                rawHtml = await fsp.readFile(htmlPath, 'utf-8');
            } catch (e) {
                // 动态背景文件缺失或读不了：不加 iframe，保留主题其余部分
                if (iframeGeneration.isCurrent(generation)) {
                    console.warn('[themepack] failed to load iframe html', htmlPath, e);
                    deps.removeBlurHash();
                }
                return;
            }
            // 读文件期间又切了主题或重新加载 → 这次结果已过期
            if (!iframeGeneration.isCurrent(generation)) return;
            iframe.srcdoc = deps.replaceAlias(rawHtml, themePack.path);
        }
    }

    document.body.prepend(iframe);
}
