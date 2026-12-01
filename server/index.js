import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { registerProfileWithReservedUsername } from './username-reservation.js';
import { getRegistrationState } from './registration-state.js';
import { createRegistrationCallables } from './registration-callables.js';
import { createProfileCallables } from './profile-callables.js';
import { buildPublicProfile } from './public-profile.js';
import { createProfileAccountCallables } from './profile-account-callables.js';
import { createFriendCallables } from './friends-callables.js';
import { createFriendReadCallables } from './friends-read-callables.js';
import { createNotificationCallables } from './notifications-callables.js';
import { createChatCallables } from './chat-callables.js';
import { createTravelCallables } from './travel-callables.js';
import { createRestaurantCallables } from './restaurant-callables.js';
import { createMovieCallables } from './movie-callables.js';
import { createBookCallables } from './book-callables.js';
import { createDreamCallables } from './dream-callables.js';
import { createGamificationCallables } from './gamification-callables.js';

if (getApps().length === 0) initializeApp();

// Candidate callable surface for registration, owner-scoped profile, friends,
// notifications and private Chat V2. Do not deploy until Emulator and staging acceptance
// are complete; production rollout flags remain closed.
const registration = createRegistrationCallables({
    onCall,
    HttpsError,
    getAuth,
    getFirestore,
    FieldValue,
    registerProfileWithReservedUsername,
    getRegistrationState
});

export const registerProfileV2 = registration.registerProfileV2;
export const getRegistrationStateV2 = registration.getRegistrationStateV2;


const profile = createProfileCallables({
    onCall,
    HttpsError,
    getFirestore,
    FieldValue,
    buildPublicProfile
});

export const updateProfileVisibilityV1 = profile.updateProfileVisibilityV1;


const profileAccount = createProfileAccountCallables({
    onCall,
    HttpsError,
    getFirestore,
    FieldValue,
    buildPublicProfile
});

export const getMyProfileV1 = profileAccount.getMyProfileV1;
export const updateMyProfileV1 = profileAccount.updateMyProfileV1;


const friends = createFriendCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const sendFriendRequestV1 = friends.sendFriendRequestV1;
export const acceptFriendRequestV1 = friends.acceptFriendRequestV1;
export const rejectFriendRequestV1 = friends.rejectFriendRequestV1;
export const cancelFriendRequestV1 = friends.cancelFriendRequestV1;
export const removeFriendV1 = friends.removeFriendV1;

const friendReads = createFriendReadCallables({ onCall, HttpsError, getFirestore });

export const getMyFriendsV1 = friendReads.getMyFriendsV1;
export const getMyFriendRequestsV1 = friendReads.getMyFriendRequestsV1;
export const getMySentFriendRequestsV1 = friendReads.getMySentFriendRequestsV1;

const notifications = createNotificationCallables({ onCall, HttpsError, getFirestore });

export const getMyNotificationsV1 = notifications.getMyNotificationsV1;
export const markNotificationReadV1 = notifications.markNotificationReadV1;
export const markAllNotificationsReadV1 = notifications.markAllNotificationsReadV1;

const chat = createChatCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const createPrivateChatV2 = chat.createPrivateChatV2;
export const sendPrivateMessageV2 = chat.sendPrivateMessageV2;
export const getMyChatContactsV2 = chat.getMyChatContactsV2;
export const blockUserV1 = chat.blockUserV1;
export const unblockUserV1 = chat.unblockUserV1;
export const getChatBlockStatusV2 = chat.getChatBlockStatusV2;
export const getMyPrivateChatsV2 = chat.getMyPrivateChatsV2;
export const getPrivateChatHistoryV2 = chat.getPrivateChatHistoryV2;
export const getPrivateMessageStatusV2 = chat.getPrivateMessageStatusV2;
export const markPrivateMessageReadV2 = chat.markPrivateMessageReadV2;
export const markPrivateMessagesReadV2 = chat.markPrivateMessagesReadV2;
export const getPrivateChatUnreadV2 = chat.getPrivateChatUnreadV2;


const travels = createTravelCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const listMyTravelsV1 = travels.listMyTravelsV1;
export const getMyTravelV1 = travels.getMyTravelV1;
export const createMyTravelV1 = travels.createMyTravelV1;
export const updateMyTravelV1 = travels.updateMyTravelV1;
export const deleteMyTravelV1 = travels.deleteMyTravelV1;


const restaurants = createRestaurantCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const listMyRestaurantsV1 = restaurants.listMyRestaurantsV1;
export const getMyRestaurantV1 = restaurants.getMyRestaurantV1;
export const createMyRestaurantV1 = restaurants.createMyRestaurantV1;
export const updateMyRestaurantV1 = restaurants.updateMyRestaurantV1;
export const deleteMyRestaurantV1 = restaurants.deleteMyRestaurantV1;


const movies = createMovieCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const listMyMoviesV1 = movies.listMyMoviesV1;
export const getMyMovieV1 = movies.getMyMovieV1;
export const createMyMovieV1 = movies.createMyMovieV1;
export const updateMyMovieV1 = movies.updateMyMovieV1;
export const deleteMyMovieV1 = movies.deleteMyMovieV1;


const books = createBookCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const listMyBooksV1 = books.listMyBooksV1;
export const getMyBookV1 = books.getMyBookV1;
export const createMyBookV1 = books.createMyBookV1;
export const updateMyBookV1 = books.updateMyBookV1;
export const deleteMyBookV1 = books.deleteMyBookV1;


const dreams = createDreamCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const listMyDreamsV1 = dreams.listMyDreamsV1;
export const getMyDreamV1 = dreams.getMyDreamV1;
export const createMyDreamV1 = dreams.createMyDreamV1;
export const updateMyDreamV1 = dreams.updateMyDreamV1;
export const deleteMyDreamV1 = dreams.deleteMyDreamV1;


const gamification = createGamificationCallables({ onCall, HttpsError, getFirestore, FieldValue });

export const getMyDailyTasksV1 = gamification.getMyDailyTasksV1;
export const claimMyDailyTaskV1 = gamification.claimMyDailyTaskV1;
export const claimMyDailyBonusV1 = gamification.claimMyDailyBonusV1;
