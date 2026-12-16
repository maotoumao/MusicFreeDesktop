/**
 * AudioFx — 音效引擎（闭源 C++ DSP 编译成的独立 WASM，C ABI 见 core/audioEffect/worklet/fxAbi.ts）
 *
 * 由私有仓库 musicfree-audio-fx 的 scripts/build-wasm.sh 产出（dist/wasm/audiofx.wasm），原样拷到这里提交。
 * - 原生 Wasm 异常（-fwasm-exceptions）、-msimd128；Electron 22（Chromium 108）起均支持
 * - 导入只有 env.emscripten_notify_memory_growth（给返回 0 的桩）；实例化后先调 _initialize
 * - 不含 convolver 节点：卷积由桌面按段交给 Web Audio ConvolverNode；湿声峰值补偿由主线程临时实例化后
 *   调 fx_ir_wet_compensation 算（core/audioEffect/irCompensation.ts）
 *
 * webpack 按 asset/resource 处理（config/webpack.renderer.config.ts），import 得到打包后的文件地址。
 */
declare module '@renderer/mainWindow/native_modules/AudioFx/AudioFx.wasm' {
    const url: string;
    export default url;
}
