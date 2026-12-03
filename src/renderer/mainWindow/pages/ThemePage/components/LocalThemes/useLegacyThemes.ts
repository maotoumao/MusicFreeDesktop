import { useEffect, useState } from 'react';
import themePack from '@infra/themepack/renderer';
import type { IThemePack } from '@appTypes/infra/themepack';

/** 已安装主题里的旧版主题（路径集合），用来显示旧版徽标；查询失败时不标 */
export function useLegacyThemes(packs: IThemePack[]): Set<string> {
    const [legacyPaths, setLegacyPaths] = useState<Set<string>>(() => new Set());

    useEffect(() => {
        let cancelled = false;
        themePack
            .findLegacyThemes(packs.map((pack) => pack.path))
            .then((paths) => {
                if (!cancelled) setLegacyPaths(new Set(paths));
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [packs]);

    return legacyPaths;
}
