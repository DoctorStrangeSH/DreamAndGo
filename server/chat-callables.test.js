import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatCallables, privateChatId } from './chat-callables.js';

class TestHttpsError extends Error {
    constructor(code, message) {
        super(message);
        this.code = code;
    }
}

function createHarness(seed = {}) {
    const records = new Map(Object.entries(seed));
    const registrations = [];
    let nextId = 0;
    const timestamp = { toMillis: () => 1700000000000 };
    const snapshot = (path) => {
        const value = records.get(path);
        return {
            id: path.split('/').at(-1),
            ref: documentRef(path),
            exists: value !== undefined,
            data: () => value,
            get: field => value?.[field]
        };
    };
    const documentRef = path => ({
        path,
        id: path.split('/').at(-1),
        collection(name) {
            return collectionRef(`${path}/${name}`);
        },
        async get() { return snapshot(path); }
    });
    const collectionRef = path => ({
        path,
        doc(id) {
            const documentId = id || `auto-${++nextId}`;
            return documentRef(`${path}/${documentId}`);
        },
        limit(count) {
            return {
                async get() {
                    const docs = [...records.entries()]
                        .filter(([key]) => key.startsWith(`${path}/`) &&
                            !key.slice(path.length + 1).includes('/'))
                        .slice(0, count)
                        .map(([key]) => snapshot(key));
                    return { docs, empty: docs.length === 0, size: docs.length };
                }
            };
        },
        orderBy(field, direction = 'asc') {
            let cursorPath = null;
            const builder = {
                startAfter(cursor) {
                    cursorPath = cursor.ref?.path || cursor.path;
                    return builder;
                },
                limit(count) {
                    return {
                        async get() {
                            let entries = [...records.entries()]
                                .filter(([key]) => key.startsWith(`${path}/`) &&
                                    !key.slice(path.length + 1).includes('/'))
                                .sort((a, b) => {
                                    const av = a[1][field]?.toMillis?.() || a[1][field] || 0;
                                    const bv = b[1][field]?.toMillis?.() || b[1][field] || 0;
                                    return direction === 'desc' ? bv - av : av - bv;
                                });
                            if (cursorPath) {
                                const cursorIndex = entries.findIndex(([key]) => key === cursorPath);
                                if (cursorIndex >= 0) entries = entries.slice(cursorIndex + 1);
                            }
                            const docs = entries.slice(0, count).map(([key]) => snapshot(key));
                            return { docs, empty: docs.length === 0, size: docs.length };
                        }
                    };
                }
            };
            return builder;
        }
    });
    const db = {
        collection: collectionRef,
        async runTransaction(callback) {
            const pending = [];
            const transaction = {
                async get(ref) { return snapshot(ref.path); },
                create(ref, data) { pending.push({ type: 'create', path: ref.path, data }); },
                set(ref, data, options = {}) { pending.push({ type: 'set', path: ref.path, data, merge: options.merge }); },
                update(ref, data) { pending.push({ type: 'update', path: ref.path, data }); },
                delete(ref) { pending.push({ type: 'delete', path: ref.path }); }
            };
            const result = await callback(transaction);
            for (const op of pending) {
                if (op.type === 'create') {
                    if (records.has(op.path)) throw new Error('already exists');
                    records.set(op.path, op.data);
                } else if (op.type === 'set') {
                    records.set(op.path, op.merge
                        ? { ...(records.get(op.path) || {}), ...op.data }
                        : op.data);
                } else if (op.type === 'update') {
                    if (!records.has(op.path)) throw new Error('missing document');
                    records.set(op.path, { ...records.get(op.path), ...op.data });
                } else if (op.type === 'delete') {
                    records.delete(op.path);
                }
            }
            return result;
        }
    };
    const callables = createChatCallables({
        onCall(options, handler) {
            registrations.push({ options, handler });
            return handler;
        },
        HttpsError: TestHttpsError,
        getFirestore: () => db,
        FieldValue: {
            serverTimestamp: () => timestamp,
            increment: amount => ({ increment: amount })
        }
    });
    return { records, registrations, callables };
}

function friendSeed() {
    return {
        'users/alice': { username: 'alice' },
        'users/bob': { username: 'bob' },
        'users/alice/friends/bob': { friendId: 'bob' },
        'users/bob/friends/alice': { friendId: 'alice' }
    };
}

async function createChat(ctx, actor = 'alice', target = 'bob') {
    return ctx.callables.createPrivateChatV2({
        auth: { uid: actor }, data: { targetUid: target }
    });
}

test('all Chat V2 callables enforce App Check in the selected region', () => {
    const ctx = createHarness();
    assert.equal(ctx.registrations.length, 12);
    for (const registration of ctx.registrations) {
        assert.deepEqual(registration.options, { region: 'europe-west3', enforceAppCheck: true });
    }
});

test('private chat IDs are stable and collision-resistant for UID pairs', () => {
    assert.equal(privateChatId('alice', 'bob'), privateChatId('bob', 'alice'));
    assert.notEqual(privateChatId('a_b', 'c'), privateChatId('a', 'b_c'));
});

test('only authenticated friends can create a canonical private chat', async () => {
    const ctx = createHarness(friendSeed());
    const result = await createChat(ctx);
    assert.equal(result.success, true);
    assert.equal(result.chatId, privateChatId('alice', 'bob'));
    const chat = ctx.records.get(`chats/${result.chatId}`);
    assert.deepEqual(chat.participants, ['alice', 'bob']);
    assert.equal(chat.type, 'private');
    assert.equal(chat.schemaVersion, 2);
    assert.equal(ctx.records.get(`users/alice/chats/${result.chatId}`).partnerId, 'bob');
    assert.equal(ctx.records.get(`users/bob/chats/${result.chatId}`).partnerId, 'alice');
});

test('chat creation rejects self-chat and users who are not reciprocal friends', async () => {
    const ctx = createHarness({ 'users/alice': {}, 'users/bob': {} });
    await assert.rejects(createChat(ctx, 'alice', 'alice'), error => error.code === 'invalid-argument');
    await assert.rejects(createChat(ctx), error => error.code === 'permission-denied');
});

test('reopening a private chat repairs a missing owner inbox summary', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    ctx.records.delete(`users/alice/chats/${chatId}`);
    await createChat(ctx, 'bob', 'alice');
    const repaired = ctx.records.get(`users/alice/chats/${chatId}`);
    assert.equal(repaired.chatId, chatId);
    assert.equal(repaired.partnerId, 'bob');
    assert.equal(repaired.type, 'private');
    assert.equal(repaired.unread, 0);
    assert.ok(repaired.lastMessageTime);
});

test('removing reciprocal friendship removes Chat V2 contact eligibility and prevents chat recreation', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);

    // Model the committed state produced by removeFriendV1.
    ctx.records.delete('users/alice/friends/bob');
    ctx.records.delete('users/bob/friends/alice');

    const contacts = await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    });
    assert.deepEqual(contacts, { contacts: [] });

    await assert.rejects(createChat(ctx), error => error.code === 'permission-denied');

    // Removing a friendship does not silently delete an existing conversation.
    const existing = await ctx.callables.getMyPrivateChatsV2({
        auth: { uid: 'alice' }, data: {}
    });
    assert.equal(existing.chats.some(chat => chat.chatId === chatId), true);
});

test('message send derives sender and recipient from authenticated membership', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const result = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'Привет, Боб!', clientMessageId: 'test-message-1' }
    });
    assert.equal(result.success, true);
    const message = ctx.records.get(`chats/${chatId}/messages/${result.messageId}`);
    assert.equal(message.senderId, 'alice');
    assert.equal(message.text, 'Привет, Боб!');
    assert.equal(ctx.records.get(`users/bob/chats/${chatId}`).unread, 1);
    const notification = ctx.records.get(`users/bob/notifications/auto-1`);
    assert.equal(notification.type, 'new_message');
    assert.equal(notification.fromUserId, 'alice');
    assert.equal(notification.message.includes('Привет, Боб!'), false);
});

test('chat contacts are derived from the authenticated user friend list', async () => {
    const seed = {
        ...friendSeed(),
        'publicProfiles/bob': { username: 'bob', displayName: 'Bob', avatar: 'https://example.test/bob.png' }
    };
    const ctx = createHarness(seed);
    const result = await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    });
    assert.deepEqual(result.contacts, [{
        uid: 'bob', username: 'bob', displayName: 'Bob',
        avatar: 'https://example.test/bob.png'
    }]);
    assert.deepEqual(await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'mallory' }, data: {}
    }), { contacts: [] });
});

test('chat contacts exclude orphaned one-sided friendship records', async () => {
    const ctx = createHarness({
        'users/alice': { username: 'alice' },
        'users/bob': { username: 'bob' },
        'users/alice/friends/bob': { friendId: 'bob' },
        'publicProfiles/bob': { username: 'bob' }
    });

    const result = await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    });
    assert.deepEqual(result, { contacts: [] });
    await assert.rejects(createChat(ctx), error => error.code === 'permission-denied');
});

test('blocking either participant prevents chat creation and both directions of messaging', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    assert.deepEqual(await ctx.callables.getChatBlockStatusV2({
        auth: { uid: 'alice' }, data: { chatId }
    }), { blockedByMe: false, blockedByPartner: false, canSend: true });

    await ctx.callables.blockUserV1({
        auth: { uid: 'alice' }, data: { targetUid: 'bob' }
    });
    assert.deepEqual(await ctx.callables.getChatBlockStatusV2({
        auth: { uid: 'alice' }, data: { chatId }
    }), { blockedByMe: true, blockedByPartner: false, canSend: false });
    assert.deepEqual((await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    })).contacts, []);
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'bob' },
        data: { chatId, text: 'blocked', clientMessageId: 'blocked-message' }
    }), error => error.code === 'permission-denied');
    await assert.rejects(createChat(ctx), error => error.code === 'permission-denied');

    await ctx.callables.unblockUserV1({
        auth: { uid: 'alice' }, data: { targetUid: 'bob' }
    });
    assert.deepEqual(await ctx.callables.getChatBlockStatusV2({
        auth: { uid: 'bob' }, data: { chatId }
    }), { blockedByMe: false, blockedByPartner: false, canSend: true });
});

test('a block created by the other participant is also enforced', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    await ctx.callables.blockUserV1({
        auth: { uid: 'bob' }, data: { targetUid: 'alice' }
    });
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' },
        data: { chatId, text: 'blocked from the other side', clientMessageId: 'reverse-block' }
    }), error => error.code === 'permission-denied');
    assert.deepEqual((await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    })).contacts, []);
});

test('unblocking one side does not override the other participant block', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);

    await ctx.callables.blockUserV1({
        auth: { uid: 'alice' }, data: { targetUid: 'bob' }
    });
    await ctx.callables.blockUserV1({
        auth: { uid: 'bob' }, data: { targetUid: 'alice' }
    });

    await ctx.callables.unblockUserV1({
        auth: { uid: 'alice' }, data: { targetUid: 'bob' }
    });

    assert.deepEqual(await ctx.callables.getChatBlockStatusV2({
        auth: { uid: 'alice' }, data: { chatId }
    }), { blockedByMe: false, blockedByPartner: true, canSend: false });
    assert.deepEqual((await ctx.callables.getMyChatContactsV2({
        auth: { uid: 'alice' }, data: {}
    })).contacts, []);
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' },
        data: { chatId, text: 'still blocked', clientMessageId: 'still-blocked' }
    }), error => error.code === 'permission-denied');
});

test('private inbox returns only canonical chats owned by the authenticated user', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const result = await ctx.callables.getMyPrivateChatsV2({
        auth: { uid: 'alice' }, data: {}
    });
    assert.equal(result.chats.length, 1);
    assert.equal(result.chats[0].chatId, chatId);
    assert.equal(result.chats[0].partnerId, 'bob');
    assert.equal(result.chats[0].partnerName, 'bob');
    const outsider = await ctx.callables.getMyPrivateChatsV2({
        auth: { uid: 'mallory' }, data: {}
    });
    assert.deepEqual(outsider, { chats: [] });
});

test('outsiders cannot send messages or read private history', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'mallory' }, data: { chatId, text: 'intrusion', clientMessageId: 'test-message-2' }
    }), error => error.code === 'permission-denied');
    await assert.rejects(ctx.callables.getPrivateChatHistoryV2({
        auth: { uid: 'mallory' }, data: { chatId }
    }), error => error.code === 'permission-denied');
});

test('history returns only an allowlisted message projection', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const sent = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'private text', clientMessageId: 'test-message-3' }
    });
    ctx.records.set(`chats/${chatId}/messages/${sent.messageId}`, {
        ...ctx.records.get(`chats/${chatId}/messages/${sent.messageId}`),
        secretInternalField: 'must-not-leak'
    });
    const result = await ctx.callables.getPrivateChatHistoryV2({
        auth: { uid: 'bob' }, data: { chatId }
    });
    assert.equal(result.messages.length, 1);
    assert.deepEqual(Object.keys(result.messages[0]).sort(),
        ['createdAt', 'edited', 'editedAt', 'id', 'read', 'readAt', 'senderId', 'text'].sort());
    assert.equal(result.messages[0].text, 'private text');
});

test('private message history uses a stable cursor and returns bounded pages', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    for (let index = 0; index < 55; index += 1) {
        const messageId = `page-${String(index).padStart(3, '0')}`;
        ctx.records.set(`chats/${chatId}/messages/${messageId}`, {
            senderId: 'alice',
            text: `message ${index}`,
            createdAt: { toMillis: () => 1700000000000 + index },
            read: false,
            edited: false
        });
    }
    const first = await ctx.callables.getPrivateChatHistoryV2({
        auth: { uid: 'alice' }, data: { chatId }
    });
    assert.equal(first.messages.length, 50);
    assert.ok(first.nextCursor);
    const second = await ctx.callables.getPrivateChatHistoryV2({
        auth: { uid: 'alice' }, data: { chatId, beforeMessageId: first.nextCursor }
    });
    assert.equal(second.messages.length, 5);
    assert.equal(second.nextCursor, null);
    const ids = [...first.messages, ...second.messages].map(message => message.id);
    assert.equal(new Set(ids).size, 55);
});

test('read receipt status is visible only to chat participants', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const sent = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'receipt check', clientMessageId: 'test-message-4' }
    });
    assert.deepEqual(await ctx.callables.getPrivateMessageStatusV2({
        auth: { uid: 'bob' }, data: { chatId, messageId: sent.messageId }
    }), { senderId: 'alice', read: false, readAt: null });
    await assert.rejects(ctx.callables.getPrivateMessageStatusV2({
        auth: { uid: 'mallory' }, data: { chatId, messageId: sent.messageId }
    }), error => error.code === 'permission-denied');
});

test('opening the same private chat is idempotent and does not reset unread state', async () => {
    const ctx = createHarness(friendSeed());
    const first = await createChat(ctx);
    ctx.records.set(`users/alice/chats/${first.chatId}`, {
        ...ctx.records.get(`users/alice/chats/${first.chatId}`), unread: 2
    });
    const second = await createChat(ctx, 'bob', 'alice');
    assert.equal(second.chatId, first.chatId);
    assert.equal(ctx.records.get(`users/alice/chats/${first.chatId}`).unread, 2);
    assert.equal([...ctx.records.keys()].filter(path => path === `chats/${first.chatId}`).length, 1);
});

test('retries with the same client message ID do not duplicate messages or unread counts', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const payload = {
        auth: { uid: 'alice' },
        data: { chatId, text: 'retry safely', clientMessageId: 'stable-retry-id' }
    };
    const first = await ctx.callables.sendPrivateMessageV2(payload);
    const retry = await ctx.callables.sendPrivateMessageV2(payload);
    assert.equal(first.messageId, retry.messageId);
    assert.equal(first.duplicate, false);
    assert.equal(retry.duplicate, true);
    assert.equal(ctx.records.get(`users/bob/chats/${chatId}`).unread, 1);
    assert.equal([...ctx.records.keys()].filter(path => path.startsWith(`chats/${chatId}/messages/`)).length, 1);
    assert.equal([...ctx.records.keys()].filter(path => path.startsWith('users/bob/notifications/')).length, 1);
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        ...payload, data: { ...payload.data, text: 'different content' }
    }), error => error.code === 'already-exists');
});

test('recipient can mark a message read once and unread count is owner-scoped', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const sent = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'hello', clientMessageId: 'test-message-5' }
    });
    assert.deepEqual(await ctx.callables.getPrivateChatUnreadV2({
        auth: { uid: 'bob' }, data: { chatId }
    }), { unread: 1 });
    await ctx.callables.markPrivateMessageReadV2({
        auth: { uid: 'bob' }, data: { chatId, messageId: sent.messageId }
    });
    await ctx.callables.markPrivateMessageReadV2({
        auth: { uid: 'bob' }, data: { chatId, messageId: sent.messageId }
    });
    assert.equal(ctx.records.get(`users/bob/chats/${chatId}`).unread, 0);
    assert.equal(ctx.records.get(`chats/${chatId}/messages/${sent.messageId}`).read, true);
    await assert.rejects(ctx.callables.getPrivateChatUnreadV2({
        auth: { uid: 'mallory' }, data: { chatId }
    }), error => error.code === 'permission-denied');
});

test('batch read receipts update only incoming unread messages once', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    const first = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' },
        data: { chatId, text: 'first', clientMessageId: 'batch-read-1' }
    });
    const second = await ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' },
        data: { chatId, text: 'second', clientMessageId: 'batch-read-2' }
    });
    const result = await ctx.callables.markPrivateMessagesReadV2({
        auth: { uid: 'bob' }, data: { chatId, messageIds: [first.messageId, second.messageId] }
    });
    assert.deepEqual(result, { success: true, updated: 2 });
    assert.equal(ctx.records.get(`users/bob/chats/${chatId}`).unread, 0);
    const repeated = await ctx.callables.markPrivateMessagesReadV2({
        auth: { uid: 'bob' }, data: { chatId, messageIds: [first.messageId, second.messageId] }
    });
    assert.deepEqual(repeated, { success: true, updated: 0 });
    await assert.rejects(ctx.callables.markPrivateMessagesReadV2({
        auth: { uid: 'mallory' }, data: { chatId, messageIds: [first.messageId] }
    }), error => error.code === 'permission-denied');
});

test('message payload is bounded and cannot forge sender identity', async () => {
    const ctx = createHarness(friendSeed());
    const { chatId } = await createChat(ctx);
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'x'.repeat(4001), clientMessageId: 'too-long' }
    }), error => error.code === 'invalid-argument');
    await assert.rejects(ctx.callables.sendPrivateMessageV2({
        auth: { uid: 'alice' }, data: { chatId, text: 'hi', clientMessageId: 'test-forged', senderId: 'bob' }
    }), error => error.code === 'invalid-argument');
    await assert.rejects(ctx.callables.getPrivateChatHistoryV2({
        auth: { uid: 'alice' }, data: { chatId, targetUid: 'bob' }
    }), error => error.code === 'invalid-argument');
});

test('callable factory fails closed when required dependencies are missing', () => {
    assert.throws(() => createChatCallables({}), TypeError);
});
