/**
 * 单测加载钩子：`node --test` 运行 src 下的 *.test.ts 时用。
 *
 * - 用项目自带的 typescript 把 .ts / .tsx 即时转成 CommonJS（与 webpack 打包时的模块语义一致）
 * - 按 tsconfig 的 paths 解析 @infra/、@main/ 等别名
 * - `electron` 指向 ./electronStub.cjs，测试可直接改它上面的字段
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
const tsconfig = require(path.join(root, 'tsconfig.json'));

const aliases = Object.entries(tsconfig.compilerOptions.paths).map(([pattern, [target]]) => ({
    prefix: pattern.replace(/\*$/, ''),
    dir: path.resolve(root, target.replace(/\*$/, '')),
}));

const electronStub = path.join(__dirname, 'electronStub.cjs');

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolveFilename(request, ...rest) {
    if (request === 'electron') {
        return electronStub;
    }
    for (const { prefix, dir } of aliases) {
        if (request.startsWith(prefix)) {
            return originalResolve.call(
                this,
                path.join(dir, request.slice(prefix.length)),
                ...rest,
            );
        }
    }
    return originalResolve.call(this, request, ...rest);
};

const compilerOptions = {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2021,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
    experimentalDecorators: true,
    inlineSourceMap: true,
};

function compileTs(module, filename) {
    const source = fs.readFileSync(filename, 'utf-8');
    const { outputText } = ts.transpileModule(source, { compilerOptions, fileName: filename });
    module._compile(outputText, filename);
}

require.extensions['.ts'] = compileTs;
require.extensions['.tsx'] = compileTs;

// 源码里有少量编译期常量 / 全局对象，测试环境给一份默认值
globalThis.__DEV__ = false;
globalThis.globalContext ??= {
    appVersion: '0.0.0-test',
    appPath: { userData: '', temp: '', defaultDownloadPath: '', res: '' },
    platform: process.platform,
    isWin10OrAbove: false,
    isTaskbarLyricSupported: false,
};
