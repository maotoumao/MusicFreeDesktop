import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router';

/**
 * 按插件分 Tab 的页面（排行榜、热门歌单）当前选中的插件 hash，记在路由 state 里。
 * 切换时替换当前历史记录、不新增，进详情页再后退能回到原来的插件；
 * 从侧栏进入时没有 state，返回空串，由页面回落到第一个插件。
 */
export function useRouteActivePlugin(): [string, (hash: string) => void] {
    const location = useLocation();
    const navigate = useNavigate();
    const stored = (location.state as { pluginHash?: unknown } | null)?.pluginHash;
    const activeHash = typeof stored === 'string' ? stored : '';

    const setActiveHash = useCallback(
        (hash: string) => {
            navigate(location.pathname, { replace: true, state: { pluginHash: hash } });
        },
        [navigate, location.pathname],
    );

    return [activeHash, setActiveHash];
}
