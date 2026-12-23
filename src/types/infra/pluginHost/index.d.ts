/**
 * PluginHost — 插件运行时宿主
 *
 * 只管 Worker、超时和网络，不懂插件业务；接口与手机端的插件运行时桥相同。
 */

import type { InstanceId, RuntimeMessage } from '@infra/pluginHost/main/protocol';

/** 网络消息和心跳由宿主自己处理，到不了上层 */
export type PluginMessage = Exclude<
    RuntimeMessage,
    { t: 'request' | 'abort' | 'responseAck' | 'slice' }
>;

/**
 * start：运行时起不来；load：加载超时；cpu：卡死；
 * crash：插件宿主的渲染进程崩溃，全部运行时都会各报一次
 */
export type PluginRuntimeFault = 'start' | 'load' | 'cpu' | 'crash';

export interface IPluginHostListener {
    /** 消息内容来自插件一侧，字段都要当不可信的用 */
    onMessage(rt: number, from: InstanceId, message: PluginMessage): void;
    /** 运行时已销毁，不会再有消息；by 是最后在跑的实例，0 / 0 表示不知道 */
    onFault(rt: number, kind: PluginRuntimeFault, by: InstanceId, detail: string): void;
}
