# Username Registry Migration — V1.0 release gate

Status: **BACKFILL TOOL RESTORED TO THIS BRANCH; NOT RUN AGAINST FIREBASE**.

This work restores the existing implementation from `refactor/security-foundation` into the V1.0 integration branch. It does not activate the username registry, switch the signup UI, deploy Functions, change Rules, or read any Firebase project.

## Scope and source contract

- Source collection: `users/{uid}`; only the `username` field is inspected.
- Target collection: `usernameReservations/{normalizedUsername}`.
- Registry control: `system/usernameRegistry`.
- Canonical username: lowercase ASCII `[a-z0-9_]{3,20}`.
- Existing user documents are never changed by the backfill.
- Email, profile text, stats and other private fields are never loaded into the in-memory plan or emitted in the report.

Missing, malformed or whitespace-padded usernames; duplicate UIDs; case-insensitive collisions; malformed reservations; orphan reservations; or reservations owned by another UID block the entire apply before the first write.

## Execution phases

1. **Dry-run (default):** reads users, reservations and registry state; reports aggregate counts only; performs no writes.
2. **Backup gate:** operator must independently create and verify a restorable backup. The CLI acknowledgement is not proof of backup validity.
3. **Registration freeze:** the legacy signup path must be disabled for the maintenance window. The CLI acknowledgement is an operator assertion, not an automatic lock.
4. **Apply (staging only):** creates only missing reservation documents. Existing user profiles are never edited.
5. **Postflight:** re-reads both collections, verifies all reservations, stable user count and a still-closed registry.
6. **Independent review:** registry readiness remains false. A separate owner/admin decision is required to activate it after all checks.

The operation is resumable: if a process stops after creating some reservations, a repeat run recognizes exact UID/key matches and creates only the remaining missing reservations. Any mismatch blocks further writes.

## Hard safety controls

The CLI requires all of the following even for dry-run:

- `--confirm-non-production`;
- `USERNAME_BACKFILL_ALLOWED_PROJECT_ID` set to the exact target project ID;
- `--project-id` exactly equal to that allowlist;
- ambient `GCLOUD_PROJECT` / `GOOGLE_CLOUD_PROJECT`, when present, must match.

The known production project `dream-and-go` is permanently blocked. Apply additionally requires `--confirm-registration-frozen` and `--confirm-backup-verified`. The script never sets `system/usernameRegistry.ready`.

Example — staging dry-run only:

```bash
USERNAME_BACKFILL_ALLOWED_PROJECT_ID=<exact-staging-project-id> \
node server/scripts/backfill-username-reservations.mjs \
  --project-id <exact-staging-project-id> \
  --confirm-non-production
```

Apply is not authorized by this document. It is included only for a separately approved staging rehearsal after backup verification and registration freeze:

```bash
USERNAME_BACKFILL_ALLOWED_PROJECT_ID=<exact-staging-project-id> \
node server/scripts/backfill-username-reservations.mjs \
  --project-id <exact-staging-project-id> \
  --confirm-non-production \
  --apply --confirm-registration-frozen --confirm-backup-verified
```

## Verification coverage

- Pure planner tests: valid plans, private-field minimization, missing/invalid usernames, case-insensitive collisions, duplicate UIDs, malformed/orphan/mismatched reservations, and idempotent already-reserved users.
- CLI tests: help without Firebase initialization, explicit non-production confirmation, permanent production refusal, exact allowlist, ambient-project match, and apply acknowledgements.
- Firestore Emulator tests: dry-run read-only behavior, create-only apply, postflight verification, repeat apply, collision fail-closed behavior, and refusal when registry is active.
- Emulator fixtures use dedicated test collections and are removed after the suite.

## Current release decision

**NOT READY TO MIGRATE.** The code and automated test coverage are now present in `integration/v1.0-reconciliation`, but exact-HEAD CI must pass and a separate staging Firebase project must exist before a real dry-run. No live inventory, backup, apply, production read, or production write has been performed.
