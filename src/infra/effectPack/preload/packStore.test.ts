import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import type { EffectPreset, Knob } from '@common/audioEffect/types';
import { writeZip } from './zipWriter';
import { readPack } from './packReader';

type PackStore = typeof import('./packStore');

const V = { chainVersion: 1, builtins: new Map() };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mfeffect-store-'));
let store: PackStore;

/** 单声道 PCM16 wav；seed 不同内容就不同（sha1 不同） */
function wav(seed: number): Buffer {
    const n = 800;
    const buf = Buffer.alloc(44 + n * 2);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + n * 2, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(8000, 24);
    buf.writeUInt32LE(16000, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) buf.writeInt16LE((seed * 37 + i) % 2000, 44 + i * 2);
    return buf;
}

const sha1Of = (buf: Buffer) => crypto.createHash('sha1').update(buf).digest('hex');

let counter = 0;
/** 打包、校验进暂存目录，返回 installStaged 的参数 */
async function stage(id: string, irs: Buffer[]): Promise<Parameters<PackStore['installStaged']>> {
    const dir = path.join(tmp, `stage${counter++}`);
    fs.mkdirSync(dir, { recursive: true });
    const presets = irs.map((_, i) => ({
        id: `p${i}`,
        name: `p${i}`,
        kind: 'effect',
        nodes: [{ id: 'c', type: 'convolver', ir: `ir/${i}.wav`, wet: 0.5, dry: 1 }],
    }));
    const sources = [
        { name: 'manifest.json', text: JSON.stringify({ format: 1, id, name: id, presets }) },
        ...irs.map((buf, i) => {
            const file = path.join(dir, `src${i}.wav`);
            fs.writeFileSync(file, buf);
            return { name: `ir/${i}.wav`, path: file };
        }),
    ];
    const packFile = path.join(dir, 'pack.mfeffect');
    await writeZip(packFile, sources);
    const irDir = path.join(dir, 'ir');
    const { result, irSha1 } = await readPack(packFile, irDir, V);
    assert.equal(result.ok, true);
    return [id, packFile, irDir, [...irSha1.values()]];
}

async function install(id: string, irs: Buffer[]): Promise<void> {
    await store.installStaged(...(await stage(id, irs)));
}

const irExists = (buf: Buffer) => fs.existsSync(path.join(store.irDir, `${sha1Of(buf)}.wav`));
const packFiles = () => fs.readdirSync(store.packsDir).filter((n) => n.endsWith('.mfeffect'));

describe('packStore', () => {
    before(async () => {
        globalThis.globalContext = {
            appPath: { userData: path.join(tmp, 'userData') },
        } as typeof globalThis.globalContext;
        store = await import('./packStore');
    });

    it('共享 ir：删掉一个包不会删另一个包还在用的 ir', async () => {
        const shared = wav(1);
        const onlyA = wav(2);
        await install('pack.a', [shared, onlyA]);
        await install('pack.b', [shared]);
        await store.deletePack('pack.a');
        assert.equal(irExists(shared), true);
        assert.equal(irExists(onlyA), false);
        await store.deletePack('pack.b');
        assert.equal(irExists(shared), false);
    });

    it('并发的安装与删除串行执行，新装包的 ir 不被清掉', async () => {
        const irA = wav(3);
        const irB = wav(4);
        await install('pack.c', [irA]);
        const args = await stage('pack.d', [irB]);
        await Promise.all([store.deletePack('pack.c'), store.installStaged(...args)]);
        assert.equal(irExists(irB), true);
        assert.equal(irExists(irA), false);
        await store.deletePack('pack.d');
    });

    it('覆盖安装：旧版独有的 ir 被清理；包 id 大小写不敏感', async () => {
        const v1 = wav(5);
        const v2 = wav(6);
        await install('Pack.E', [v1]);
        await install('pack.e', [v2]);
        assert.deepEqual(packFiles(), ['pack.e.mfeffect']);
        assert.equal(irExists(v1), false);
        assert.equal(irExists(v2), true);
        assert.equal(await store.packExists('PACK.E'), true);
        await store.deletePack('PACK.E');
        assert.deepEqual(packFiles(), []);
        assert.equal(irExists(v2), false);
    });

    it('包 id 含 .tmp- 不会被当成临时文件删掉', async () => {
        const ir = wav(7);
        await install('concert.tmp-live', [ir]);
        await store.cleanupFx();
        assert.deepEqual(packFiles(), ['concert.tmp-live.mfeffect']);
        assert.equal(irExists(ir), true);
        await store.deletePack('concert.tmp-live');
        assert.deepEqual(packFiles(), []);
    });

    it('覆盖中断：新包已落盘、旧 ir 已删、索引还是旧的 → 核对不通过', async () => {
        const v1 = wav(8);
        const v2 = wav(9);
        await install('pack.f', [v1]);
        const oldIndex = [{ id: 'pack.f', irUris: [store.irUri(sha1Of(v1))] }];
        assert.equal(await store.checkIndex(oldIndex), true);
        await install('pack.f', [v2]);
        assert.equal(await store.checkIndex(oldIndex), false);
        assert.equal(
            await store.checkIndex([{ id: 'PACK.F', irUris: [store.irUri(sha1Of(v2))] }]),
            true,
        );
        // 多一个 / 少一个包也不通过
        assert.equal(await store.checkIndex([]), false);
        await store.deletePack('pack.f');
    });

    it('引用表里有非法元素：暂停删 ir', async () => {
        const keepIr = wav(12);
        const otherIr = wav(13);
        await install('pack.i', [keepIr]);
        await install('pack.j', [otherIr]);
        const refs = path.join(store.packsDir, 'pack.i.irs.json');
        fs.writeFileSync(refs, JSON.stringify([sha1Of(keepIr), 42]));
        await store.deletePack('pack.j');
        assert.equal(irExists(keepIr), true);
        assert.equal(irExists(otherIr), true);
        await store.loadInstalledPacks(V);
        assert.equal(irExists(otherIr), false);
        await store.deletePack('pack.i');
    });

    it('包目录读不出：暂停删 ir，只清临时文件', async (t) => {
        const ir = wav(14);
        await install('pack.k', [ir]);
        // 断言失败也要删包，否则残留的 pack.k 会让后面的用例跟着失败
        t.after(() => store.deletePack('pack.k'));
        const stray = path.join(store.irDir, `${'f'.repeat(40)}.wav`);
        const tmpFile = path.join(store.irDir, `x.wav.tmp-${crypto.randomUUID()}`);
        fs.writeFileSync(stray, 'x');
        fs.writeFileSync(tmpFile, 'x');
        // 直接让读包目录报 EACCES：chmod 在 Windows 上挡不住读目录，root 下也挡不住
        const readdir = fsp.readdir;
        const denied = t.mock.method(fsp, 'readdir', function (this: unknown, ...args: unknown[]) {
            return args[0] === store.packsDir
                ? Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }))
                : Reflect.apply(readdir, this, args);
        });
        await store.cleanupFx();
        denied.mock.restore();
        assert.equal(irExists(ir), true);
        assert.equal(fs.existsSync(stray), true);
        assert.equal(fs.existsSync(tmpFile), false);
        await store.cleanupFx();
        assert.equal(fs.existsSync(stray), false);
    });

    it('引用表缺失或损坏：核对不通过，且暂停删 ir；重建后恢复清理', async () => {
        const keepIr = wav(10);
        const otherIr = wav(11);
        await install('pack.g', [keepIr]);
        await install('pack.h', [otherIr]);
        const refs = path.join(store.packsDir, 'pack.g.irs.json');
        fs.writeFileSync(refs, '{broken');
        const index = [
            { id: 'pack.g', irUris: [store.irUri(sha1Of(keepIr))] },
            { id: 'pack.h', irUris: [store.irUri(sha1Of(otherIr))] },
        ];
        assert.equal(await store.checkIndex(index), false);
        // 删另一个包触发清理：pack.g 的 ir 不能被删（它的引用表读不出）
        await store.deletePack('pack.h');
        assert.equal(irExists(keepIr), true);
        assert.equal(irExists(otherIr), true);
        fs.rmSync(refs);
        await store.cleanupFx();
        assert.equal(irExists(keepIr), true);
        // 从原包重建写回引用表，清理恢复
        const packs = await store.loadInstalledPacks(V);
        assert.deepEqual(
            packs.map((p) => p.id),
            ['pack.g'],
        );
        assert.equal(await store.checkIndex([index[0]]), true);
        assert.equal(irExists(otherIr), false);
        assert.equal(irExists(keepIr), true);
        await store.deletePack('pack.g');
    });

    it('导出时 ir 读不到：reject 而不是挂起，不留文件', { timeout: 3000 }, async () => {
        const missing = path.join(store.irDir, `${'0'.repeat(40)}.wav`);
        const dest = path.join(tmp, 'out', 'missing.mfeffect');
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const pack = {
            id: 'export.test',
            name: 'x',
            presets: [
                {
                    id: 'p',
                    name: 'p',
                    kind: 'effect' as const,
                    nodes: [
                        {
                            id: 'c',
                            type: 'convolver' as const,
                            bypass: false,
                            ir: `file://${missing}`,
                            wet: 0.5,
                            dry: 1,
                            normalize: true,
                        },
                    ],
                    knobs: [] as Knob[],
                },
            ],
        };
        await assert.rejects(store.exportPack(dest, pack));
        assert.deepEqual(fs.readdirSync(path.dirname(dest)), []);
    });

    it('导出目标须是 .mfeffect 绝对路径、不能是目录', async () => {
        const pack = { id: 'export.test', name: 'x', presets: [] as EffectPreset[] };
        await assert.rejects(store.exportPack(path.join(tmp, 'a.txt'), pack));
        await assert.rejects(store.exportPack('rel.mfeffect', pack));
        const dir = path.join(tmp, 'dir.mfeffect');
        fs.mkdirSync(dir);
        await assert.rejects(store.exportPack(dir, pack));
    });
});
