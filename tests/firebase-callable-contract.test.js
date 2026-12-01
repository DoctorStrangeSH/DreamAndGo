import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const serverIndex = await readFile(new URL('../server/index.js', import.meta.url), 'utf8');
const exportedEndpoints = new Set(
    [...serverIndex.matchAll(/export\s+const\s+([A-Za-z][A-Za-z0-9]+V[12])\s*=/g)]
        .map(match => match[1])
);

const clientAdapters = [
    '../js/core/signup-v2-client.js',
    '../js/core/profile-account-client.js',
    '../js/services/friends.service.js',
    '../js/services/notifications.service.js',
    '../js/core/chat-v2-callable-invoker.js',
    '../js/core/travel-callable-client.js',
    '../js/core/restaurant-callable-client.js',
    '../js/core/movie-callable-client.js',
    '../js/core/book-callable-client.js',
    '../js/core/dream-callable-client.js'
];

test('every callable endpoint referenced by the client is exported by the Functions entry point', async () => {
    const referencedEndpoints = new Set();

    for (const path of clientAdapters) {
        const source = await readFile(new URL(path, import.meta.url), 'utf8');
        for (const match of source.matchAll(/['"]([A-Za-z][A-Za-z0-9]+V[12])['"]/g)) {
            referencedEndpoints.add(match[1]);
        }
    }

    assert.ok(referencedEndpoints.size > 0, 'No client callable endpoints were discovered');
    const missing = [...referencedEndpoints].filter(name => !exportedEndpoints.has(name));
    assert.deepEqual(missing, [], 'Client callable endpoints missing from server/index.js: ' + missing.join(', '));
});

test('server callable modules explicitly enforce App Check in the configured region', async () => {
    const modules = [
        '../server/registration-callables.js',
        '../server/profile-account-callables.js',
        '../server/friends-callables.js',
        '../server/friends-read-callables.js',
        '../server/notifications-callables.js',
        '../server/chat-callables.js',
        '../server/travel-callables.js',
        '../server/restaurant-callables.js',
        '../server/movie-callables.js',
        '../server/book-callables.js',
        '../server/dream-callables.js'
    ];

    for (const path of modules) {
        const source = await readFile(new URL(path, import.meta.url), 'utf8');
        assert.match(source, /const\s+REGION\s*=\s*['"]europe-west3['"]/, path + ' must declare europe-west3');
        assert.match(source, /region:\s*REGION/, path + ' must use its declared region');
        assert.match(source, /enforceAppCheck:\s*true/, path + ' must enforce App Check');
    }
});
