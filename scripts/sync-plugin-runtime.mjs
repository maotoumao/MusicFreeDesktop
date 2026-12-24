/**
 * 从手机仓库同步插件前导：在那边构建桌面产物，拷进 res/pluginRuntime/，宿主侧共用的源码（协议、解码、运行时池）一并拷来。
 * 用法：node scripts/sync-plugin-runtime.mjs <MusicFree 仓库路径> [--check]
 * --check 只比对，不一致时退出码为 1。两边的插件行为由这份代码决定，不要手改拷来的文件。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { format, resolveConfig } from 'prettier';

const [mobileArg, mode] = process.argv.slice(2);
if (!mobileArg) throw new Error('缺少手机仓库路径');
const mobile = resolve(mobileArg);
const desktop = resolve(import.meta.dirname, '..');
const target = join(desktop, 'res/pluginRuntime');

const git = (...args) => execFileSync('git', args, { cwd: mobile, encoding: 'utf8' }).trim();
const inputs = ['src/pluginRuntime', 'scripts/build-plugin-runtime.mjs', 'package-lock.json'];
if (git('status', '--porcelain', '--', ...inputs))
    throw new Error('手机仓库里前导相关的文件有未提交的改动，先提交再同步');

execFileSync('node', ['scripts/build-plugin-runtime.mjs', 'worker'], {
    cwd: mobile,
    stdio: 'inherit',
});
const built = join(mobile, 'build/pluginRuntime/worker');
const files = new Map(
    readdirSync(built).map((name) => [join(target, name), readFileSync(join(built, name), 'utf8')]),
);
files.set(join(target, 'SOURCE'), `${git('log', '-1', '--format=%H', '--', ...inputs)}\n`);
const hostFiles = readdirSync(join(mobile, 'src/pluginRuntime/host'))
    .filter((name) => /^\w+\.ts$/.test(name))
    .map((name) => `host/${name}`);
for (const name of ['protocol.ts', 'wire.ts', 'storage.ts', 'jsonBytes.ts', ...hostFiles]) {
    const filepath = join(desktop, 'src/infra/pluginHost/main', name);
    const source = `src/pluginRuntime/${name}`;
    const text = `// 由 scripts/sync-plugin-runtime.mjs 从手机仓库 ${source} 拷来，不要手改\n${readFileSync(join(mobile, source), 'utf8')}`;
    files.set(filepath, await format(text, { ...(await resolveConfig(filepath)), filepath }));
}

if (mode === '--check') {
    const left = readdirSync(target).map((name) => join(target, name));
    const changed = [...new Set([...files.keys(), ...left])].filter(
        (file) => !existsSync(file) || readFileSync(file, 'utf8') !== files.get(file),
    );
    changed.forEach((file) => console.error(`不一致：${file}`));
    process.exitCode = changed.length ? 1 : 0;
} else {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    for (const [file, text] of files) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
    }
}
