import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const firebase = JSON.parse(await readFile(new URL('../firebase.json', import.meta.url), 'utf8'));
const functionsPackage = JSON.parse(await readFile(new URL('../server/package.json', import.meta.url), 'utf8'));

test('Firebase CLI deploys only the isolated server package as Node.js 22 Functions', () => {
    assert.equal(firebase.functions?.source, 'server');
    assert.equal(firebase.functions?.runtime, 'nodejs22');
    assert.ok(Array.isArray(firebase.functions?.ignore));
    assert.ok(firebase.functions.ignore.includes('node_modules'));
    assert.equal(functionsPackage.engines?.node, '22');
    assert.equal(functionsPackage.main, 'index.js');
});

test('Firebase project selection remains explicit; no project alias is committed', async () => {
    await assert.rejects(
        readFile(new URL('../.firebaserc', import.meta.url), 'utf8'),
        { code: 'ENOENT' }
    );
});
