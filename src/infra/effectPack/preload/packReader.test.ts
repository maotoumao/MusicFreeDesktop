import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { writeZip } from './zipWriter';
import { readPack } from './packReader';

/** 引擎能力（正常来自 fx_builtin_list） */
const V = { chainVersion: 1, builtins: new Map() };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfeffect-test-'));

/** 单声道 PCM16 wav */
function wav(seconds: number, sampleRate = 8000): Buffer {
    const n = Math.round(seconds * sampleRate);
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(1000 * Math.exp(-i / 500)), 44 + i * 2);
    return buf;
}

let counter = 0;
async function makePack(entries: Record<string, string | Buffer>): Promise<string> {
    const dir = path.join(tmp, `case${counter++}`);
    fs.mkdirSync(dir, { recursive: true });
    const sources = Object.entries(entries).map(([name, content]) => {
        if (typeof content === 'string') return { name, text: content };
        const file = path.join(dir, `src-${crypto.randomUUID()}`);
        fs.writeFileSync(file, content);
        return { name, path: file };
    });
    const out = path.join(dir, 'pack.mfeffect');
    await writeZip(out, sources);
    return out;
}

const preset = (id: string, nodes: unknown[], kind = 'effect') => ({ id, name: id, kind, nodes });
const manifest = (presets: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ format: 1, id: 'test.pack', name: 'Test', presets, ...extra });
const convolver = (ir: string) => ({ id: 'c', type: 'convolver', ir, wet: 0.5, dry: 1 });
const gain = { id: 'g', type: 'gain', db: -3 };

describe('readPack', () => {
    it('合法包：读出预设，ir 按 sha1 写进 irDir', async () => {
        const ir = wav(0.5);
        const file = await makePack({
            'manifest.json': manifest([
                preset('hall', [convolver('ir/hall.wav')]),
                preset('g', [gain], 'eq'),
            ]),
            'ir/hall.wav': ir,
        });
        const irDir = path.join(tmp, 'ir-ok');
        const { result, irSha1 } = await readPack(file, irDir, V);
        assert.equal(result.ok, true);
        const sha1 = crypto.createHash('sha1').update(ir).digest('hex');
        assert.equal(irSha1.get('ir/hall.wav'), sha1);
        assert.deepEqual(fs.readFileSync(path.join(irDir, `${sha1}.wav`)), ir);
    });

    it('ir 缺失 / 损坏 / 超时长 / 路径穿越：只丢引用它的预设（missingIr）', async () => {
        const file = await makePack({
            'manifest.json': manifest([
                preset('missing', [convolver('ir/none.wav')]),
                preset('broken', [convolver('ir/broken.wav')]),
                preset('long', [convolver('ir/long.wav')]),
                preset('escape', [convolver('../x.wav')]),
                preset('ok', [gain]),
            ]),
            'ir/broken.wav': Buffer.from('not a wav at all'),
            'ir/long.wav': wav(5),
        });
        const { result } = await readPack(file, path.join(tmp, 'ir-bad'), V);
        assert.equal(result.ok, true);
        if (result.ok !== true) return;
        assert.deepEqual(
            result.manifest.presets.map((p) => p.id),
            ['ok'],
        );
        const reasons = Object.fromEntries(result.dropped.map((d) => [d.id, d.reason]));
        assert.equal(reasons.missing, 'missingIr');
        assert.equal(reasons.broken, 'missingIr');
        assert.equal(reasons.long, 'missingIr');
        assert.ok(reasons.escape === 'missingIr' || reasons.escape === 'invalid');
    });

    it('不是 zip / 没有 manifest / manifest 不是 JSON → invalid', async () => {
        const notZip = path.join(tmp, 'not.mfeffect');
        fs.writeFileSync(notZip, 'hello');
        assert.deepEqual((await readPack(notZip, tmp, V)).result, {
            ok: false,
            error: 'invalid',
            dropped: [],
        });
        const noManifest = await makePack({ 'readme.txt': 'x' });
        assert.equal((await readPack(noManifest, tmp, V)).result.ok, false);
        const badJson = await makePack({ 'manifest.json': '{oops' });
        const r = (await readPack(badJson, tmp, V)).result;
        assert.equal(r.ok === false && r.error, 'invalid');
        const missing = path.join(tmp, 'does-not-exist.mfeffect');
        assert.equal((await readPack(missing, tmp, V)).result.ok, false);
    });

    it('format 比当前新 → maybeNeedsUpdate', async () => {
        const file = await makePack({
            'manifest.json': manifest([preset('g', [gain])], { format: 2 }),
        });
        const r = (await readPack(file, tmp, V)).result;
        assert.equal(r.ok === false && r.error, 'maybeNeedsUpdate');
    });

    it('条目数超过 32 / manifest 超过 256 KB → tooLarge', async () => {
        const many: Record<string, string> = { 'manifest.json': manifest([preset('g', [gain])]) };
        for (let i = 0; i < 40; i++) many[`junk/${i}.txt`] = 'x';
        const r1 = (await readPack(await makePack(many), tmp, V)).result;
        assert.equal(r1.ok === false && r1.error, 'tooLarge');
        const huge = manifest([preset('g', [gain])], { description: 'x'.repeat(300 * 1024) });
        const r2 = (await readPack(await makePack({ 'manifest.json': huge }), tmp, V)).result;
        assert.equal(r2.ok === false && r2.error, 'tooLarge');
    });

    it('所有预设都因 ir 被丢弃 → 整包失败，原因取多数', async () => {
        const file = await makePack({
            'manifest.json': manifest([preset('a', [convolver('ir/x.wav')])]),
        });
        const r = (await readPack(file, tmp, V)).result;
        assert.equal(r.ok === false && r.error, 'missingIr');
    });

    it('builtin 节点按引擎能力核对：已知 id 保留，未知 id 整条预设丢弃', async () => {
        const builtin = (id: string) => ({ id, type: 'builtin', knobs: { mix: 0.5 } });
        const file = await makePack({
            'manifest.json': manifest([
                preset('known', [builtin('ktv')]),
                preset('unknown', [builtin('nope')]),
            ]),
        });
        const mix = { id: 'mix', labelKey: 'mix', min: 0, max: 1, default: 0.5, step: 0 };
        const support = { chainVersion: 1, builtins: new Map([['ktv', [mix]]]) };
        const r = (await readPack(file, tmp, support)).result;
        assert.equal(r.ok, true);
        if (r.ok !== true) return;
        assert.deepEqual(
            r.manifest.presets.map((p) => p.id),
            ['known'],
        );
        assert.equal(r.dropped[0]?.reason, 'invalid');
        // 包的 chainVersion 比引擎新：未知 id 判为「可能需要更新」
        const newer = await makePack({
            'manifest.json': manifest([preset('unknown', [builtin('nope')])], { chainVersion: 2 }),
        });
        const r2 = (await readPack(newer, tmp, support)).result;
        assert.equal(r2.ok === false && r2.error, 'maybeNeedsUpdate');
    });
});
