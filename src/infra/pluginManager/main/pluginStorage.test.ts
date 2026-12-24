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
    it('mergeNamespace fills in what the target lacks', () => {
        storage.setItem('old', 'token', 'saved');
        storage.setItem('new', 'token', 'default');
        storage.setItem('new', 'only-new', '2');

        storage.setItem('old', 'only-old', '1');
        storage.mergeNamespace('old', 'new');
        storage.clearPlugin('old');
        assert.equal(storage.flush(), true);
        assert.deepEqual(readFile(), {
            new: { token: 'default', 'only-old': '1', 'only-new': '2' },
        });
    });

    it('reads values written as non-strings by old versions as JSON text', () => {
        storage.setItem('a', 'count', 3 as never);
        storage.setItem('a', 'name', 'x');
        assert.deepEqual(storage.getAll('a'), { count: '3', name: 'x' });
        assert.deepEqual(storage.getAll('none'), {});
    });

    it('reports a failed write and keeps the file on disk intact', () => {
        storage.setItem('a', 'k', '1');
        storage.flush();
        const file = path.join(dir, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME);
        fs.mkdirSync(`${file}.tmp`);
        storage.setItem('a', 'k', '2');
        assert.equal(storage.flush(), false);
        assert.deepEqual(readFile(), { a: { k: '1' } });
        fs.rmdirSync(`${file}.tmp`);
    });
});
