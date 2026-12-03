import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME } from '../common/constant';
import { PluginStorage } from './pluginStorage';

let dir: string;
let storage: PluginStorage;
const readFile = () =>
    JSON.parse(
        fs.readFileSync(path.join(dir, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME), 'utf-8'),
    );

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-storage-'));
    storage = new PluginStorage(dir);
});

afterEach(() => {
    storage.flush();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('PluginStorage namespaces', () => {
    it('copyNamespace keeps old values on conflict', () => {
        storage.setItem('old', 'token', 'saved');
        storage.setItem('old', 'only-old', '1');
        storage.setItem('new', 'token', 'default');
        storage.setItem('new', 'only-new', '2');

        storage.copyNamespace('old', 'new');
        storage.clearPlugin('old');
        storage.flush();

        assert.deepEqual(readFile(), {
            new: { token: 'saved', 'only-old': '1', 'only-new': '2' },
        });
    });
});
