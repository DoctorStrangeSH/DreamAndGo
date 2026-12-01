# Firestore access-control matrix — V1.0

Date: 2026-11-22
Baseline: current `main` application services, compared with the integration branch's deny-by-default `firestore.rules`.

## Purpose and safety

This is an implementation review, not a permission grant. The checked-in rules remain deny-all until each row below has a corresponding Rules Emulator test. Firebase Admin SDK Functions bypass Firestore Rules; every callable must therefore enforce its own authentication, ownership and input validation.

## Observed Firestore paths and required policy

| Path | Current client operations observed | V1.0 intended access | Security decision / blocker |
|---|---|---|---|
| `users/{uid}` | Legacy app modules still contain direct profile/stat/metadata writes; AuthService profile read and Settings profile read/edit now use owner-only callables | Public projection is separate; owner private reads and allowlisted profile edits through App Check-enforced callables; other owner operations need path-specific Rules or server APIs | Do not open broad client read/write access. Direct legacy writes in signup, stats, levels and other modules remain blockers. |
| `users/{uid}/travels/{id}` | Owner CRUD; profile/search reads | Owner-only CRUD by default; public reads only if a separate explicit privacy policy is implemented and query behavior is validated | Must validate `request.auth.uid == uid`; public profile privacy cannot be inferred from current rules. |
| `users/{uid}/restaurants/{id}` | Owner CRUD; profile/search reads | Owner-only CRUD by default | Same owner check; validate fields and prevent client changes to server-managed counters. |
| `users/{uid}/movies/{id}` | Owner CRUD; profile/search reads | Owner-only CRUD by default | Same owner check; validate fields and prevent client changes to server-managed counters. |
| `users/{uid}/books/{id}` | Owner CRUD; profile/search reads | Owner-only CRUD by default | Same owner check; validate fields and prevent client changes to server-managed counters. |
| `users/{uid}/dreams/{id}` | Owner CRUD; profile/search reads | Owner-only CRUD by default; sharing must be an explicit separate feature | Same owner check; do not assume dreams are public because the profile has a public privacy default. |
| `users/{uid}/dailyTasks/current` | Owner read/create/update | Owner-only read/write with field/type validation | Client must not award XP/currency or mutate server-calculated rewards without trusted validation. |
| `users/{uid}/notifications/{id}` | Legacy client create/list/mark-read | Owner-scoped callable list (allowlisted projection) and mark-read; creation only from trusted, validated domain events | Notification list/read callables are implemented in candidate. Firestore Rules remain deny-all; direct realtime listener and client writes are removed from the notification service. Achievement/level-up creation waits for server-side progression; message creation waits for trusted chat send. |
| `users/{uid}/blockedUsers/{targetUid}` | Block/unblock state for the owner; read and write only through trusted callables | Server-owned block record; no client reads or writes | Chat callables check both directions before chat creation and message send; contact projection omits blocked pairs. |
| `users/{uid}/chats/{chatId}` | Chat V2 browser subscribes to the signed-in owner's inbox; server writes summaries only | Owner may read/list own inbox summaries; all writes are server-only | Candidate Rules permit owner-scoped read/list only. New V2 summaries are created/updated by trusted callables. Legacy partner-ID summaries remain unmigrated. |
| `chats/{chatId}` | Chat V2 browser reads canonical membership only as a participant; trusted callables create metadata | Participants may read canonical membership; no client list or writes | Candidate Rules use server-owned `participants`; create/update/delete remain denied to clients. |
| `chats/{chatId}/messages/{messageId}` | Chat V2 browser subscribes to participant history; trusted callables create and update read receipts | Participants may read/list messages; all client writes are denied | Candidate Rules enforce participant reads. Callable send uses authenticated UID, deterministic client message ID and transaction; message text is excluded from notifications. |
| `users/{uid}/friends/{friendUid}` | Client writes both users' friend records | No cross-user writes; server-mediated acceptance/removal or per-user requests with independently accepted counterpart records | Current bilateral batch writes violate least privilege. |
| `users/{uid}/friendRequests/{fromUid}` | Client creates request under recipient's subtree and removes both sides | Recipient reads/responds; sender creates only a request addressed to the recipient through a validated server endpoint, or redesign so sender writes own outgoing request | Do not allow arbitrary writes into another user's subtree. |
| `users/{uid}/sentRequests/{toUid}` | Client writes both sender and recipient-side request docs | Sender-only own outgoing request; recipient-side state written by trusted server | Keep state transitions atomic and validate participants. |
| `usernameReservations/{normalizedUsername}` | No legitimate direct client operations; server transaction owns records | No client read/write; Admin SDK only | Reservation contents reveal account linkage and must stay private. |
| `system/usernameRegistry` | Server reads readiness flags | No client read/write; Admin SDK only | Migration readiness must never be client-controlled. |

## Cross-cutting rules requirements

1. Default deny remains in place.
2. Every owner-scoped path checks authenticated UID against the path UID.
3. Never use client-supplied `senderId`, `ownerId`, `partnerId`, `role`, `isAdmin`, or similar claims as proof of authorization.
4. Server-managed fields (email identity, username reservation, XP/rewards, notification creation, registry flags, audit timestamps) must not be client-writable.
5. Public profile reads must not expose email, account state, private preferences, or other non-public fields. Prefer separate `publicProfiles/{uid}` and `privateUsers/{uid}` documents over field filtering in Rules.
6. Cross-user operations (friend acceptance, chat membership, bilateral chat summaries) must be mediated by trusted server logic or redesigned as independently owner-scoped records.
7. Validate allowed keys, value types, string lengths, immutable fields and document ownership on create/update.
8. Add positive and negative Rules Emulator tests for anonymous users, owner, unrelated authenticated user, chat participant, non-participant, friend requester and recipient.
9. Test collection queries, not only individual document reads; Firestore Rules are not filters.
10. Do not publish broader rules until the app has been refactored to conform to the access model.

## Required implementation order

- [x] Inventory major Firestore paths in Auth, profile, books, chats, tasks, dreams, friends, level, movies, notifications, restaurants, search, travels and settings services.
- [x] Record current deny-all posture and unsafe cross-user operations.
- [x] Separate public profile projection from private account data in the profile reader: owners read `users/{uid}`; visitors read only `publicProfiles/{uid}`. Public Rules remain deny-all until tested.
- [x] Move friend acceptance and bilateral chat mutations behind trusted server operations. Chat V2 message and notification writes are also server-only.
- [x] Add candidate path-specific Rules for public profile reads, owner inbox reads and participant-only chat/message reads; Rules Emulator matrix added, execution pending.
- [x] Chat V2 browser uses callables for contact discovery/create/send/history/read state and read-only Firestore listeners for owner inbox and participant messages.
- [ ] Run two-account staging for privacy boundaries and core user flows.
- [ ] Only then propose a reviewed Rules deployment.

## Execution batches — required before any Rules expansion

The current deny-all Rules are intentional. Do not replace them with broad owner access: several legacy services still perform cross-user writes or mutate server-owned values.

### Batch 1 — identity and profile boundary
- [x] AuthService private profile reads use `getMyProfileV1`.
- [x] Settings profile edits use `updateMyProfileV1`.
- [x] Public profile data is shaped by a server-side allowlist.
- [ ] Wire and verify App Check + callable transport in staging.
- [ ] Verify public profile reads only from `publicProfiles/{uid}`; never expose `users/{uid}` to unrelated users.

### Batch 2 — friends and notifications
- [x] Move friend-request creation, acceptance, rejection, cancellation and removal behind authenticated server operations.
- [x] Every friend mutation derives the actor UID from callable auth context; client-supplied actor IDs are not accepted.
- [x] Cross-user friendship state changes and reciprocal records are written only inside trusted server transactions.
- [ ] Move all notification creation to trusted server operations. Friend-request and friend-accepted notifications are created inside trusted transactions. Achievement/level-up events wait for trusted progression logic; message events wait for trusted chat send.
- [x] Friend-event notification text/type/target are fixed server templates and use server-read profile labels; other event types remain pending.
- [x] Duplicate friend requests are rejected transactionally; repeated transitions fail when the pending request no longer exists.
- [ ] Emulator matrix: anonymous, requester, recipient, unrelated user; verify no caller can mutate another user's friend or notification records. Callable unit tests exist for friend and notification ownership; Emulator coverage remains pending.

### Batch 3 — chat
- [x] Candidate: establish canonical server-owned private-chat membership metadata before allowing message access; exact-HEAD Emulator verification remains pending.
- [x] Candidate: add App Check-enforced callables for create/send/history/read receipts/unread/status, backed by canonical membership metadata.
- [x] Candidate: sender and recipient are derived from Auth UID and verified chat membership; extra identity fields are rejected.
- [x] Candidate: new-message notifications contain sender label only; message body is not copied into notification payloads or server logs.
- [x] Added Rules Emulator cases for participant A/B, unrelated C, anonymous, owner inbox reads and denied client writes; execution pending.
- [x] Added callable Emulator cases for canonical membership, inbox projection, idempotent send retries, history pagination and read receipts; execution pending.
- [x] Block/unblock enforcement and UI; both directions are checked by trusted callables and blocked pairs are removed from new-chat contacts.
- [x] AES-GCM-256 encrypted IndexedDB outbox and stable-ID reconnect retry implemented in candidate.
- [ ] Browser persistence/reconnect acceptance; preserve old conversations through an idempotent migration rehearsal; do not enable chat rollout before two-account staging.

### Batch 4 — progression, tasks and user collections
- [ ] Move XP, level, achievement and reward calculation to trusted server logic; the browser must not award or increment currency/XP directly.
- [ ] Make daily task completion and reward claims atomic and idempotent; prevent replay and concurrent double claims.
- [ ] For travels, restaurants, movies, books and dreams, implement owner-scoped CRUD with allowlisted fields and bounded input.
- [ ] Validate immutable/server-managed fields on create and update.
- [ ] Emulator matrix: owner CRUD succeeds; another authenticated user and anonymous user are denied; forged owner IDs and reward fields are rejected.

### Batch 5 — Rules rollout gate
- [ ] Every path in this matrix has an explicit rule or remains server-only.
- [ ] Every rule has positive and negative Emulator tests, including query behavior.
- [ ] All corresponding browser services use the approved callable or owner-scoped contract; no legacy direct writes remain for that path.
- [ ] Full application regression and two-account staging pass on the exact candidate commit.
- [ ] Only after review may a separate production Rules change be proposed.

**Hard stop:** do not enable any broad `users/{uid}/**` read/write rule. It would grant access to nested friends, requests, notifications, chat summaries and progression records that have different trust requirements.

## Explicit non-actions

- Candidate branch Rules now allow only public-profile projection reads, owner-scoped inbox reads and participant-only chat/message reads; all chat client writes remain denied.
- No production Rules publication or data migration.
- No public profile or chat visibility assumptions have been enabled.
- No client writes to username reservations or registry are permitted.

## Public profile document contract (candidate; not deployed)

`publicProfiles/{uid}` is a server-generated projection and must exist only when the owner explicitly sets `privacy.profile` to `public`. Missing, legacy, unknown or `private` values mean no public document; category-level legacy defaults do not establish profile-level consent. When enabled, the projection may contain only:

- `uid`, normalized `username`, bounded `displayName`, `bio`, `location`.
- `avatar` and `website` only as HTTPS URLs without embedded credentials.
- `createdAt` when it is a recognized Firestore Timestamp or ISO date.
- `stats` containing only `travels`, `restaurants`, `movies`, `books`, `dreams` whose corresponding category privacy flag is explicitly `public`. `restaurants` maps to legacy `privacy.food`. Missing/unknown flags hide the statistic. `friends` count is omitted until a dedicated visibility preference exists.

It must never contain email, last login, `usernameNormalized`, friends list, achievements, account preferences, or the privacy preference map itself. `server/public-profile.js` implements only this deterministic projection and is covered by `server/public-profile.test.js`; it does not perform authorization, persistence, synchronization, migration, or Rules enforcement. It is not wired into the running application and no public profile documents are currently created by this change. The projection returns `null` unless the separate `privacy.profile === 'public'` opt-in is present.


### Consent hardening — 2026-11-22

The public projection now has a separate profile-level consent gate. This is deliberately distinct from legacy category preferences: historical signup defaults marked several categories as public, but those defaults are not treated as consent to publish a public profile. Missing, unknown and private profile-level visibility produce no projection. Category statistics remain independently filtered.


### Profile visibility callable — candidate implementation

- `updateProfileVisibilityV1` is an App Check-enforced callable in `europe-west3`.
- The authenticated UID is taken only from callable auth context; the client cannot select another UID or send arbitrary profile fields.
- The callable requires the complete allowlisted visibility map: `profile`, `travels`, `food`, `movies`, `books`, `dreams`, each exactly `public` or `private`.
- It atomically replaces the legacy privacy map and creates/updates or deletes `publicProfiles/{uid}` using the allowlist projection. Legacy public defaults are overwritten only after the owner submits the complete new settings.
- Unit tests cover auth, malformed paths, unknown/missing keys, public projection, private deletion, missing profile and generic storage errors.
- The callable is not yet wired to the browser UI; App Check provider configuration, Emulator callable tests, Rules for public profile reads, consent UX and staging remain NOT DONE. Do not deploy.


### Client privacy settings wiring — candidate only

The Settings module now exposes explicit profile-level and category-level visibility selectors and invokes the owner-authorized callable through a small client service. The browser initializes Firebase App Check only when a valid reCAPTCHA v3 site key is supplied in `index.html` meta `firebase-app-check-site-key`. The checked-in value is intentionally empty; the privacy save control stays disabled. No Rules have been opened. The existing general profile-edit form still performs legacy direct writes and must be migrated before owner write permissions are introduced.


### Owner profile callable boundary — 2026-11-22

The integration branch now routes the Settings profile editor and AuthService private-profile load through `getMyProfileV1` and `updateMyProfileV1`. Both require Auth and App Check. The update callable accepts only username, displayName, bio and location; username changes require a ready registry and atomically move reservations. If profile visibility is public, the allowlisted public projection is refreshed in the same transaction. This does not authorize any direct client access to `users/{uid}`; Rules remain deny-all and the legacy signup/statistics/level flows still need migration.


### Notification callable boundary — candidate only

- `getMyNotificationsV1` derives the account from Auth, reads only that account's notification subcollection and returns an allowlisted projection (no arbitrary payload fields).
- `markNotificationReadV1` accepts only a notification ID and updates only the authenticated owner's document.
- `markAllNotificationsReadV1` updates the owner's unread records in bounded batches; client-selected UIDs and arbitrary update fields are rejected.
- The browser service no longer creates notification documents or directly reads/writes Firestore. It loads the latest 30 notifications through the callable and refreshes every 30 seconds while the widget is active.
- The existing friend callables remain the only newly migrated notification producers. Achievement/level-up creation is intentionally deferred until progression awards are server-authoritative; message notifications are deferred until the chat send path is server-authoritative.
- Unit tests cover App Check options, auth, owner isolation, allowlist projection, input validation and read-state changes. Emulator and two-account staging remain NOT DONE.


### Chat V2 private conversation callables — candidate only

V1.0 scope is one-to-one private conversations. Group chats remain post-v1.0 and are not part of this migration batch.

- `createPrivateChatV2` requires reciprocal friendship, derives a stable SHA-256 chat ID from the two UIDs and creates canonical `chats/{chatId}` membership metadata plus two owner-scoped inbox summaries atomically.
- `sendPrivateMessageV2` accepts only `chatId` and bounded text; sender and recipient are derived from callable Auth and the canonical participant list. Message, summaries, unread counter and a content-free notification are committed in one transaction.
- `getPrivateChatHistoryV2` returns the latest 50 messages only to a participant and exposes an allowlisted projection.
- `getPrivateMessageStatusV2`, `markPrivateMessageReadV2`, `markPrivateMessagesReadV2` and `getPrivateChatUnreadV2` are participant-authorized read-receipt/unread operations; batch receipts update up to 50 messages in one transaction.
- Existing legacy chat documents are not rewritten or deleted. The legacy browser ChatService/RealtimeService is not yet migrated; no feature gate is enabled.
- Unit tests cover reciprocal-friend creation, deterministic IDs, membership enforcement, payload validation, bounded history projection, message privacy, read receipts and unread isolation. Exact-HEAD CI, Emulator matrix, client integration and legacy migration rehearsal remain NOT DONE.


### Chat V2 browser and Rules candidate — 2026-11-23

- Browser `ChatV2Service` is guarded by both `firebase-functions-backend-ready` and `chat-v2-enabled`; both checked-in meta flags remain false.
- Chat create, contact discovery, inbox projection, message send, history pages and read-state operations use App Check-enforced callables.
- Chat list and message updates use read-only Firestore listeners. Candidate Rules allow only owner inbox reads and participant reads; client writes to chat metadata, messages and inbox summaries are denied.
- Message sends use a client-generated stable message ID. The server stores that ID as the message document ID and returns the existing result on a same-content retry without duplicating notifications or unread counts.
- History callable returns 50-message pages with a document cursor; the chat screen loads older pages when scrolled to the top. Read receipts for a visible page are batched into one transaction.
- Account changes stop realtime listeners and clear cached chat IDs, contacts and pending retry IDs.
- Added callable unit tests, callable Emulator scenarios and a Firestore Rules Emulator matrix. All are added but execution on exact HEAD is still pending.
- Remaining blockers: exact-HEAD Unit/Emulator execution, browser IndexedDB and two-account offline/reconnect acceptance, legacy chat migration rehearsal, real App Check/staging transport. Do not enable the feature gate.


### Block enforcement — 2026-11-23

- Added `blockUserV1`, `unblockUserV1` and participant-scoped `getChatBlockStatusV2` callables.
- A block in either direction prevents new private chat creation and message sends. Existing message history remains available to the participants.
- Blocked pairs are removed from the new-chat contact projection.
- Chat V2 header includes block/unblock control; composer is disabled whenever either participant has blocked the other or block status cannot be verified.
- Block records remain server-only under the deny-by-default catch-all Rules.
- Unit and Firestore Emulator regression cases added. Exact-HEAD execution remains pending.


### Encrypted offline outbox — 2026-11-23

- Message bodies are persisted only after AES-GCM-256 encryption; the key is a non-extractable CryptoKey stored in IndexedDB and scoped to the signed-in Firebase UID.
- Additional authenticated data binds each ciphertext to the account UID, canonical chat ID and stable client message ID.
- The local queue is not end-to-end encryption and does not replace server-side authorization or Firestore Rules.
- On reconnect, queued messages are sent sequentially using the original client message ID. Successful sends are removed; permission-denied messages remain encrypted and are marked blocked.
- Account switching stops the previous account's active flush. Encrypted records remain local for that account and are not included in another account's queue projection.
- Browser-level IndexedDB durability, multi-tab behavior and two-account staging still require explicit acceptance.

## Client Firestore call-site audit — 2026-11-23 (source inspection)

This pass inspected the integration-branch browser service implementations, not just the access matrix. It confirms several existing UI paths still depend on direct client Firestore access. The candidate deny-all catch-all Rules intentionally block these paths; do not loosen Rules to make them work.

### P0 — progression and rewards are still client-authoritative

- `js/services/daily-tasks.service.js` directly reads, creates and updates `users/{uid}/dailyTasks/current`.
- Task progress is calculated in the browser from a caller-supplied action. A client can forge progress if this path is ever opened to writes.
- `claimTaskReward` marks a task claimed in one client write and then calls the client-side `LevelService.addXP` in a separate operation. This is not atomic; failures can consume a claim without granting XP, and concurrent claims require server-side idempotency.
- `claimBonusReward` sets `bonusClaimed` in the browser and returns 150 without any server-side reward transaction.
- `js/services/level.service.js` directly increments `users/{uid}.stats.xp`; its client-supplied `action` selects the XP amount. It then reads the profile again and calculates the level in the browser.
- `js/services/achievements.service.js` reads `users/{uid}` and writes the `achievements` array from client-calculated stats. Achievement awards and level-up notifications therefore are not yet server-authoritative.
- No progression/daily-task callable module is currently exported from `server/index.js`.

**Required design:** server-owned progression state; trusted domain mutations emit progress from validated server-side operations; reward claims use an idempotent transaction with server-calculated XP/bonus and immutable claim IDs. Do not add a generic callable that trusts a client-provided `action`, `progress`, `xp`, `level`, `completed` or `claimed` value.

### P0 — friends UI reads bypass the new callable boundary

- [x] Added `getMyFriendsV1`, `getMyFriendRequestsV1` and `getMySentFriendRequestsV1` owner-scoped App Check-enforced callables. They derive UID only from Auth, cap each list at 100 records and return an allowlisted public-profile projection.
- [x] Migrated `FriendsService` friends/incoming/outgoing list reads to those callables; removed its unused direct `publicProfiles/{uid}` document read. Username search remains a bounded public-profile query.
- [x] Added callable unit tests for App Check configuration, owner identity, anonymous rejection, extra-payload rejection and private-field exclusion; registered the suite in root `npm test`.
- [ ] Run the new unit suite and full exact-HEAD CI; static source changes are not execution evidence.
- [ ] Add Emulator coverage and test with two real accounts. Lists currently return at most 100 records; pagination is outside this V1.0 batch.

### P1 — owner collections and aggregate stats remain direct-client paths

- The inspected Book and Travel services perform direct owner collection CRUD and update `users/{uid}.stats.*` from the browser.
- Restaurant service does the same; Movies and Dreams follow the same legacy client-service pattern recorded in this matrix.
- Owner path scoping alone is insufficient: arbitrary spread payloads and direct aggregate-stat writes can alter server-managed fields.
- These paths need explicit per-collection allowlists and bounded payload validation, or server callables. Aggregate counters must be derived/reconciled server-side, never accepted from a client write.

### Rules and rollout decision

- Keep `firestore.rules` deny-by-default for all unapproved paths.
- Do not add broad `users/{uid}/**` owner read/write rules.
- Do not deploy the candidate Rules, Functions or client code to the configured Firebase project; the browser config currently names `dream-and-go`, while the CI Emulator uses `demo-dream-and-go`.
- No live Firestore access, data migration, Rules deployment or production write was performed during this source audit.

### Ordered implementation batches

1. Add read-only owner-scoped Friends list/request callables and migrate the FriendsService reads; test owner A/B, anonymous and unrelated caller.
2. Design progression + daily-task server state and trusted event sources; implement atomic/idempotent reward claims and server-side achievement awards.
3. Migrate Books/Travels/Restaurants/Movies/Dreams CRUD to validated owner-scoped contracts; derive aggregate stats on the server.
4. Only then add narrowly scoped Rules for any browser reads that remain necessary, with positive/negative query Emulator tests.
5. Run exact-HEAD CI and staging with two independent accounts before any rollout.


### Friends list callable migration — 2026-11-23

- Friend list, incoming request and outgoing request reads now use three Auth-derived, App Check-enforced callable endpoints.
- Each endpoint accepts an empty payload only, reads at most 100 relationship records for the authenticated UID, and returns a bounded allowlist of public profile fields plus ISO timestamps.
- The browser FriendsService maps those ISO timestamps back to Date objects for existing UI consumers.
- Removed unused direct document reads from FriendsService; username search remains a query against the publicProfiles collection and uses a narrow stats projection.
- Added `server/friends-read-callables.test.js` and included it in the root explicit test command.
- No Firestore Rules were opened. No callable deployment or production Firebase access occurred.
- Pending: run unit suite/full CI, add callable Emulator coverage, and perform two-account staging acceptance. Pagination beyond 100 relationships is deferred.


### Friends callable Emulator coverage — 2026-11-23

- Added `server/friends-read-callables.emulator.test.js`, discovered by the existing serial `*emulator.test.js` test command.
- Seeds isolated owner/related accounts and checks friends, incoming requests and sent requests; verifies an unrelated account sees only its own empty list.
- Verifies anonymous access and client-supplied UID are rejected, and email/private stats never enter the public projection.
- Bounded list reads use a 101-record lookahead to return at most 100 rows with an accurate `truncated` indicator.
- Test execution remains pending because no exact-HEAD Emulator run has been observed.


### Friends UI realtime-reader retirement — 2026-11-23

- [x] Replaced FriendsModule's three Firestore realtime subscriptions with authenticated FriendsService callable reads.
- [x] Removed the now-unused `subscribeToFriends`, `subscribeToFriendRequests` and `subscribeToSentRequests` direct Firestore listeners from RealtimeService. Chat profile lookup remains because it is used by chat UI and reads only the public profile projection.
- [x] Added request sequencing so stale tab responses cannot overwrite the currently selected list.
- [x] Fixed relationship-action refresh behavior: accepting a request refreshes the active incoming-request tab rather than launching three competing asynchronous list loads.
- [ ] Browser-level UI verification and exact-HEAD CI remain pending. Friend lists now refresh on tab entry and after the relevant action; they are not realtime-pushed. This is intentional for the callable-only V1.0 access boundary.


### Friends actions Emulator regression — 2026-11-23

- [x] Added `server/friends-callables.emulator.test.js` using isolated Firestore Emulator documents and real Admin SDK transactions.
- [x] Covers send → accept → remove lifecycle, reciprocal friendship documents, request cleanup and both users' `stats.friends` counters.
- [x] Covers reject and sender cancel cleanup of reciprocal request records.
- [ ] Execute both Friends Emulator suites against a running Firestore Emulator and full exact-HEAD CI. The tests invoke callable handlers with controlled Auth contexts; they do not emulate the HTTPS callable transport or App Check token verification.
- [ ] Complete browser-level two-account UI acceptance.

### Friends UI error-state and request efficiency hardening — 2026-11-23

- [x] Friends page now requests only the initially active Friends list instead of launching three simultaneous list requests and discarding two responses.
- [x] Relationship actions refresh only the currently visible list through one shared helper.
- [x] FriendsService no longer converts authentication, App Check, network or backend failures into an empty array. The UI's existing error state now distinguishes unavailable data from a genuinely empty list.
- [x] Missing/invalid relationship timestamps remain null rather than being replaced with the current time.
- [ ] Run exact-HEAD unit, Emulator, browser and syntax CI; no successful run is available yet.
- [ ] Complete real browser two-account acceptance and callable transport/App Check verification.

### Friends UI race and duplicate-action protection — 2026-11-23

- [x] Username search now ignores both stale successful responses and stale error responses after switching tabs or starting a newer search.
- [x] Accept, reject, cancel and remove buttons disable while their callable action is in flight, preventing accidental duplicate submissions; controls are re-enabled after a reported failure.
- [x] Reject now refreshes the currently active relationship list through the shared refresh path.
- [x] Removed obsolete subscription-state fields left behind after the Firestore realtime listeners were retired.
- [ ] Execute unit, browser, Emulator and syntax checks on exact HEAD; this branch has not yet produced an observed passing CI run.
- [ ] Real two-account browser acceptance and HTTPS Callable/App Check transport checks remain pending.

### Friends ↔ Chat V2 eligibility regression — 2026-11-23

- [x] Verified Chat V2 contact discovery is derived from the authenticated user's current `users/{uid}/friends` collection and excludes either-direction blocks.
- [x] Verified server-side private chat creation requires reciprocal friend records and rejects blocked participants.
- [x] Added a regression test modelling the committed state after friend removal: contact discovery no longer returns the former friend, and creating/recreating a private chat is denied.
- [x] Explicitly verified that removing friendship does not silently delete the pre-existing conversation from the user's inbox. Existing conversation retention is preserved.
- [ ] Execute the updated Chat V2 unit suite and full exact-HEAD CI.
- [ ] Verify the Friends → Chat V2 flow with two real staging accounts and App Check.

### Chat V2 reciprocal-contact integrity — 2026-11-23

- [x] Contact discovery now verifies both the current user's friendship record and the reciprocal record owned by the other user.
- [x] One-sided/orphaned friendship records are excluded from Chat V2 contacts instead of presenting a contact that will fail when a conversation is opened.
- [x] Added a regression test for an orphaned friendship record; private chat creation remains server-denied without reciprocal records.
- [ ] Run the Chat V2 unit suite and full exact-HEAD CI; execution is not yet observed.
- [ ] Confirm the behavior with two staging accounts after real friend removal and re-addition.

### Chat V2 conversation-open race protection — 2026-11-23

- [x] Added monotonically increasing request identity to asynchronous conversation opening.
- [x] Stale contact/profile, chat-creation and block-status responses are ignored after the user switches conversations or closes the current one.
- [x] Message subscription callbacks verify that their conversation is still the active conversation before updating the UI.
- [x] Closing a conversation invalidates any pending open operation.
- [ ] Run browser-level rapid-switch regression (A → B while A's profile/chat/block request is delayed) and exact-HEAD CI.
- [ ] Complete two-account staging acceptance; no successful browser/CI run is claimed.

### Chat V2 block-state race and transition hardening — 2026-11-23

- [x] Block-status refreshes are scoped to the active chat and ignore late responses after a conversation switch or close.
- [x] Block/unblock actions capture the target UID and chat ID; their responses cannot overwrite the UI of a subsequently opened conversation.
- [x] Switching/closing conversations invalidates pending block actions and resets only the new view's pending state.
- [x] Block/unblock confirmation no longer leaves the button in a pending state when the user cancels.
- [x] After a block mutation, the UI refreshes the authoritative server status and only reports success when the expected state is confirmed.
- [ ] Verify live block/unblock while both users have the conversation open, including immediate message-send attempts from both sides.
- [ ] Run exact-HEAD automated tests and browser acceptance; no successful CI or staging run is claimed.

### Chat V2 unilateral block/unblock regression — 2026-11-23

- [x] Added a server-callable regression where both participants block each other, then only one side unblocks.
- [x] Confirms the remaining partner-side block continues to hide the contact, reports `canSend: false`, and rejects message delivery.
- [x] Chat UI block-status refresh and block/unblock action results are scoped to the active chat; late responses cannot overwrite a newly opened conversation.
- [x] A cancelled block confirmation does not enter a pending state.
- [ ] Execute the updated Chat V2 unit suite and full exact-HEAD CI.
- [ ] Verify both clients' live UI and message composer behavior with two staging accounts.

### Friends legacy relationship counter integrity — 2026-11-23

- [x] Friend removal now decrements each user's friend counter only when that user's friendship document actually exists.
- [x] Both reciprocal records are still removed atomically when present; an orphaned one-sided record is repaired without changing the unaffected user's count.
- [x] Added regression coverage for both legacy shapes: actor-only record and target-only record, with non-zero unrelated friend counts preserved.
- [ ] Execute Friends callable tests and the full exact-HEAD test/syntax suites.
- [ ] Validate legacy counter reconciliation against real staging data before release.

### Friends remove/re-add lifecycle and duplicate acceptance — 2026-11-23

- [x] Added a full callable lifecycle regression: remove an existing friend, send a fresh request, accept it, and verify reciprocal records and both counters return to the expected value.
- [x] The lifecycle test verifies pending request documents are removed after acceptance.
- [x] Repeated acceptance after the request has been consumed is rejected and does not change friend counters or create a duplicate acceptance notification.
- [ ] Execute Friends callable tests and the full exact-HEAD test/syntax suites.
- [ ] Verify remove/re-add notifications and counts with two staging accounts.

### Friends read-model reciprocal integrity — 2026-11-23

- [x] Friend-list reads now verify the reciprocal `users/{friendUid}/friends/{ownerUid}` record before returning a friend.
- [x] One-sided legacy friendship records are omitted from the visible Friends list; incoming and outgoing request lists retain their own request semantics.
- [x] Extended read-callable tests with a valid reciprocal friend and an orphaned one-sided friend record.
- [x] Existing allowlisted profile projection and App Check requirements remain unchanged.
- [ ] Run `server/friends-read-callables.test.js`, Friends callables tests, and the full exact-HEAD test/syntax suites.
- [ ] Validate the visible list and notification delivery on two staging accounts.

### Notifications delivery and error-state integrity — 2026-11-23

- [x] NotificationsService no longer converts a failed protected fetch into an empty inbox; it reports a separate load-error callback.
- [x] NotificationsWidget displays a retry state instead of misleading "Нет уведомлений" and keeps the unread badge intact until fresh data arrives.
- [x] Manual retry re-establishes the subscription and refresh cycle.
- [x] Refresh-after-mark-read verifies that the same subscription is still active before invoking its callback.
- [x] Friend callable regression asserts duplicate friend requests create exactly one `friend_request` notification; acceptance lifecycle already asserts one `friend_accepted` notification.
- [ ] Run notification/friend callable suites and full exact-HEAD CI/syntax checks.
- [ ] Verify delivery, badge counts, retry and navigation with two staging accounts.

### Friends notification payload and navigation contract — 2026-11-23

- [x] Request notification regression now verifies the `#friends` destination, sender UID, unread state, and deduplication.
- [x] Acceptance notification regression verifies the accepting user's profile destination, sender UID, unread state, and deduplication.
- [x] Reviewed notification route allowlisting: only registered internal routes are accepted; profile routes permit a validated UID segment.
- [ ] Execute Friends, Notifications, and full exact-HEAD test/syntax suites.
- [ ] Verify notification click-through and unread badge behavior in a two-account staging session.

### Notifications unavailable-state badge preservation — 2026-11-23

- [x] When protected notification backend configuration is unavailable, the widget shows its explicit unavailable state without replacing the unread badge with a false zero.
- [x] A genuine successful empty response still renders the empty-inbox state and updates the badge to zero.
- [x] A request failure continues to use the retry state and preserves the last known badge.
- [ ] Execute notification, Friends, Chat V2, and full exact-HEAD test/syntax suites.
- [ ] Verify unavailable, retry, unread badge, mark-read, and navigation behavior in browser with two staging accounts.


### Public/private profile projection acceptance — 2026-12-01

- [x] Added Firestore Rules Emulator coverage for public projection reads by anonymous visitors, other authenticated accounts and the owner.
- [x] Verified clients cannot create, update or delete `publicProfiles/{uid}`; writes remain server-managed.
- [x] Exact-HEAD CI run [46612547578](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46612547578) passed on `2e5a1b8ec5a7c497491aca4e2d10d69219618714`; Firestore Emulator suite **32/32** passed.
- [ ] Live two-account staging acceptance and deployed Rules verification remain **NOT DONE**; no production Rules were changed.


### Friends, requests and notifications — client access boundary — 2026-12-01

- [x] Added Rules Emulator coverage for `users/{uid}/friends`, `friendRequests`, `sentRequests` and `notifications`.
- [x] The test seeds representative documents with Rules disabled, then verifies both the owner and another authenticated account cannot read them directly; client writes/deletes are also denied.
- [ ] Exact-HEAD CI for this new test is pending.
- [ ] Friends/requests/notifications remain accessed through authenticated, App-Check-protected callables; live two-account staging acceptance is still required.


### Friends, requests and notifications — client access boundary — CI verified — 2026-12-01

- [x] Exact-HEAD run [46613067033](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46613067033) passed on `0f22cebf3e96e2a2069f2f1347b13ddb0304d405`.
- [x] Rules Emulator test verified owner and unrelated authenticated accounts cannot directly read `friends`, `friendRequests`, `sentRequests` or `notifications`; direct client writes/deletes are denied.
- [x] Unit **230/230**, Chromium **4/4**, Firestore Emulator **32/32**, syntax **121 files** passed on that exact HEAD.
- [ ] Live two-account staging acceptance and deployed Rules verification remain **NOT DONE**.

### Chat V2 Firestore access boundary — acceptance test added — 2026-12-01

- [x] Added Rules Emulator coverage for private inbox summaries, canonical chat documents and chat messages.
- [x] Expected access: inbox summaries are owner-only; chat and messages are readable only by listed participants; outsiders are denied.
- [x] Client create/update/delete of canonical chat/message records is denied; participant membership cannot be forged from the client.
- [ ] Exact-HEAD CI for this new test is pending.
- [ ] Live two-account staging acceptance and deployed Rules verification remain **NOT DONE**.


### Chat V2 Firestore access boundary — CI verified — 2026-12-01

- [x] Exact-HEAD run [46614057504](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46614057504) passed on `2cb3045086ee83e0c912b2e7ae889c7986d1d840`, including the Chat V2 Rules test added in `6d9a1c8`.
- [x] Verified owner-only inbox summary reads, participant-only canonical chat/message reads, outsider denial, and server-only chat/message writes.
- [x] All workflow steps passed: unit tests, real Chromium offline queue tests, Firestore Emulator integration tests, JavaScript syntax and cleanup.
- [ ] Staging two-account acceptance and deployed Rules verification remain **NOT DONE**.

### Block relationships — server-only access test added — 2026-12-01

- [x] Added Rules Emulator coverage for both directions of `users/{uid}/blockedUsers/{targetUid}`.
- [x] Verifies neither blocker, blocked user, nor unrelated account can directly read the block records; client create/update/delete is denied.
- [ ] Exact-HEAD CI for this new block-boundary test is pending.
- [ ] Live block/unblock behavior with two staging accounts and App Check remains **NOT DONE**.


### Block relationships — CI verified — 2026-12-01

- [x] Exact-HEAD run [46616460062](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46616460062) passed on `d9db3ab7d66be067d1ccb60704bbd3e2c8da8513`, including the block-boundary Rules Emulator test added in `4f8cfb2`.
- [x] Firestore Emulator suite: **35/35 passed**. Unit tests: **230/230**. Chromium: **4/4**. JavaScript syntax: **121 files**.
- [x] Both block-record directions are unreadable to blocker, blocked user and unrelated user; direct client create/update/delete is denied.
- [ ] Live block/unblock behavior, immediate send rejection and two-account UI acceptance in staging remain **NOT DONE**.


### Legacy personal collections — deny-by-default regression guard added — 2026-12-01

- [x] Added Rules Emulator fixtures for `travels`, `restaurants`, `movies`, `books`, `dreams` and `dailyTasks/current`.
- [x] Test asserts anonymous, owner and unrelated account reads are denied while these legacy services have not been migrated to owner-scoped APIs.
- [x] Test asserts owner direct create/update/delete are denied; this intentionally preserves the current safe deny-by-default posture.
- [ ] Exact-HEAD CI for this regression guard is pending.
- [ ] These collections are not accepted as functional owner CRUD yet; migrate their browser services to validated owner-scoped APIs, then add positive owner and negative cross-account Rules/API tests before any Rules expansion.


### Legacy personal collections — deny-by-default regression guard CI passed — 2026-12-01

- [x] Exact-HEAD run [46632835739](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46632835739) passed on `30a7ea602627a21c9bb054e7e51d09d8163da7d1`.
- [x] Firestore Emulator suite: **36/36 passed**; Unit: **230/230**; Chromium: **4/4**; JavaScript syntax: **121 files**.
- [x] The legacy personal collection guard verifies both individual document reads and collection queries are denied to owner, other account and anonymous clients; owner direct create/update/delete are denied.
- [ ] XP/level/achievement direct-write regression test has now been added; exact-HEAD CI is pending.
- [ ] Functional owner-scoped CRUD and server-verified progress/reward workflows remain **NOT DONE**; deny-by-default is a security guard, not functional acceptance.


### XP, level and achievement client-write protection — CI verified — 2026-12-01

- [x] Exact-HEAD run [46640549984](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46640549984) passed on `4368d1092e931116ed6bdd70a9990d5d2fbf6605`.
- [x] Firestore Emulator suite: **37/37 passed**, including direct XP/level/achievement mutation denial.
- [x] Unit: **230/230**; real Chromium: **4/4**; JavaScript syntax: **121 files**.
- [x] Test verifies anonymous, owner and unrelated account cannot directly read the private user document; client writes to XP, level, achievements and user root are denied.
- [ ] Server-authoritative XP calculation, task completion verification and exactly-once reward claims remain **NOT DONE**. Rules protection alone does not award rewards or verify actions.


### Travels — owner-scoped callable migration implemented; CI pending — 2026-12-01

- [x] Added `listMyTravelsV1`, `getMyTravelV1`, `createMyTravelV1`, `updateMyTravelV1`, `deleteMyTravelV1` in `server/travel-callables.js`; every endpoint derives the owner UID from Auth and enforces App Check in `europe-west3`.
- [x] Added strict allowlists and validation for travel fields, enums, IDs, budget, rating and HTTPS photo URLs; timestamps are generated server-side.
- [x] Server recomputes `stats.travels`, `stats.travelsPlanned`, `stats.travelsVisited`; client no longer writes these counters.
- [x] Switched `TravelService` to the callable adapter; its public method signatures and UI result shapes are retained. The client does not send UID to any callable.
- [x] Legacy Firestore client access to `users/{uid}/travels` remains denied by the catch-all Rules policy; no Rules expansion or deployment was made.
- [x] Added unit validation tests, client adapter tests, callable export/App Check contract checks, and Firestore Emulator owner CRUD/isolation tests.
- [ ] Exact-HEAD CI and Emulator execution for this migration are pending.
- [ ] Two-account staging verification and production release remain **NOT DONE**.


### Travels — exact-HEAD CI passed — 2026-12-01

- [x] Run [46649512320](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46649512320) passed on exact HEAD `c4ba347997929f782bddced0373039438c287410`.
- [x] Unit **240/240**, Chromium **4/4**, Firestore Emulator **39/39**, JavaScript syntax passed.
- [x] Emulator subtests verified owner-scoped travel CRUD, other-account isolation, forged UID/unknown field rejection and server-owned aggregate stats.
- [x] UI delete handler now reports failure and refreshes only after successful deletion.
- [ ] Live staging callable/App Check transport and two-account browser acceptance remain **NOT DONE**.

### Restaurants — callable migration implemented; exact-HEAD CI pending — 2026-12-01

- [x] Added five owner-scoped callables in `server/restaurant-callables.js`, all Auth-derived UID and App Check enforced in `europe-west3`.
- [x] Added strict validation for cuisine, status, text bounds, rating, average bill, dishes, photos and field allowlist; server timestamps and server-owned aggregate stats.
- [x] Replaced direct Firestore access in `RestaurantService` with callable client adapter; retained existing public method signatures and response shapes.
- [x] Added callable unit tests, client adapter tests, callable export/App Check contract checks, and Firestore Emulator owner CRUD/isolation tests.
- [x] Fixed UI deletion feedback so a failed server deletion is not presented as success.
- [ ] Exact-HEAD CI and Emulator execution pending. Do not mark restaurants accepted until they pass.
- [ ] Staging two-account acceptance remains **NOT DONE**.


### Movies — callable migration implemented; exact-HEAD CI pending — 2026-12-01

- [x] Added five owner-scoped callable endpoints in `server/movie-callables.js`; Auth-derived UID and App Check enforced in `europe-west3`.
- [x] Added strict validation for TMDB ID, title/metadata, HTTPS poster/backdrop URLs, rating bounds, genre IDs, production countries, status and field allowlist.
- [x] Server generates timestamps and recomputes movie aggregate stats without overwriting unrelated profile stats.
- [x] Replaced personal Firestore CRUD in `MovieService` with callable adapter; public service methods and TMDB search/details remain intact.
- [x] Added account-scoped in-memory collection cache, client adapter tests, callable unit tests, export/App Check contract checks and Firestore Emulator owner CRUD/isolation tests.
- [x] Fixed movie delete UI to show server errors instead of false success.
- [ ] Exact-HEAD CI and Emulator execution pending. Movies are **NOT ACCEPTED** until the full workflow passes.
- [ ] Staging two-account callable/App Check acceptance remains **NOT DONE**.


### Books — callable migration implemented; exact-HEAD CI pending — 2026-12-01

- [x] Added five owner-scoped callable endpoints in `server/book-callables.js`; Auth-derived UID and App Check enforced in `europe-west3`.
- [x] Added strict validation for title, author, status, genres, year, page counts, reading progress, rating, review, notes, quotes and publication flag.
- [x] Server generates timestamps and recomputes book aggregate stats while preserving unrelated profile stats.
- [x] Replaced personal Firestore CRUD in `BookService` with callable adapter; preserved public service signatures.
- [x] Added client adapter, callable validation, export/App Check contract and Firestore Emulator owner CRUD/isolation tests.
- [x] Added book callable unit tests to root CI and fixed delete UI false-success feedback.
- [ ] Exact-HEAD CI and Emulator execution pending. Books are **NOT ACCEPTED** until the workflow passes.
- [ ] Staging two-account callable/App Check acceptance remains **NOT DONE**.


### Dreams — callable migration implemented; exact-HEAD CI pending — 2026-12-01

- [x] Added five owner-scoped callable endpoints in `server/dream-callables.js`; Auth-derived UID and App Check enforced in `europe-west3`.
- [x] Added strict validation for title, category, status, description, progress, deadline, step items and publication flag.
- [x] Server generates timestamps and recomputes dream aggregate stats while preserving unrelated profile stats.
- [x] Replaced personal Firestore CRUD in `DreamsService` with callable adapter; preserved public service signatures.
- [x] Added client adapter, callable validation, export/App Check contract and Firestore Emulator owner CRUD/isolation tests.
- [x] Added dream callable unit tests to root CI and fixed delete UI false-success feedback.
- [ ] Exact-HEAD CI and Emulator execution pending. Dreams are **NOT ACCEPTED** until the workflow passes.
- [ ] Staging two-account callable/App Check acceptance remains **NOT DONE**.


### Gamification — transactional callable vertical slice implemented; CI pending — 2026-12-01

- [x] Daily task selection is server-generated and stable per authenticated UID and UTC date.
- [x] Progress is updated only by verified server events from collection creation, first rating/review, dream completion, accepted friend requests and non-duplicate messages.
- [x] Event ledger uses deterministic IDs to prevent replay from incrementing progress/XP more than once.
- [x] Domain XP rewards are calculated on the server; browser action names and XP amounts are no longer trusted.
- [x] Task reward and 150 XP bonus are claimed with Firestore transactions; claimed state and XP update together.
- [x] Level is recalculated from resulting XP on the server.
- [x] Achievement awards are generated from server-owned aggregate stats and persisted idempotently.
- [x] Daily task UI now reads and claims via callable APIs; client XP writes and client progress writes are disabled.
- [x] Added callable/client tests and Firestore Emulator replay/concurrent-claim tests.
- [ ] Exact-HEAD CI and Emulator result pending. Gamification is **NOT ACCEPTED** until the workflow passes.
- [ ] Staging two-account callable/App Check acceptance remains **NOT DONE**.


### Gamification — exact-HEAD CI and Emulator acceptance PASSED — 2026-12-01

- [x] Exact-HEAD run [46665731631](https://github.com/DoctorStrangeSH/DreamAndGo/actions/runs/46665731631) passed on `4401f7b1120f35c2c23ff4f3235006aad2ac812b`.
- [x] Unit: **286/286**; Chromium: **4/4**; Firestore Emulator: **49/49**; JavaScript syntax: **151 files**.
- [x] Daily task generation and verified-event progress passed Emulator tests.
- [x] Duplicate event replay does not duplicate progress/XP; simultaneous task claims award once; daily bonus is exactly once.
- [x] Five personal collection CRUD suites passed with server-owned stats and verified XP.
- [ ] Live staging App Check/callable transport and two-account acceptance remain **NOT DONE**. No production Rules changes.
