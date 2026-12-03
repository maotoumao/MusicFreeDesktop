/**
 * themepack — 旧版主题查询（只给主窗口的主题页用；读文件，不放进辅助窗口也会加载的 compatStyle）
 *
 * 不进通用的主题包解析：主题页按已安装主题的路径单独批量查询，给旧版主题标上徽标。
 */
import fsp from 'fs/promises';
import path from 'path';
import { isLegacyThemeCss } from '../common/themeCompat';

/**
 * 找出其中的旧版主题（只写了 --textColor 等旧变量）。
 * @param themePackPaths 主题包根目录
 * @returns 旧版主题的根目录；index.css 读不了的按非旧版处理
 */
export async function findLegacyThemes(themePackPaths: string[]): Promise<string[]> {
    const flags = await Promise.all(
        themePackPaths.map((themePackPath) =>
            fsp
                .readFile(path.resolve(themePackPath, 'index.css'), 'utf-8')
                .then(isLegacyThemeCss, () => false),
        ),
    );
    return themePackPaths.filter((_, i) => flags[i]);
}
