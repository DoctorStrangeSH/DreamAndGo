#!/usr/bin/env node
/**
 * Username reservation backfill. Read-only dry-run by default.
 * Apply is staging-only unless a separately reviewed operational policy is approved.
 * Never changes users/{uid} and never activates system/usernameRegistry.
 */
import { runUsernameReservationBackfill } from '../server/username-backfill.js';

function readArguments(argv) {
    const args = {};
    for (let index = 0; index < argv.length; index += 1) {
        const token = argv[index];
        if (token === '--help' || token === '-h') {
            args.help = true;
            continue;
        }
        if (['--apply', '--confirm-non-production', '--confirm-registration-frozen', '--confirm-backup-verified'].includes(token)) {
            args[token.slice(2)] = true;
            continue;
        }
        if (token.startsWith('--')) {
            const value = argv[index + 1];
            if (!value || value.startsWith('--')) throw new Error('Для ' + token + ' требуется значение');
            args[token.slice(2)] = value;
            index += 1;
            continue;
        }
        throw new Error('Неизвестный аргумент: ' + token);
    }
    return args;
}

function usage() {
    return [
        'Username Reservation Backfill — READ ONLY BY DEFAULT',
        '',
        'Usage:',
        '  USERNAME_BACKFILL_ALLOWED_PROJECT_ID=<exact-staging-project-id> \\',
        '    node scripts/backfill-username-reservations.mjs \\',
        '      --project-id <exact-staging-project-id> \\',
        '      --confirm-non-production',
        '',
        'Apply adds only missing reservations and additionally requires:',
        '  --apply --confirm-registration-frozen --confirm-backup-verified',
        '',
        'The project ID must match USERNAME_BACKFILL_ALLOWED_PROJECT_ID exactly.',
        'The production project dream-and-go is always blocked.',
        'The registry readiness flag is never activated by this tool.',
        ''
    ].join('\\n');
}

async function main() {
    const args = readArguments(process.argv.slice(2));
    if (args.help) {
        process.stdout.write(usage());
        return;
    }

    const projectId = args['project-id'];
    const allowedProjectId = process.env.USERNAME_BACKFILL_ALLOWED_PROJECT_ID;
    const ambientProjectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
    if (!/^[a-z][a-z0-9-]{3,62}$/.test(projectId || '')) {
        throw new Error('Некорректный --project-id.\\n' + usage());
    }
    if (projectId === 'dream-and-go') throw new Error('Production project is permanently blocked.');
    if (args['confirm-non-production'] !== true) {
        throw new Error('Требуется явное --confirm-non-production даже для dry-run.');
    }
    if (!allowedProjectId || projectId !== allowedProjectId) {
        throw new Error('Project ID must exactly match USERNAME_BACKFILL_ALLOWED_PROJECT_ID.');
    }
    if (ambientProjectId && ambientProjectId !== projectId) {
        throw new Error('Ambient Google Cloud project does not match the explicitly allowed target.');
    }
    if (args.apply && (!args['confirm-registration-frozen'] || !args['confirm-backup-verified'])) {
        throw new Error('Apply requires --confirm-registration-frozen and --confirm-backup-verified.');
    }

    const { initializeApp, applicationDefault } = await import('firebase-admin/app');
    const { getFirestore, FieldValue } = await import('firebase-admin/firestore');
    const app = initializeApp({
        credential: applicationDefault(),
        projectId
    }, 'username-backfill-' + projectId);
    try {
        const result = await runUsernameReservationBackfill(getFirestore(app), {
            apply: args.apply === true,
            registrationFrozen: args['confirm-registration-frozen'] === true,
            backupVerified: args['confirm-backup-verified'] === true,
            serverTimestamp: () => FieldValue.serverTimestamp()
        });
        // Only aggregate counters are emitted. Never print usernames, emails or UIDs.
        process.stdout.write(JSON.stringify({ projectId, ...result }, null, 2) + '\\n');
        if (result.reason === 'preflight-blocked') {
            throw new Error('Preflight blocked. Resolve invalid usernames, collisions or reservation mismatches manually.');
        }
        if (result.postflightVerified) {
            process.stdout.write('Postflight verified. Registry remains CLOSED; no readiness flag was changed.\\n');
        } else if (!args.apply) {
            process.stdout.write('Read-only dry-run complete. No Firestore documents were written.\\n');
        }
    } finally {
        const { deleteApp } = await import('firebase-admin/app');
        await deleteApp(app);
    }
}

main().catch(error => {
    process.stderr.write('Username migration stopped: ' + error.message + '\\n');
    process.exitCode = 1;
});
