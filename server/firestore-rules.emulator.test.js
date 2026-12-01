import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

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

test('trusted Admin SDK test context bypasses client rules for server-managed records', { skip: !available }, async () => {
    await environment.withSecurityRulesDisabled(async context => {
        const reference = doc(context.firestore(), 'usernameReservations/server-owned');
        await assertSucceeds(setDoc(reference, { uid: 'server-user' }));
        const snapshot = await getDoc(reference);
        assert.equal(snapshot.get('uid'), 'server-user');
        await assertSucceeds(deleteDoc(reference));
    });
});
