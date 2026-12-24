/**
 * windowChrome — 主窗口标题栏与关窗行为的平台差异
 *
 *  - Windows：无边框，渲染层自绘最小化 / 最大化 / 关闭（WindowControls）
 *  - macOS：隐藏标题栏，保留原生红绿灯；关窗只隐藏，Cmd+Q / 托盘菜单才退出
 *  - Linux：Window Controls Overlay，按钮由系统绘制，数量和左右跟随桌面环境
 *    （GNOME 默认只有关闭，KDE / Ubuntu 是三个）
 *
 * 红绿灯坐标和 WCO 高度都按渲染层顶栏高度（--size-topbar-h: 64px）对齐，改一边要同步另一边；
 * 渲染层的避让见 Sidebar / FullscreenPlayer 样式。
 */

import { app } from 'electron';
import type { BrowserWindow, BrowserWindowConstructorOptions } from 'electron';

import appConfig from '@infra/appConfig/main';

/** 渲染层顶栏高度 */
const TITLEBAR_HEIGHT = 64;

/** 主窗口 BrowserWindow 参数里与标题栏有关的部分 */
function getMainWindowChromeOptions(): BrowserWindowConstructorOptions {
    switch (process.platform) {
        case 'darwin':
            // 红绿灯按钮 14×14（macOS 26 实测），y = (64 - 14) / 2，圆点中心落在顶栏中线
            return {
                titleBarStyle: 'hidden',
                trafficLightPosition: { x: 20, y: 25 },
                // 不改外观，只为让样式能用 titlebar-area-x 判断有没有红绿灯（全屏时会清空，Electron 22 除外）
                titleBarOverlay: true,
            };
        case 'linux':
            return {
                titleBarStyle: 'hidden',
                titleBarOverlay: {
                    height: TITLEBAR_HEIGHT,
                    // 透明：透出下面的主题背景
                    color: '#00000000',
                    // 背景透明时 Electron 会按黑底自动算出偏白的图标色，浅色主题下看不清；
                    // 中性灰在内置深色、浅色主题的纯色背景上对比度在 3:1 以上
                    // （播放页背景取自封面，浅色封面下会偏低）
                    symbolColor: '#808086',
                },
                // 与歌词窗、迷你窗一样保持直角（Electron 43 起 Linux 无边框窗口默认圆角）
                roundedCorners: false,
            };
        default:
            return { frame: false };
    }
}

/**
 * 隐藏窗口。macOS 原生全屏下直接 hide() 会留下一个黑色的空桌面，先退出全屏再隐藏。
 * 主窗口的关窗、进入迷你模式走这里。
 */
function hideExitingFullScreen(win: BrowserWindow): void {
    if (process.platform === 'darwin' && win.isFullScreen()) {
        win.once('leave-full-screen', () => win.hide());
        win.setFullScreen(false);
    } else {
        win.hide();
    }
}

/**
 * 主窗口 close 事件里的平台差异。返回 true 表示已处理，调用方不再走通用逻辑。
 *
 *  - macOS：关窗只隐藏，不看「关闭按钮行为」
 *  - Linux：关闭按钮由系统绘制，不再经过渲染层的 exitApp；设置为退出时这里直接退出，
 *    否则歌词窗开着时只会关掉主窗口，应用不退出
 */
function handleMainWindowClose(
    event: Electron.Event,
    win: BrowserWindow,
    isQuitting: boolean,
): boolean {
    if (isQuitting) return false;

    if (process.platform === 'darwin') {
        event.preventDefault();
        hideExitingFullScreen(win);
        return true;
    }

    if (
        process.platform === 'linux' &&
        appConfig.getConfigByKey('normal.closeBehavior') === 'exit_app'
    ) {
        event.preventDefault();
        // 等这次 close 事件结束再退出，不在回调里嵌套触发第二次 close
        setImmediate(() => app.quit());
        return true;
    }

    return false;
}

export { getMainWindowChromeOptions, handleMainWindowClose, hideExitingFullScreen };
