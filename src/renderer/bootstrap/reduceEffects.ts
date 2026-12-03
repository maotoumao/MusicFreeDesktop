/**
 * 「减少视觉特效」开关：打开时给 <html> 加 no-blur，关掉所有模糊（见 global.scss）。
 */
import type { IAppConfig } from '@appTypes/infra/appConfig';

const CONFIG_KEY = 'normal.reduceEffects';
export const REDUCE_EFFECTS_CLASS = 'no-blur';

interface IConfigSource {
    getConfigByKey(key: typeof CONFIG_KEY): IAppConfig[typeof CONFIG_KEY];
    onConfigUpdated(callback: (patch: IAppConfig) => void): void;
}

export function setupReduceEffects(
    root: Pick<HTMLElement, 'classList'>,
    appConfig: IConfigSource,
): void {
    const apply = (enabled: boolean | undefined) =>
        root.classList.toggle(REDUCE_EFFECTS_CLASS, !!enabled);

    apply(appConfig.getConfigByKey(CONFIG_KEY));
    appConfig.onConfigUpdated((patch) => {
        if (CONFIG_KEY in patch) apply(patch[CONFIG_KEY]);
    });
}
