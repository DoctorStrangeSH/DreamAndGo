import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../server/scripts/backfill-username-reservations.mjs', import.meta.url));

function run(args, env = {}) {
    return spawnSync(process.execPath, [cli, ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            USERNAME_BACKFILL_ALLOWED_PROJECT_ID: '',
            GCLOUD_PROJECT: '',
            GOOGLE_CLOUD_PROJECT: '',
            ...env
        }
    });
}

test('username backfill CLI help does not initialize Firebase', () => {
    const result = run(['--help']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /READ ONLY BY DEFAULT/);
});

test('username backfill CLI requires explicit non-production confirmation', () => {
    const result = run(['--project-id', 'dreamandgo-staging'], {
        USERNAME_BACKFILL_ALLOWED_PROJECT_ID: 'dreamandgo-staging'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /confirm-non-production/);
});

test('username backfill CLI permanently blocks the production project', () => {
    const result = run([
        '--project-id', 'dream-and-go',
        '--confirm-non-production'
    ], {
        USERNAME_BACKFILL_ALLOWED_PROJECT_ID: 'dream-and-go'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /permanently blocked/);
});

test('username backfill CLI requires exact staging allowlist and matching ambient project', () => {
    const notAllowed = run([
        '--project-id', 'dreamandgo-staging',
        '--confirm-non-production'
    ], {
        USERNAME_BACKFILL_ALLOWED_PROJECT_ID: 'another-staging'
    });
    assert.notEqual(notAllowed.status, 0);
    assert.match(notAllowed.stderr, /must exactly match/);

    const ambientMismatch = run([
        '--project-id', 'dreamandgo-staging',
        '--confirm-non-production'
    ], {
        USERNAME_BACKFILL_ALLOWED_PROJECT_ID: 'dreamandgo-staging',
        GCLOUD_PROJECT: 'dream-and-go'
    });
    assert.notEqual(ambientMismatch.status, 0);
    assert.match(ambientMismatch.stderr, /Ambient Google Cloud project/);
});

test('username backfill apply requires frozen registration and verified backup acknowledgements', () => {
    const result = run([
        '--project-id', 'dreamandgo-staging',
        '--confirm-non-production',
        '--apply'
    ], {
        USERNAME_BACKFILL_ALLOWED_PROJECT_ID: 'dreamandgo-staging'
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /registration-frozen/);
});
