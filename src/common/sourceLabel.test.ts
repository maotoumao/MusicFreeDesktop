import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createInstance } from 'i18next';
import { LOCAL_PLUGIN_NAME } from './constant';
import { sourceLabel } from './sourceLabel';

async function translatorOf(lang: string) {
    const file = path.resolve(__dirname, `../../res/lang/${lang}.json`);
    const translation = JSON.parse(readFileSync(file, 'utf-8'));
    return createInstance().init({ lng: lang, resources: { [lang]: { translation } } });
}

for (const [lang, label] of [
    ['zh-CN', '本地'],
    ['zh-TW', '本地'],
    ['en-US', 'Local'],
]) {
    test(`${lang} 下本地来源显示为「${label}」`, async () => {
        assert.equal(sourceLabel(LOCAL_PLUGIN_NAME, await translatorOf(lang)), label);
    });
}

test('插件来源原样显示', async () => {
    assert.equal(sourceLabel('示例平台', await translatorOf('en-US')), '示例平台');
});
