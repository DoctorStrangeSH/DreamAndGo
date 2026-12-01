import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const available = Boolean(emulatorHost);
const projectId = process.env.GCLOUD_PROJECT || 'demo-dream-and-go';
let environment;

before(async () => {
    if (!available) return;
    const [host, port] = emulatorHost.split(':');
    assert.match(emulatorHost, /^(127\.0\.0\.1|localhost):\d+$/);
    const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
    environment = await initializeTestEnvironment({
        projectId,
        firestore: { host, port: Number(port), rules }
    });
});

after(async () => {
    if (environment) await environment.cleanup();
});

test('unauthenticated clients cannot read or write profiles, reservations or registry', { skip: !available }, async () => {
    const db = environment.unauthenticatedContext().firestore();
    for (const path of [
        'users/user-a',
        'usernameReservations/name-a',
        'system/usernameRegistry'
    ]) {
        const reference = doc(db, path);
        await assertFails(getDoc(reference));
        await assertFails(setDoc(reference, { probe: true }));
    }
});

test('authenticated owner and unrelated accounts are denied under the current deny-all policy', { skip: !available }, async () => {
    const ownerDb = environment.authenticatedContext('user-a').firestore();
    const otherDb = environment.authenticatedContext('user-b').firestore();

    await environment.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), 'users/user-a'), {
            email: 'private@example.test',
            username: 'owner'
        });
    });

    await assertFails(getDoc(doc(ownerDb, 'users/user-a')));
    await assertFails(updateDoc(doc(ownerDb, 'users/user-a'), { username: 'changed' }));
    await assertFails(getDoc(doc(otherDb, 'users/user-a')));
    await assertFails(setDoc(doc(otherDb, 'users/user-a'), { hacked: true }));
    await assertFails(deleteDoc(doc(otherDb, 'users/user-a')));
});

test('public profile projections are readable by visitors but remain server-write-only', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), 'publicProfiles/user-a'), {
            uid: 'user-a',
            username: 'dreamer',
            displayName: 'Dreamer',
            bio: 'A public introduction',
            location: 'Berlin'
        });
    });

    const visitorDb = environment.unauthenticatedContext().firestore();
    const otherDb = environment.authenticatedContext('user-b').firestore();
    const ownerDb = environment.authenticatedContext('user-a').firestore();
    const publicRef = doc(visitorDb, 'publicProfiles/user-a');
    const snapshot = await getDoc(publicRef);

    await assertSucceeds(getDoc(doc(otherDb, 'publicProfiles/user-a')));
    await assertSucceeds(getDoc(doc(ownerDb, 'publicProfiles/user-a')));
    assert.equal(snapshot.get('username'), 'dreamer');
    assert.equal(snapshot.get('displayName'), 'Dreamer');
    assert.equal(snapshot.get('email'), undefined);

    await assertFails(setDoc(doc(visitorDb, 'publicProfiles/user-a'), { username: 'attacker' }));
    await assertFails(updateDoc(doc(otherDb, 'publicProfiles/user-a'), { displayName: 'Hijacked' }));
    await assertFails(deleteDoc(doc(ownerDb, 'publicProfiles/user-a')));
});

test('friend relationships, requests and notifications remain server-callable-only', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        await setDoc(doc(db, 'users/user-a/friends/user-b'), { uid: 'user-b' });
        await setDoc(doc(db, 'users/user-a/friendRequests/user-b'), { uid: 'user-b' });
        await setDoc(doc(db, 'users/user-a/sentRequests/user-b'), { uid: 'user-b' });
        await setDoc(doc(db, 'users/user-a/notifications/notice-1'), { type: 'friend_request' });
    });

    const ownerDb = environment.authenticatedContext('user-a').firestore();
    const otherDb = environment.authenticatedContext('user-b').firestore();
    const paths = [
        'users/user-a/friends/user-b',
        'users/user-a/friendRequests/user-b',
        'users/user-a/sentRequests/user-b',
        'users/user-a/notifications/notice-1'
    ];

    for (const path of paths) {
        await assertFails(getDoc(doc(ownerDb, path)));
        await assertFails(getDoc(doc(otherDb, path)));
        await assertFails(setDoc(doc(ownerDb, path), { forged: true }));
        await assertFails(deleteDoc(doc(otherDb, path)));
    }
});

test('chat documents and messages are readable only by participants; inbox summaries only by their owner', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        await setDoc(doc(db, 'users/user-a/chats/chat-1'), {
            chatId: 'chat-1', partnerId: 'user-b', unread: 2
        });
        await setDoc(doc(db, 'users/user-b/chats/chat-1'), {
            chatId: 'chat-1', partnerId: 'user-a', unread: 0
        });
        await setDoc(doc(db, 'chats/chat-1'), {
            type: 'private', participants: ['user-a', 'user-b']
        });
        await setDoc(doc(db, 'chats/chat-1/messages/message-1'), {
            senderId: 'user-a', text: 'hello'
        });
    });

    const aliceDb = environment.authenticatedContext('user-a').firestore();
    const bobDb = environment.authenticatedContext('user-b').firestore();
    const outsiderDb = environment.authenticatedContext('user-c').firestore();

    await assertSucceeds(getDoc(doc(aliceDb, 'users/user-a/chats/chat-1')));
    await assertSucceeds(getDocs(collection(aliceDb, 'users/user-a/chats')));
    await assertFails(getDoc(doc(bobDb, 'users/user-a/chats/chat-1')));
    await assertFails(getDocs(collection(bobDb, 'users/user-a/chats')));
    await assertFails(getDoc(doc(outsiderDb, 'users/user-a/chats/chat-1')));

    for (const db of [aliceDb, bobDb]) {
        await assertSucceeds(getDoc(doc(db, 'chats/chat-1')));
        await assertSucceeds(getDoc(doc(db, 'chats/chat-1/messages/message-1')));
        await assertSucceeds(getDocs(collection(db, 'chats/chat-1/messages')));
        await assertFails(setDoc(doc(db, 'chats/chat-1/messages/forged'), { senderId: 'user-c' }));
        await assertFails(updateDoc(doc(db, 'chats/chat-1'), { participants: ['user-c'] }));
        await assertFails(deleteDoc(doc(db, 'chats/chat-1/messages/message-1')));
    }

    await assertFails(getDoc(doc(outsiderDb, 'chats/chat-1')));
    await assertFails(getDoc(doc(outsiderDb, 'chats/chat-1/messages/message-1')));
    await assertFails(getDocs(collection(outsiderDb, 'chats/chat-1/messages')));
});

test('block relationships are private to the server and cannot be read or changed by clients', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), 'users/user-a/blockedUsers/user-b'), {
            uid: 'user-b',
            createdAt: 'emulator-fixture'
        });
        await setDoc(doc(context.firestore(), 'users/user-b/blockedUsers/user-a'), {
            uid: 'user-a',
            createdAt: 'emulator-fixture'
        });
    });

    const aliceDb = environment.authenticatedContext('user-a').firestore();
    const bobDb = environment.authenticatedContext('user-b').firestore();
    const outsiderDb = environment.authenticatedContext('user-c').firestore();
    const paths = [
        'users/user-a/blockedUsers/user-b',
        'users/user-b/blockedUsers/user-a'
    ];

    for (const path of paths) {
        for (const db of [aliceDb, bobDb, outsiderDb]) {
            await assertFails(getDoc(doc(db, path)));
        }
        await assertFails(setDoc(doc(aliceDb, path), { uid: 'user-c' }));
        await assertFails(updateDoc(doc(bobDb, path), { uid: 'user-c' }));
        await assertFails(deleteDoc(doc(outsiderDb, path)));
    }
});

test('legacy personal collections remain closed until owner-scoped APIs are migrated', { skip: !available }, async () => {
    const paths = [
        'users/user-a/travels/travel-1',
        'users/user-a/restaurants/restaurant-1',
        'users/user-a/movies/movie-1',
        'users/user-a/books/book-1',
        'users/user-a/dreams/dream-1',
        'users/user-a/dailyTasks/current'
    ];

    await environment.withSecurityRulesDisabled(async context => {
        for (const path of paths) {
            await setDoc(doc(context.firestore(), path), { ownerUid: 'user-a', fixture: true });
        }
    });

    const ownerDb = environment.authenticatedContext('user-a').firestore();
    const otherDb = environment.authenticatedContext('user-b').firestore();
    const anonymousDb = environment.unauthenticatedContext().firestore();

    for (const path of paths) {
        const parentCollectionPath = path.split('/').slice(0, -1).join('/');
        for (const db of [ownerDb, otherDb, anonymousDb]) {
            await assertFails(getDoc(doc(db, path)));
            await assertFails(getDocs(collection(db, parentCollectionPath)));
        }
        await assertFails(updateDoc(doc(ownerDb, path), { fixture: false }));
        await assertFails(deleteDoc(doc(ownerDb, path)));
        await assertFails(setDoc(doc(ownerDb, path.replace(/[^/]+$/, 'client-created')), { ownerUid: 'user-a' }));
    }
});

test('XP, level and achievement state cannot be changed directly by clients', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), 'users/user-a'), {
            stats: { xp: 120, level: 2 },
            achievements: [{ id: 'first-travel', level: 1 }]
        });
    });

    const ownerDb = environment.authenticatedContext('user-a').firestore();
    const otherDb = environment.authenticatedContext('user-b').firestore();
    const anonymousDb = environment.unauthenticatedContext().firestore();
    const userRef = doc(ownerDb, 'users/user-a');

    for (const db of [ownerDb, otherDb, anonymousDb]) {
        await assertFails(getDoc(doc(db, 'users/user-a')));
    }
    await assertFails(updateDoc(userRef, { 'stats.xp': 999999 }));
    await assertFails(updateDoc(userRef, { 'stats.level': 99 }));
    await assertFails(updateDoc(userRef, { achievements: [{ id: 'forged', level: 99 }] }));
    await assertFails(setDoc(doc(ownerDb, 'users/user-a'), { stats: { xp: 999999 } }));
    await assertFails(deleteDoc(userRef));
});

test('trusted Admin SDK test context bypasses client rules for server-managed records', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        const reference = doc(context.firestore(), 'usernameReservations/server-owned');
        await assertSucceeds(setDoc(reference, { uid: 'server-user' }));
        const snapshot = await getDoc(reference);
        assert.equal(snapshot.get('uid'), 'server-user');
        await assertSucceeds(deleteDoc(reference));
    });
});
