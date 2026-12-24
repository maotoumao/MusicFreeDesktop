/**
 * 执行插件的网络请求：授权、排队、超时、重定向、Cookie、内存额度。
 * 走全局 axios，沿用 ProxyManager 设的代理；规则与手机端（pluginrt/PluginHttpExecutor.kt）相同。
 */

import axios from 'axios';
import type { IncomingMessage } from 'http';
import { pipeline } from 'stream';
import type { Readable, Transform } from 'stream';
import zlib from 'zlib';
import type { InstanceId, RequestSpec } from '../protocol';
import { HostQueue } from './hostQueue';
import type { PluginCookies } from './pluginCookies';
import { fromWire, RequestHops, TooManyRedirectsError } from './requestHops';
import { LARGE_BYTES, ResponseBudget, SMALL_BYTES } from './responseBudget';

/** 插件实例的完整身份：哪个运行时、哪个槽、第几代 */
export interface InstanceKey extends InstanceId {
    readonly rt: number;
}

export interface IPluginResponse {
    status: number;
    statusText: string;
    /** 名字小写；set-cookie 每条一个元素 */
    headers: Record<string, string | string[]>;
    finalUrl: string;
    body: ArrayBuffer;
    /** 要文本时给出响应头里的编码，没写是空串；解码在插件线程做 */
    charset?: string;
}

/** code / message 是插件看到的；cause 是真实原因，只供排查 */
export interface IPluginRequestError {
    code: string;
    message: string;
    cause: string;
}

export interface IResponseSink {
    onResponse(to: InstanceKey, rid: number, response: IPluginResponse): void;
    onError(to: InstanceKey, rid: number, error: IPluginRequestError): void;
}

class TooLargeError extends Error {}

/** 与 axios 自己解压时一样，不计较结尾不完整 */
const unzip = () =>
    zlib.createUnzip({
        flush: zlib.constants.Z_SYNC_FLUSH,
        finishFlush: zlib.constants.Z_SYNC_FLUSH,
    });
const DECODERS = new Map<string, () => Transform>([
    ['gzip', unzip],
    ['x-gzip', unzip],
    ['deflate', unzip],
    ['br', zlib.createBrotliDecompress],
]);

/** 插件给的数字可能不是数字，比较时会全部失效 */
const cap = (asked: unknown, max: number) =>
    Number(asked) >= 0 ? Math.min(Number(asked), max) : max;

const instanceOf = ({ rt, pid, igen }: InstanceKey) => `${rt}/${pid}/${igen}`;
const taskOf = (rt: number, rid: number) => `${rt}/${rid}`;

export class PluginHttpExecutor {
    /** 值是插件 id，空串表示不用 Cookie 罐（探测加载） */
    private readonly grants = new Map<string, string>();
    private readonly tasks = new Map<string, Task>();
    private readonly queue = new HostQueue();

    constructor(
        private readonly cookies: PluginCookies,
        private readonly userAgent: string,
        private readonly sink: IResponseSink,
        private readonly budget = new ResponseBudget(),
        private readonly hardLimitMs = 120_000,
    ) {}

    grant(instance: InstanceKey, pluginId: string): void {
        this.grants.set(instanceOf(instance), pluginId);
    }

    revoke(instance: InstanceKey): void {
        const id = instanceOf(instance);
        this.grants.delete(id);
        this.dropTasks((task) => instanceOf(task.from) === id);
    }

    revokeRuntime(rt: number): void {
        for (const id of this.grants.keys()) if (id.startsWith(`${rt}/`)) this.grants.delete(id);
        this.dropTasks((task) => task.from.rt === rt);
    }

    execute(from: InstanceKey, rid: number, spec: RequestSpec, body: Buffer | null): void {
        const pluginId = this.grants.get(instanceOf(from));
        const key = taskOf(from.rt, rid);
        if (pluginId === undefined || this.tasks.has(key)) return;
        const task = new Task(from, rid, spec, {
            lease: this.budget.lease(),
            queue: this.queue,
            sink: this.sink,
            hardLimitMs: this.hardLimitMs,
            onRelease: () => this.tasks.delete(key),
        });
        this.tasks.set(key, task);
        const jar = spec.withCredentials && pluginId ? this.cookies.jar(pluginId) : null;
        void task.run(() => new RequestHops({ ...spec, body }, jar, this.userAgent));
    }

    abort(rt: number, rid: number): void {
        this.tasks.get(taskOf(rt, rid))?.cancel();
    }

    /** 插件侧已取走响应，占的额度可以还了 */
    acknowledge(rt: number, rid: number): void {
        this.tasks.get(taskOf(rt, rid))?.acknowledge();
    }

    private dropTasks(matches: (task: Task) => boolean): void {
        for (const task of [...this.tasks.values()]) if (matches(task)) task.drop();
    }
}

interface ITaskContext {
    lease: ReturnType<ResponseBudget['lease']>;
    queue: HostQueue;
    sink: IResponseSink;
    hardLimitMs: number;
    onRelease: () => void;
}

class Task {
    private readonly controller = new AbortController();
    private readonly submittedAt = performance.now();
    private readonly limit: number;
    private deadline: ReturnType<typeof setTimeout> | null = null;
    private begun = false;
    /** 已给过回应，或插件已不要了 */
    private settled = false;
    private released = false;

    constructor(
        readonly from: InstanceKey,
        private readonly rid: number,
        private readonly spec: RequestSpec,
        private readonly context: ITaskContext,
    ) {
        this.limit = cap(spec.maxContentLength ?? LARGE_BYTES, LARGE_BYTES);
    }

    async run(createHops: () => RequestHops): Promise<void> {
        this.expireAfter(this.context.hardLimitMs);
        try {
            const hops = createHops();
            while (await this.hop(hops));
        } catch (error) {
            if (error instanceof TooManyRedirectsError)
                this.fail(
                    error,
                    'ERR_FR_TOO_MANY_REDIRECTS',
                    'Maximum number of redirects exceeded',
                );
            else if (error instanceof TooLargeError)
                this.fail(
                    error,
                    'ERR_BAD_RESPONSE',
                    `maxContentLength size of ${this.limit} exceeded`,
                );
            else this.fail(error);
        }
    }

    cancel(): void {
        if (this.settled) return;
        this.settled = true;
        this.release();
    }

    /** 还没送出响应的确认不算数 */
    acknowledge(): void {
        if (this.settled) this.release();
    }

    /** 实例没了：不管到哪一步都收回 */
    drop(): void {
        this.settled = true;
        this.release();
    }

    /** 走一跳；返回是否要继续跟随重定向 */
    private async hop(hops: RequestHops): Promise<boolean> {
        const { method, url, headers, body } = hops.current();
        const leave = await this.context.queue.enter(url.hostname, this.controller.signal);
        try {
            this.begin();
            const { data, ...response } = await axios.request<IncomingMessage>({
                method,
                url: url.href,
                // 没写的头不让 axios 补默认值；压缩格式与手机端相同，分段读取要原样的字节
                headers: {
                    accept: false,
                    'content-type': false,
                    ...headers,
                    'accept-encoding': headers.range ? 'identity' : 'gzip',
                },
                data: body ?? undefined,
                transformRequest: (raw) => raw,
                responseType: 'stream',
                decompress: false,
                maxRedirects: 0,
                maxBodyLength: Infinity,
                validateStatus: () => true,
                timeout: 0,
                // 用户设了代理就只走它，不让 axios 再去读环境变量里的
                proxy: axios.defaults.httpAgent ? false : undefined,
                family: this.spec.family as 4 | 6 | undefined,
                signal: this.controller.signal,
            });
            if (hops.advance(response.status, response.headers)) {
                // 剩下的内容不要了：接着读的话，慢的会一直占着连接
                data.on('error', () => {}).destroy();
                return true;
            }
            const received = this.decode(response.headers, data, response.status);
            const content = await this.read(received.body, received.headers);
            this.deliver({
                status: response.status,
                statusText: response.statusText,
                headers: received.headers,
                finalUrl: url.href,
                body: content,
            });
            return false;
        } finally {
            leave();
        }
    }

    /** 轮到执行时才开始算插件自己的时限，同主机排队的时间不算；总的不超过硬顶 */
    private begin(): void {
        if (this.begun) return;
        this.begun = true;
        const { timeout } = this.spec;
        if (timeout > 0 && timeout < this.hardLimitLeft()) this.expireAfter(timeout);
    }

    /** 硬顶从提交算起，包括响应送出后等确认的时间 */
    private hardLimitLeft(): number {
        return this.context.hardLimitMs - (performance.now() - this.submittedAt);
    }

    private decode(raw: Record<string, unknown>, stream: IncomingMessage, status: number) {
        const headers: IPluginResponse['headers'] = {};
        for (const [name, value] of Object.entries({ ...raw }))
            headers[name.toLowerCase()] = Array.isArray(value)
                ? value.map((item) => fromWire(String(item)))
                : fromWire(String(value));
        const createDecoder = DECODERS.get(String(headers['content-encoding']).toLowerCase());
        const hasBody = this.spec.method !== 'HEAD' && status !== 204 && status !== 304;
        if (!hasBody || !createDecoder) return { headers, body: stream as Readable };
        // 解压后这两个头就不对了
        delete headers['content-encoding'];
        delete headers['content-length'];
        const decoder = createDecoder();
        // 解码器提前结束（出错、取消）时把连接也断掉
        pipeline(stream, decoder, () => {});
        return { headers, body: decoder as Readable };
    }

    /** 边读边查上限；读满基础额度后要拿到大额度才继续 */
    private async read(
        stream: Readable,
        headers: IPluginResponse['headers'],
    ): Promise<ArrayBuffer> {
        const abort = () => stream.destroy(new Error('canceled'));
        this.controller.signal.addEventListener('abort', abort, { once: true });
        try {
            if (this.spec.method !== 'HEAD' && Number(headers['content-length']) > this.limit)
                throw new TooLargeError();
            await this.acquire('small');
            const chunks: Buffer[] = [];
            let total = 0;
            for await (const chunk of stream as AsyncIterable<Buffer>) {
                const before = total;
                total += chunk.length;
                if (total > this.limit) throw new TooLargeError();
                if (before <= SMALL_BYTES && total > SMALL_BYTES) await this.acquire('large');
                chunks.push(chunk);
            }
            const content = new Uint8Array(total);
            let offset = 0;
            for (const chunk of chunks) {
                content.set(chunk, offset);
                offset += chunk.length;
            }
            return content.buffer;
        } finally {
            this.controller.signal.removeEventListener('abort', abort);
            stream.destroy();
        }
    }

    private async acquire(quota: 'small' | 'large'): Promise<void> {
        if (!(await this.context.lease.acquire(quota))) throw new Error('canceled');
    }

    private deliver(response: IPluginResponse): void {
        if (this.settled) return;
        this.settled = true;
        // 之后只等插件侧确认，插件自己的时限不再适用
        this.expireAfter(this.hardLimitLeft());
        if (this.spec.responseType === 'text') {
            const type = String(response.headers['content-type'] ?? '');
            response.charset = /charset\s*=\s*["']?([^\s;"']+)/i.exec(type)?.[1] ?? '';
        }
        this.context.sink.onResponse(this.from, this.rid, response);
    }

    private fail(error: unknown, code = 'ERR_NETWORK', message = 'Network Error'): void {
        if (this.settled) return;
        this.settled = true;
        this.release();
        this.context.sink.onError(this.from, this.rid, { code, message, cause: String(error) });
    }

    private expireAfter(ms: number): void {
        if (this.released) return;
        clearTimeout(this.deadline);
        // 响应已经送出的只收回额度，不再报错
        this.deadline = setTimeout(() => {
            this.fail(new Error('timeout'));
            this.release();
        }, ms);
    }

    private release(): void {
        if (this.released) return;
        this.released = true;
        clearTimeout(this.deadline);
        this.context.lease.close();
        this.controller.abort();
        this.context.onRelease();
    }
}
