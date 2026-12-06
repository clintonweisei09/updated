import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
const dbId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId || 'ai-studio-fde783d9-7416-4328-b3ba-bd943de6a3ac';
export const db = getFirestore(app, dbId);
export const auth = getAuth(app);

export const GOOGLE_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

const PRIVATE_GMAIL_OAUTH_DOC_ID = 'gmail_oauth';
const GOOGLE_ACCESS_TOKEN_TTL_MS = 55 * 60 * 1000;

const baseGoogleProvider = new GoogleAuthProvider();
baseGoogleProvider.setCustomParameters({
  prompt: 'select_account',
});

const gmailGoogleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_WORKSPACE_SCOPES) {
  gmailGoogleProvider.addScope(scope);
}
gmailGoogleProvider.setCustomParameters({
  prompt: 'consent select_account',
});

let cachedGoogleAccessToken: string | null = null;
let cachedGoogleEmail: string | null = null;
let cachedGoogleTokenExpiresAtMs: number | null = null;
let isSigningIn = false;
let inFlightSignIn: Promise<{ user: User } | null> | null = null;
let inFlightGmailOAuth: Promise<{
  accessToken: string;
  email: string | null;
  uid: string | null;
  user: User;
}> | null = null;

function sanitizeFirestoreId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function getPrivateGmailOAuthPath(uid: string): string {
  return `users/${sanitizeFirestoreId(uid)}/private/${PRIVATE_GMAIL_OAUTH_DOC_ID}`;
}

function getPrivateGmailOAuthRef(uid: string) {
  return doc(db, 'users', sanitizeFirestoreId(uid), 'private', PRIVATE_GMAIL_OAUTH_DOC_ID);
}

function clearInMemoryGoogleSession(): void {
  cachedGoogleAccessToken = null;
  cachedGoogleEmail = null;
  cachedGoogleTokenExpiresAtMs = null;
}

async function deletePersistedGoogleAccessToken(uid: string | undefined): Promise<void> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid) {
    return;
  }
  try {
    await deleteDoc(getPrivateGmailOAuthRef(uid));
  } catch {
    // Non-fatal cleanup when doc does not exist or auth session already ended
  }
}

async function persistGoogleAccessToken(
  uid: string,
  accessToken: string,
  email: string | null
): Promise<string> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = getPrivateGmailOAuthPath(safeUid);
  const tokenRef = getPrivateGmailOAuthRef(safeUid);
  const expiresAtMs = Date.now() + GOOGLE_ACCESS_TOKEN_TTL_MS;
  const cleanToken = accessToken.slice(0, 4096);
  const cleanEmail = (email || '').trim().slice(0, 160);

  try {
    const snap = await getDoc(tokenRef);
    if (!snap.exists()) {
      await setDoc(tokenRef, {
        uid: safeUid,
        gmailAccessToken: cleanToken,
        gmailEmail: cleanEmail,
        expiresAtMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(tokenRef, {
        gmailAccessToken: cleanToken,
        gmailEmail: cleanEmail,
        expiresAtMs,
        updatedAt: serverTimestamp(),
      });
    }
    cachedGoogleAccessToken = cleanToken;
    cachedGoogleEmail = cleanEmail || null;
    cachedGoogleTokenExpiresAtMs = expiresAtMs;
    return cleanToken;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadPersistedGoogleAccessToken(uid: string): Promise<string | null> {
  if (!uid || !auth.currentUser || auth.currentUser.uid !== uid || !auth.currentUser.emailVerified) {
    return null;
  }
  const tokenRef = getPrivateGmailOAuthRef(uid);
  try {
    const snap = await getDoc(tokenRef);
    if (!snap.exists()) {
      return null;
    }
    const data = snap.data() as {
      gmailAccessToken?: unknown;
      gmailEmail?: unknown;
      expiresAtMs?: unknown;
    };
    const token = typeof data.gmailAccessToken === 'string' ? data.gmailAccessToken : '';
    const email = typeof data.gmailEmail === 'string' && data.gmailEmail ? data.gmailEmail : null;
    const expiresAtMs = typeof data.expiresAtMs === 'number' ? data.expiresAtMs : 0;

    if (!token || expiresAtMs <= Date.now()) {
      clearInMemoryGoogleSession();
      await deleteDoc(tokenRef).catch(() => {});
      return null;
    }

    cachedGoogleAccessToken = token;
    cachedGoogleEmail = email;
    cachedGoogleTokenExpiresAtMs = expiresAtMs;
    return token;
  } catch (err) {
    console.warn('Unable to hydrate persisted Gmail OAuth token:', err);
    return null;
  }
}

export function getCachedGoogleAccessToken(): string | null {
  if (
    cachedGoogleAccessToken &&
    cachedGoogleTokenExpiresAtMs !== null &&
    Date.now() >= cachedGoogleTokenExpiresAtMs
  ) {
    clearInMemoryGoogleSession();
    return null;
  }
  return cachedGoogleAccessToken;
}

export function getCachedGoogleEmail(): string | null {
  return getCachedGoogleAccessToken() ? cachedGoogleEmail : null;
}

export function clearCachedGoogleAccessToken(): void {
  clearInMemoryGoogleSession();
  void deletePersistedGoogleAccessToken(auth.currentUser?.uid);
}

export function formatFirebaseAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Google sign-in failed.');
  if (raw.includes('auth/cancelled-popup-request')) {
    return 'A Google authorization popup was already open or interrupted. Please complete the open popup or click Authorize once to retry.';
  }
  if (raw.includes('auth/popup-closed-by-user') || raw.includes('access_denied')) {
    return 'Google sign-in popup was closed before completion. If Google displayed "Error 403: access_denied" while OAuth is in Testing mode, sign in with an approved test account or add your Google email under Google Cloud Console > OAuth consent screen > Test users.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Your browser blocked the Google sign-in popup. Allow popups for this site and click Sign in with Google again.';
  }
  if (raw.includes('auth/unauthorized-domain')) {
    const hostname = typeof window === 'undefined' ? 'this domain' : window.location.hostname;
    return `The domain "${hostname}" is not authorized for Firebase Authentication. Add "${hostname}" under Firebase Console > Authentication > Settings > Authorized domains.`;
  }
  return raw;
}

export async function signInWithGoogle(): Promise<{ user: User } | null> {
  if (inFlightSignIn) {
    return inFlightSignIn;
  }
  const previousUid = auth.currentUser?.uid || null;
  inFlightSignIn = (async () => {
    try {
      isSigningIn = true;
      let result;
      try {
        result = await signInWithPopup(auth, baseGoogleProvider);
      } catch (err) {
        if (err instanceof Error && err.message.includes('auth/popup-blocked')) {
          await signInWithRedirect(auth, baseGoogleProvider);
          return null;
        }
        throw err;
      }
      if (previousUid && previousUid !== result.user.uid) {
        clearInMemoryGoogleSession();
      }
      if (!getCachedGoogleAccessToken()) {
        await loadPersistedGoogleAccessToken(result.user.uid);
      }
      return { user: result.user };
    } finally {
      isSigningIn = false;
      inFlightSignIn = null;
    }
  })();
  return inFlightSignIn;
}

export async function reconnectGmailOAuth(): Promise<{
  accessToken: string;
  email: string | null;
  uid: string | null;
  user: User;
}> {
  if (inFlightGmailOAuth) {
    return inFlightGmailOAuth;
  }
  inFlightGmailOAuth = (async () => {
    try {
      isSigningIn = true;
      const result = await signInWithPopup(auth, gmailGoogleProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error(
          'Google did not return a Gmail OAuth access token. Please grant Gmail access in the Google popup and try again.'
        );
      }
      const persistedToken = await persistGoogleAccessToken(
        result.user.uid,
        credential.accessToken,
        result.user.email || null
      );
      return {
        accessToken: persistedToken,
        email: result.user.email || null,
        uid: result.user.uid || null,
        user: result.user,
      };
    } finally {
      isSigningIn = false;
      inFlightGmailOAuth = null;
    }
  })();
  return inFlightGmailOAuth;
}

export async function signOutUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  clearInMemoryGoogleSession();
  await deletePersistedGoogleAccessToken(uid);
  await signOut(auth);
}

export function subscribeAuthState(
  onUser: (user: User | null, accessToken: string | null) => void
) {
  let latestEventId = 0;
  return onAuthStateChanged(auth, async (user) => {
    const eventId = ++latestEventId;
    if (!user && isSigningIn) {
      return;
    }
    if (!user) {
      clearInMemoryGoogleSession();
      onUser(null, null);
      return;
    }
    if (inFlightGmailOAuth) {
      try {
        await inFlightGmailOAuth;
      } catch {
        // Proceed with current user state if Gmail OAuth failed or was cancelled
      }
    }
    if (!getCachedGoogleAccessToken()) {
      await loadPersistedGoogleAccessToken(user.uid);
    }
    if (eventId !== latestEventId) {
      return;
    }
    onUser(user, getCachedGoogleAccessToken());
  });
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function isSerializedFirestoreError(message: string): boolean {
  try {
    const parsed = JSON.parse(message) as Partial<FirestoreErrorInfo>;
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof parsed.error === 'string' &&
      'operationType' in parsed &&
      'path' in parsed &&
      'authInfo' in parsed
    );
  } catch {
    return false;
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  if (error instanceof Error && isSerializedFirestoreError(error.message)) {
    throw error;
  }
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied on nonexistent test/connection doc still proves server connectivity
    return true;
  }
}
