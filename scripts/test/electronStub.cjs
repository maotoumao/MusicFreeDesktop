/**
 * 单测用的 electron 替身：只提供被测模块在加载和调用时碰到的成员。
 * 测试可以直接改写这些字段来模拟行为。
 */
const noop = () => {};

module.exports = {
    app: {
        getPath: () => '',
        getVersion: () => '0.0.0-test',
        on: noop,
    },
    ipcMain: { handle: noop, on: noop, removeHandler: noop },
    session: {
        defaultSession: {
            setProxy: async () => {},
        },
    },
};
