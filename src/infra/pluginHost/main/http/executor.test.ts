import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import nodeHttp from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import axios from 'axios';
import { PluginHttpExecutor } from './executor';
import type { InstanceKey, IPluginRequestError, IPluginResponse } from './executor';
import { PluginCookies } from './pluginCookies';
import { ResponseBudget } from './responseBudget';
import type { RequestSpec } from '../protocol';

// 与手机端 PluginHttpExecutorTest.kt 对应，两边规则要一致

type Handler = (req: nodeHttp.IncomingMessage, res: nodeHttp.ServerResponse, body: string) => void;
interface IReceived {
    method: string;
    url: string;
    headers: nodeHttp.IncomingHttpHeaders;
    body: string;
}

const ME: InstanceKey = { rt: 1, pid: 1, igen: 1 };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 本机服务，记下收到的请求 */
async function serve(t: test.TestContext, handler: Handler) {
    const received: IReceived[] = [];
    const stats = { active: 0, peak: 0 };
    const server = nodeHttp.createServer((req, res) => {
        stats.peak = Math.max(stats.peak, ++stats.active);
        res.on('close', () => stats.active--);
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
            const body = Buffer.concat(chunks).toString();
            received.push({ method: req.method, url: req.url, headers: req.headers, body });
            handler(req, res, body);
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, port, received, stats };
}

function create(
    t: test.TestContext,
    options: { budget?: ResponseBudget; hardLimitMs?: number; directory?: string } = {},
) {
    const directory =
        options.directory ?? fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-cookies-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const cookies = new PluginCookies(directory, 20);
    const results: { rid: number; response?: IPluginResponse; error?: IPluginRequestError }[] = [];
    let wake = () => {};
    const push = (result: (typeof results)[number]) => {
        results.push(result);
        wake();
    };
    const executor = new PluginHttpExecutor(
        cookies,
        'MusicFree/1',
        {
            onResponse: (_to, rid, response) => push({ rid, response }),
            onError: (_to, rid, error) => push({ rid, error }),
        },
        options.budget,
        options.hardLimitMs,
    );
    executor.grant(ME, 'p');
    t.after(() => executor.revokeRuntime(ME.rt));
    let rid = 0;
    const next = async (ms = 3000) => {
        const until = Date.now() + ms;
        while (!results.length && Date.now() < until)
            await Promise.race([new Promise<void>((resolve) => (wake = resolve)), sleep(20)]);
        return results.shift();
    };
    return {
        executor,
        cookies,
        next,
        send(url: string, spec: Partial<RequestSpec> = {}, from = ME) {
            const full: RequestSpec = {
                kind: 'axios',
                method: 'GET',
                url,
                headers: {},
                body: null,
                timeout: 0,
                withCredentials: true,
                responseType: 'text',
                ...spec,
            };
            const body = full.body === null ? null : Buffer.from(full.body as string);
            executor.execute(from, ++rid, full, body);
            return rid;
        },
        async response() {
            const result = await next();
            assert.ok(result?.response, `应有响应，实际 ${result?.error?.cause}`);
            executor.acknowledge(ME.rt, result.rid);
            return { ...result.response, text: Buffer.from(result.response.body).toString() };
        },
        async failure() {
            const result = await next();
            assert.ok(result?.error, '应当失败');
            return result.error;
        },
    };
}

test('请求原样发出，响应按约定交回', async (t) => {
    const server = await serve(t, (_req, res) => {
        res.setHeader('Set-Cookie', ['a=1; Expires=Wed, 01 Jan 2070 00:00:00 GMT', 'b=2']);
        res.setHeader('X-Name', Buffer.from('歌', 'utf-8').toString('latin1'));
        res.setHeader('Content-Type', 'text/plain; charset="GBK"');
        res.writeHead(201, 'Made').end('ok');
    });
    const http = create(t);
    http.send(`${server.url}/a?b=中`, {
        method: 'POST',
        headers: { 'x-q': '歌\r\n', 'bad name': '1', 'accept-encoding': 'br' },
        body: 'k=v',
    });
    const response = await http.response();
    assert.deepEqual(
        [response.status, response.statusText, response.text, response.charset],
        [201, 'Made', 'ok', 'GBK'],
    );
    assert.deepEqual(response.headers['set-cookie'], [
        'a=1; Expires=Wed, 01 Jan 2070 00:00:00 GMT',
        'b=2',
    ]);
    assert.equal(response.headers['x-name'], '歌');
    assert.equal(response.finalUrl, `${server.url}/a?b=%E4%B8%AD`);
    const [{ method, headers, body }] = server.received;
    assert.deepEqual([method, body], ['POST', 'k=v']);
    assert.equal(Buffer.from(headers['x-q'] as string, 'latin1').toString(), '歌');
    // axios 不许补默认的 accept / content-type
    assert.deepEqual(
        ['badname', 'user-agent', 'accept-encoding', 'accept', 'content-type'].map(
            (name) => headers[name],
        ),
        ['1', 'MusicFree/1', 'gzip', undefined, undefined],
    );
});

test('GET 不带请求体，POST 没有内容也能发', async (t) => {
    const server = await serve(t, (_req, res) => res.end());
    const http = create(t);
    http.send(server.url, { body: 'x', headers: { 'content-length': '9' } });
    await http.response();
    http.send(server.url, { method: 'POST' });
    await http.response();
    assert.deepEqual(
        server.received.map(({ body, headers }) => [body, headers['content-length']]),
        [
            ['', undefined],
            ['', '0'],
        ],
    );
});

test('自动解压，去掉已经不对的头；HEAD 和坏数据不出岔子', async (t) => {
    const server = await serve(t, (req, res) => {
        const encoding = req.url.slice(1);
        const encode = {
            gzip: zlib.gzipSync,
            deflate: zlib.deflateSync,
            br: zlib.brotliCompressSync,
        };
        const body = encode[encoding as keyof typeof encode]?.('歌词') ?? Buffer.from('broken');
        res.writeHead(200, {
            'content-encoding': encoding === 'bad' ? 'gzip' : encoding,
            'content-length': body.length,
        });
        res.end(req.method === 'HEAD' ? undefined : body);
    });
    const http = create(t);
    for (const encoding of ['gzip', 'deflate', 'br']) {
        http.send(`${server.url}/${encoding}`);
        const { text, headers } = await http.response();
        assert.deepEqual(
            [text, headers['content-encoding'], headers['content-length']],
            ['歌词', undefined, undefined],
        );
    }
    http.send(`${server.url}/gzip`, { method: 'HEAD' });
    assert.equal((await http.response()).text, '');
    http.send(`${server.url}/bad`);
    assert.equal((await http.failure()).code, 'ERR_NETWORK');
});

test('失败都是 ERR_NETWORK，真实原因在 cause', async (t) => {
    const server = await serve(t, () => {});
    const http = create(t);
    for (const [url, timeout] of [
        ['ftp://a/', 0],
        ['data:text/plain,1', 0],
        ['not a url', 0],
        ['http://127.0.0.1:1/', 0],
        [server.url, 50],
    ] as const) {
        http.send(url, { timeout });
        const { code, message, cause } = await http.failure();
        assert.deepEqual([code, message], ['ERR_NETWORK', 'Network Error']);
        assert.ok(cause);
    }
});

test('插件的时限覆盖整条重定向链和响应体', async (t) => {
    const server = await serve(t, (req, res) => {
        if (req.url === '/body') res.writeHead(200).write('x');
        else setTimeout(() => res.writeHead(302, { location: '/again' }).end(), 60);
    });
    const http = create(t);
    for (const url of ['/', '/body']) {
        const start = Date.now();
        http.send(server.url + url, { timeout: 200 });
        assert.equal((await http.failure()).code, 'ERR_NETWORK');
        assert.ok(Date.now() - start < 600);
    }
});

test('同一主机最多 5 个并发，排队不算进插件的时限，但不超过硬顶', async (t) => {
    const server = await serve(t, (_req, res) => setTimeout(() => res.end(), 150));
    const http = create(t);
    for (let i = 0; i < 20; i++) http.send(server.url, { timeout: 400 });
    for (let i = 0; i < 20; i++) await http.response();
    assert.equal(server.stats.peak, 5);

    const limited = create(t, { hardLimitMs: 220 });
    for (let i = 0; i < 6; i++) limited.send(server.url, { timeout: 200 });
    for (let i = 0; i < 5; i++) await limited.response();
    // 第 6 个 150 ms 时才轮到，只剩 70 ms
    assert.equal((await limited.failure()).code, 'ERR_NETWORK');
});

test('一个主机排满不挡别的主机', async (t) => {
    const slow = await serve(t, () => {});
    const fast = await serve(t, (_req, res) => res.end('ok'));
    const http = create(t);
    for (let i = 0; i < 20; i++) http.send(slow.url);
    http.send(fast.url.replace('127.0.0.1', 'localhost'));
    assert.equal((await http.response()).text, 'ok');
    http.executor.revoke(ME);
});

test('重定向：次数、方法、凭据', async (t) => {
    const ports: Record<string, number> = {};
    const other = await serve(t, (_req, res) =>
        res.writeHead(302, { location: `http://127.0.0.1:${ports.main}/n0` }).end(),
    );
    const server = await serve(t, (req, res) => {
        const count = /^\/n(\d+)$/.exec(req.url)?.[1];
        if (count === '0') return void res.end('end');
        const location = count
            ? `/n${Number(count) - 1}`
            : { '/cross': `http://localhost:${other.port}/back`, '/app': 'app://x' }[req.url];
        res.writeHead(req.url === '/307' ? 307 : 302, { location: location ?? '/n0' }).end();
    });
    ports.main = server.port;
    const http = create(t);
    const go = (url: string, spec: Partial<RequestSpec> = {}) => {
        server.received.length = 0;
        const headers = { cookie: 'k=v', authorization: 't', 'content-type': 'c', host: 'own' };
        http.send(server.url + url, { headers, body: 'b', ...spec });
    };
    go('/n3');
    const { text, finalUrl } = await http.response();
    assert.deepEqual([text, finalUrl], ['end', `${server.url}/n0`]);
    go('/n3', { maxRedirects: 0 });
    assert.equal((await http.response()).status, 302);
    go('/n3', { maxRedirects: 2 });
    assert.deepEqual((({ code, message }) => [code, message])(await http.failure()), [
        'ERR_FR_TOO_MANY_REDIRECTS',
        'Maximum number of redirects exceeded',
    ]);
    go('/n20');
    assert.equal((await http.response()).status, 200);
    go('/n21');
    assert.equal((await http.failure()).code, 'ERR_FR_TOO_MANY_REDIRECTS');
    go('/app');
    assert.equal((await http.response()).status, 302);

    const last = () => server.received[server.received.length - 1];
    go('/302', { method: 'POST' });
    await http.response();
    assert.deepEqual(
        [last().method, last().headers['content-type'], last().headers.cookie, last().body],
        ['GET', undefined, 'k=v', ''],
    );
    go('/307', { method: 'POST' });
    await http.response();
    assert.deepEqual(
        [last().method, last().headers['content-type'], last().body],
        ['POST', 'c', 'b'],
    );
    // 跨站后手写的凭据去掉，跳回来也不再带
    go('/cross');
    await http.response();
    for (const { headers } of [other.received[0], last()])
        assert.deepEqual([headers.cookie, headers.authorization], [undefined, undefined]);
    assert.deepEqual(
        [server.received[0].headers.host, other.received[0].headers.host],
        ['own', `localhost:${other.port}`],
    );
});

test('Cookie 罐：重定向途中生效、按插件隔离、手写优先、可关闭', async (t) => {
    const server = await serve(t, (req, res) => {
        if (req.url === '/set')
            res.writeHead(302, {
                'set-cookie': ['a=1; Path=/; Max-Age=600', 'b=2; Path=/'],
                location: '/',
            });
        res.end();
    });
    const http = create(t);
    const cookie = async (spec: Partial<RequestSpec> = {}, from = ME) => {
        http.send(`${server.url}/`, spec, from);
        await http.response();
        return server.received[server.received.length - 1].headers.cookie;
    };
    http.send(`${server.url}/set`);
    await http.response();
    assert.equal(server.received[1].headers.cookie, 'a=1; b=2');
    assert.equal(await cookie({ headers: { Cookie: 'b=mine; c=中' } }), 'b=mine; c=ä¸­; a=1');
    assert.equal(await cookie({ withCredentials: false }), undefined);
    const other = { ...ME, pid: 2 };
    http.executor.grant(other, 'q');
    assert.equal(await cookie({}, other), undefined);
    const probe = { ...ME, pid: 3 };
    http.executor.grant(probe, '');
    assert.equal(await cookie({}, probe), undefined);
});

test('超过上限按 axios 原文报错', async (t) => {
    const server = await serve(t, (req, res) => {
        if (req.url === '/declared') res.setHeader('content-length', 2000);
        res.end(Buffer.alloc(2000));
    });
    const http = create(t);
    for (const url of ['/', '/declared']) {
        http.send(server.url + url, { maxContentLength: 1999 });
        const { code, message } = await http.failure();
        assert.deepEqual(
            [code, message],
            ['ERR_BAD_RESPONSE', 'maxContentLength size of 1999 exceeded'],
        );
        http.send(server.url + url, { maxContentLength: 2000 });
        assert.equal((await http.response()).body.byteLength, 2000);
    }
});

test('额度等插件确认才还，取消和撤销也还', async (t) => {
    const server = await serve(t, (req, res) => {
        res.end(Buffer.alloc(req.url === '/big' ? 2 << 20 : 1));
    });
    const http = create(t, { budget: new ResponseBudget(2, 1) });
    const first = http.send(`${server.url}/big`);
    assert.ok((await http.next()).response);
    // 大额度被占着：第二个大响应等着，小的照走
    const second = http.send(`${server.url}/big`);
    assert.equal(await http.next(200), undefined);
    http.executor.acknowledge(ME.rt, first);
    http.executor.acknowledge(ME.rt, second);
    assert.equal((await http.next())?.rid, second);
    const third = http.send(`${server.url}/big`);
    assert.equal(await http.next(200), undefined);
    http.executor.abort(ME.rt, third);
    http.send(`${server.url}/`);
    assert.ok((await http.next())?.response);
    http.executor.revoke(ME);
    http.executor.grant(ME, 'p');
    http.send(`${server.url}/big`);
    http.send(`${server.url}/`);
    assert.ok((await http.next())?.response);
    assert.ok((await http.next())?.response);
});

test('没确认的响应到硬顶时收回额度，不再报错', async (t) => {
    const server = await serve(t, (_req, res) => res.end('x'));
    const http = create(t, { budget: new ResponseBudget(1, 1), hardLimitMs: 300 });
    http.send(server.url);
    assert.ok((await http.next())?.response);
    await sleep(100);
    http.send(server.url);
    assert.ok((await http.next())?.response);
    assert.equal(await http.next(400), undefined);
});

test('取消与撤销：读响应体期间也能停，之后没有回应', async (t) => {
    let closed = 0;
    const server = await serve(t, (_req, res) => {
        res.on('close', () => closed++);
        res.write('x');
    });
    const http = create(t);
    const rid = http.send(server.url);
    http.send(server.url);
    await sleep(100);
    http.executor.abort(ME.rt, rid);
    http.executor.revokeRuntime(ME.rt);
    assert.equal(await http.next(200), undefined);
    assert.equal(closed, 2);
    // 没授权的一概不理
    http.send(server.url);
    assert.equal(await http.next(100), undefined);
    assert.equal(server.received.length, 2);
});

test('Cookie 落盘：带期限的重启后还在，会话的不在，清除后不会写回来', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-cookies-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const url = 'https://a.example.com/x/y';
    const names = (cookies: PluginCookies) =>
        cookies
            .jar('p')
            .match(url)
            .map((cookie) => cookie.key);
    const cookies = new PluginCookies(directory, 20);
    cookies
        .jar('p')
        .save(url, [
            'keep=1; Max-Age=600; Path=/',
            'deep=1; Max-Age=600; Path=/x',
            'wide=1; Max-Age=600; Domain=example.com; Path=/',
            'session=1; Path=/',
            'gone=1; Max-Age=0; Path=/',
            'public=1; Domain=com',
            'other=1; Domain=b.com',
        ]);
    assert.deepEqual(names(cookies), ['deep', 'keep', 'wide', 'session']);
    await sleep(60);
    assert.deepEqual(names(new PluginCookies(directory)), ['deep', 'keep', 'wide']);

    cookies.jar('p').save(url, ['late=1; Max-Age=600']);
    cookies.clear('p');
    await sleep(60);
    assert.deepEqual(fs.readdirSync(directory), []);
    assert.deepEqual(names(cookies), []);

    cookies.jar('p').save(url, ['last=1; Max-Age=600; Path=/', 'over=1; Max-Age=600; Path=/']);
    cookies.flush();
    // 落盘的被会话 Cookie 顶掉，重启后不能又冒出来
    cookies.jar('p').save(url, ['over=2; Path=/']);
    cookies.flush();
    assert.deepEqual(names(new PluginCookies(directory)), ['last']);
    fs.writeFileSync(path.join(directory, fs.readdirSync(directory)[0]), '{broken');
    assert.deepEqual(names(new PluginCookies(directory)), []);
});

test('Cookie 的 Max-Age 从收到时算起，不因使用而延长', async (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-cookies-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const url = 'https://a.com/';
    const jar = new PluginCookies(directory).jar('p');
    t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
    jar.save(url, ['a=1; Max-Age=60', 'forever=1; Max-Age=99999999999999999', 'session=1']);
    t.mock.timers.tick(40_000);
    assert.equal(jar.match(url).length, 3);
    t.mock.timers.tick(30_000);
    assert.deepEqual(
        jar.match(url).map((cookie) => cookie.key),
        ['forever', 'session'],
    );
    jar.discard();
});

test('Cookie 满了只挤掉最早的，删除指令不占位置', (t) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-cookies-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const url = 'https://a.com/';
    const jar = new PluginCookies(directory).jar('p');
    const names = () => jar.match(url).map((cookie) => cookie.key);
    for (let i = 0; i < 500; i++) jar.save(url, [`k${i}=1`]);
    jar.save(url, ['missing=1; Max-Age=0']);
    assert.equal(names().length, 500);
    jar.save(url, ['new=1']);
    assert.deepEqual([names().length, names()[0]], [500, 'k1']);
});

test('分段读取不压缩；走应用代理时不看环境变量', async (t) => {
    const server = await serve(t, (_req, res) => res.end('ok'));
    const http = create(t);
    http.send(server.url, { headers: { Range: 'bytes=0-1' } });
    await http.response();
    assert.equal(server.received[0].headers['accept-encoding'], 'identity');

    const envProxy = await serve(t, (_req, res) => res.end('env'));
    process.env.http_proxy = envProxy.url;
    axios.defaults.httpAgent = new nodeHttp.Agent();
    t.after(() => {
        delete process.env.http_proxy;
        axios.defaults.httpAgent = undefined;
    });
    http.send(server.url);
    assert.equal((await http.response()).text, 'ok');
});

test('重定向后不再读上一跳剩下的内容', async (t) => {
    let closed = false;
    const server = await serve(t, (req, res) => {
        if (req.url !== '/slow') return void res.end('end');
        res.on('close', () => (closed = true));
        res.writeHead(302, { location: '/' }).write('x');
    });
    const http = create(t);
    http.send(`${server.url}/slow`);
    assert.equal((await http.next())?.response?.status, 200);
    await sleep(50);
    assert.ok(closed);
});

test('字段不成样子时上限照样有效，不抛错', async (t) => {
    const server = await serve(t, (_req, res) => {
        res.writeHead(200, { 'content-length': 33 << 20 }).write('x');
    });
    const loop = await serve(t, (_req, res) => res.writeHead(302, { location: '/' }).end());
    const http = create(t);
    const bad = (spec: object) => spec as Partial<RequestSpec>;
    http.send(server.url, bad({ maxContentLength: 'abc' }));
    assert.equal((await http.failure()).code, 'ERR_BAD_RESPONSE');
    http.send(loop.url, bad({ maxRedirects: {} }));
    assert.equal((await http.failure()).code, 'ERR_FR_TOO_MANY_REDIRECTS');
    http.send(server.url, bad({ headers: null, method: 5 }));
    assert.equal((await http.failure()).code, 'ERR_NETWORK');
});
