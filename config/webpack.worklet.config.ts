import type { Configuration } from 'webpack';
import webpack from 'webpack';
import path from 'path';

import { rules } from './webpack.rules';

/**
 * 音效 AudioWorklet 模块（renderer/audio_effect_worklet/index.js，渲染进程用 audioWorklet.addModule 加载）
 *
 * - target webworker：不假设 window / document
 * - devServer: false：开发服务器不往这个入口注入 HMR / 客户端脚本（worklet 作用域里跑不了）
 * - AudioWorkletGlobalScope 没有 self，forge 把 output.globalObject 固定成 'self'，在包头补一个
 */
export const workletConfig: Configuration & { devServer?: false } = {
    target: 'webworker',
    devtool: 'source-map',
    devServer: false,
    module: {
        rules,
    },
    plugins: [
        new webpack.BannerPlugin({ banner: 'var self = globalThis;', raw: true, entryOnly: true }),
        new webpack.DefinePlugin({
            __DEV__: JSON.stringify(process.env.NODE_ENV !== 'production'),
        }),
    ],
    resolve: {
        extensions: ['.js', '.ts'],
        alias: {
            '@common': path.join(__dirname, '../src/common'),
        },
    },
};
