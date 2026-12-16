/**
 * 下载入口 PluginManager.getMediaSource：找不到插件时不直接返回 null，按下载规则用条目自带的音源
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { QUALITY_KEYS } from '@common/constant';
import pluginManager from './index';

const item = (extra: Partial<IMusic.IMusicItem>) =>
    ({ id: '1', platform: 'uninstalled', title: 't', artist: 'a', ...extra }) as IMusic.IMusicItem;

describe('PluginManager.getMediaSource without a plugin', () => {
    it('falls back to the item’s own direct link', async () => {
        const result = await pluginManager.getMediaSource(
            item({ qualities: { high: { url: 'https://a/h.flac' } } }),
            'standard',
            QUALITY_KEYS,
            'higher',
        );
        assert.equal(result?.url, 'https://a/h.flac');
        assert.equal(result?.origin, 'embedded');
    });

    it('still applies the download rules', async () => {
        const result = await pluginManager.getMediaSource(
            item({ url: 'https://a/list.m3u8' }),
            'standard',
            QUALITY_KEYS,
            'higher',
        );
        assert.equal(result, null);
    });
});
