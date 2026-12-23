/**
 * pluginHost — 主进程层
 *
 * 职责:
 *  1. 在隐藏窗口里按需建 / 关插件运行时（每个一个 Worker），收发消息
 *  2. 盯着卡死、加载超时、崩溃，出事就销毁并上报最后在跑的插件
 *  3. 代插件发网络请求（插件自己不能联网）
 *
 * rt 由调用方分配，每次新建都用新号；pid / igen 是运行时内的插件实例身份，0 / 0 表示运行时本身。
 */

import path from 'path';
import type { IPluginHostListener, PluginRuntimeFault } from '@appTypes/infra/pluginHost';
import type { IWorkerInput, IWorkerOutput } from '../common/constant';
import { Heartbeat } from './heartbeat';
import { HostWindow } from './hostWindow';
import { PluginHttpExecutor } from './http/executor';
import type { InstanceKey } from './http/executor';
import { PluginCookies } from './http/pluginCookies';
import { RUNTIME_ID } from './protocol';
import type { HostMessage, InstanceId } from './protocol';
import { decode } from './wire';

const COOKIE_DIR_NAME = 'musicfree-plugin-cookies';
/** 心跳用负号，和调用方自己发的 ping 分开 */
const HEARTBEAT_SEQ = -1;

export class PluginHost {
    private listener: IPluginHostListener | null = null;
    /** 每个运行时最后在跑的实例 */
    private readonly runners = new Map<number, InstanceId>();
    private window: HostWindow;
    private cookies: PluginCookies;
    private http: PluginHttpExecutor;
    private readonly heartbeat = new Heartbeat({
        isWaiting: () => this.window.isLoading,
        ping: (rt) => this.post(rt, { t: 'ping', seq: HEARTBEAT_SEQ }),
        onStuck: (rt, kind) => this.fail(rt, kind, 'not responding'),
    });

    /** 要在 app ready 之前调用 */
    prepare(): void {
        HostWindow.declareScheme();
    }

    /** 要在任何窗口创建之前调用 */
    setup(): void {
        const { appPath, appVersion } = globalContext;
        this.cookies = new PluginCookies(path.join(appPath.userData, COOKIE_DIR_NAME));
        this.http = new PluginHttpExecutor(this.cookies, `MusicFree/${appVersion}`, {
            onResponse: ({ rt, pid, igen }, rid, { body, charset, ...response }) =>
                this.send(rt, { t: 'response', pid, igen, rid, ...response }, { body, charset }),
            onError: ({ rt, pid, igen }, rid, error) =>
                this.post(rt, { t: 'requestError', pid, igen, rid, ...error }),
        });
        this.window = new HostWindow({
            assetDir: path.join(appPath.res, 'pluginRuntime'),
            onMessage: (rt, output) => this.receive(rt, output),
            onWorkerError: (rt, message) => this.onWorkerError(rt, message),
            onCrash: (detail) => {
                for (const rt of [...this.runners.keys()]) this.fail(rt, 'crash', detail);
            },
            onClosed: () => this.releaseAll(),
        });
        this.window.setup();
        this.heartbeat.setup();
    }

    setListener(listener: IPluginHostListener): void {
        this.listener = listener;
    }

    open(rt: number): void {
        this.runners.set(rt, RUNTIME_ID);
        this.heartbeat.watch(rt);
        this.window.send({ op: 'open', rt });
    }

    /** rt 不存在时忽略 */
    post(rt: number, message: HostMessage): void {
        this.send(rt, message);
    }

    /** 立即返回：打断正在跑的代码、取消全部在途请求 */
    close(rt: number): void {
        if (this.release(rt)) this.window.send({ op: 'close', rt });
    }

    /** 允许实例发请求；pluginId 决定用哪个 Cookie 罐，空串表示不用 */
    grantNetwork(rt: number, { pid, igen }: InstanceId, pluginId: string): void {
        this.http.grant({ rt, pid, igen }, pluginId);
    }

    revokeNetwork(rt: number, { pid, igen }: InstanceId): void {
        this.http.revoke({ rt, pid, igen });
    }

    /** 卸载插件时删除它的 Cookie */
    clearCookies(pluginId: string): void {
        this.cookies.clear(pluginId);
    }

    dispose(): void {
        this.releaseAll();
        // 没拿到单实例锁时还没 setup 就退出
        this.window?.destroy();
        this.cookies?.flush();
    }

    private send(rt: number, message: object, extra?: Omit<IWorkerInput, 'json'>): void {
        if (!this.runners.has(rt)) return;
        this.window.send({
            op: 'post',
            rt,
            input: { json: JSON.stringify(message), ...extra },
        });
    }

    /** 消息内容都由插件控制：不成样子的丢掉，不能让异常冒到主进程 */
    private receive(rt: number, output: IWorkerOutput): void {
        try {
            this.dispatch(rt, output);
        } catch (error) {
            console.warn('[PluginHost] Dropped a malformed message:', error);
        }
    }

    private dispatch(rt: number, { pid, igen, json, binary }: IWorkerOutput): void {
        // 已销毁的运行时的迟到消息
        if (!this.runners.has(rt)) return;
        const from: InstanceKey = { rt, pid, igen };
        const message = decode(json, binary);
        if (!message) return;
        switch (message.t) {
            case 'request': {
                const { rid, body } = message;
                const text = typeof body === 'string' ? Buffer.from(body) : null;
                return this.http.execute(from, rid, message, binary ? Buffer.from(binary) : text);
            }
            case 'abort':
                return this.http.abort(rt, message.rid);
            case 'responseAck':
                return this.http.acknowledge(rt, message.rid);
            case 'slice':
                this.runners.set(rt, { pid, igen });
                return;
            case 'pong':
                if (message.seq === HEARTBEAT_SEQ) return this.heartbeat.onPong(rt);
                break;
            case 'ready':
                this.heartbeat.onReady(rt);
                break;
            case 'loadStart':
                this.heartbeat.onLoading(rt, true);
                this.runners.set(rt, { pid, igen });
                break;
            case 'loaded':
            case 'loadError':
                this.heartbeat.onLoading(rt, false);
                break;
        }
        this.listener?.onMessage(rt, { pid, igen }, message);
    }

    /** 前导没起来才算故障；之后的多半是插件回调里没接住的异常 */
    private onWorkerError(rt: number, message: string): void {
        if (this.heartbeat.isReady(rt)) console.warn('[PluginHost] Uncaught in plugin:', message);
        else this.fail(rt, 'start', message);
    }

    private fail(
        rt: number,
        kind: PluginRuntimeFault,
        detail: string,
        by = this.runners.get(rt),
    ): void {
        if (!this.runners.has(rt)) return;
        // 窗口都没了就不用再叫它关
        if (kind === 'crash') this.release(rt);
        else this.close(rt);
        this.listener?.onFault(rt, kind, by, detail);
    }

    private releaseAll(): void {
        for (const rt of [...this.runners.keys()]) this.release(rt);
    }

    private release(rt: number): boolean {
        this.heartbeat.unwatch(rt);
        this.http.revokeRuntime(rt);
        return this.runners.delete(rt);
    }
}

const pluginHost = new PluginHost();
export default pluginHost;
