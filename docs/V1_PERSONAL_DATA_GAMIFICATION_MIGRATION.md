# V1.0 Personal Data and Gamification Migration Plan

Status: implementation plan, not acceptance. This document is limited to the existing V1.0 scope.

## Verified baseline

- Firestore Rules intentionally deny all legacy personal-data paths until their owner-scoped server APIs are migrated and tested.
- Existing browser services still use direct Firestore SDK operations for `users/{uid}/travels`, `restaurants`, `movies`, `books`, `dreams`, and `dailyTasks/current`.
- `TravelService`, `RestaurantService`, `MovieService`, `BookService`, and `DreamsService` derive the document path from a caller-supplied `userId`; their current CRUD is not callable-based.
- Several services also write aggregate counters directly into `users/{uid}.stats`.
- `DailyTasksService` currently generates task choices and increments progress in the browser; claims are split across separate writes.
- `LevelService.addXP(userId, action)` lets the browser choose the action and directly increments `users/{uid}.stats.xp`.
- `AchievementsService.checkAndAwardAchievements` reads user stats and writes achievement state from the browser.
- The bonus claim currently marks `bonusClaimed` but does not increment XP; the widget then separately invokes `awardXP('daily_login')` after an ordinary task claim. Preserve intended task rewards, not these inconsistent side effects.

## Migration order (bounded)

### P1 — Owner-scoped personal CRUD vertical slices

Migrate one collection at a time, keeping current document paths and compatible field shapes:

1. Travels
2. Restaurants
3. Movies
4. Books
5. Dreams

For each collection, provide callable operations for list/get/create/update/delete. Requirements:

- Derive UID exclusively from `request.auth.uid`; never accept a caller-selected UID.
- Use `enforceAppCheck: true` and region `europe-west3`.
- Validate exact input keys, types, lengths, enum values, array limits and numeric bounds; reject unknown fields.
- Generate document IDs and timestamps on the server.
- For update/delete, verify the target document belongs to the authenticated owner by path and existence.
- Recalculate the relevant aggregate stats on the server from canonical collection data; do not accept client-supplied stats.
- Return the existing service result shapes where practical to avoid unnecessary UI changes.
- Add unit tests and Firestore Emulator tests: unauthenticated denied, owner CRUD succeeds, account B cannot read/update/delete account A, forged UID ignored/rejected, malformed payload rejected, timestamps/stats server-owned.
- Switch the corresponding browser service to callable APIs before allowing any client Rules access. Keep the legacy path denied.

### P2 — Server-authoritative gamification

Do this only after the relevant P1 write paths exist:

- Emit domain events from successful server-side create/update operations; never trust a client-supplied `action`, `progress`, `completed`, or XP amount.
- Define explicitly which verified events count toward each existing daily task.
- Generate the three daily tasks on the server using the existing task catalogue and a stable day boundary.
- Update progress from verified events with a transaction.
- Claim task reward in one transaction: check task is completed and unclaimed, mark claimed, and increment XP exactly once.
- Claim the 150 XP daily bonus in the same transaction as `bonusClaimed`; reject repeat claims.
- Derive levels from the resulting XP total on the server.
- Award achievements from server-owned stats/events only, idempotently.
- Add race/replay tests: two simultaneous claims yield one reward; retry with the same idempotency key does not duplicate XP; incomplete/unknown tasks and forged progress are rejected; bonus is exactly once.
- Remove client-side XP writes and direct achievement mutations only after callable paths and UI are integrated.

## Firestore Rules gate

Do not open legacy collection rules during migration. After each vertical slice:

1. Prove the callable owner boundary in unit and Emulator tests.
2. Prove browser client direct get/list/create/update/delete remain denied.
3. Switch the UI to the callable.
4. Run two-account staging acceptance.
5. Only then consider a narrowly scoped Rules change, if direct client reads are still required. Never enable client writes for server-owned stats, XP, achievements, tasks or rewards.

## V1.0 exit criteria

- All five personal collections work through owner-scoped APIs without data loss.
- Personal aggregate stats are computed by trusted server code.
- Daily tasks, XP, levels and achievements are server-authoritative and replay-safe.
- Emulator suite proves owner isolation and reward idempotency.
- Existing user records remain in their current owner subcollections; no destructive migration.
- Staging two-account acceptance, backup/read-back/restore rehearsal and independent Rules review pass.
- Production rollout is a separately approved release action; this branch alone does not authorize deployment.

## Out of scope

New social features, new task types, new XP economy, new achievement catalogue, redesigns, schema-wide rewrites, and speculative optimizations. Any such ideas go to a post-1.0 backlog.


---

## Implementation status — 2026-12-01

The five personal collection migrations (P1) have passed exact-HEAD CI and Emulator coverage.

P2 gamification implementation is now present on `integration/v1.0-reconciliation`:
- Server-generated daily tasks and verified event progress.
- Replay-safe domain event ledger.
- Server-owned XP and level calculation.
- Atomic task and daily bonus claims.
- Server-owned achievement awards.
- Callable-backed daily task UI.

This is implementation status, not acceptance. Exact-HEAD CI, Emulator concurrency/replay tests, staging two-account acceptance and final Rules review must pass before P2 is marked DONE. No production deployment is authorized by this change.


## P2 — automated acceptance result — 2026-12-01

Exact-HEAD CI is now **PASSED**, not pending:
- Run [46665731631](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46665731631), commit `4401f7b1120f35c2c23ff4f3235006aad2ac812b`.
- Unit **286/286**, Chromium **4/4**, Firestore Emulator **49/49**, syntax **151 files**.
- Emulator tests cover verified-event task progress, replay protection, simultaneous task claims and exactly-once daily bonus.
- P2 automated acceptance is complete. Live staging two-account acceptance remains a separate release gate.
