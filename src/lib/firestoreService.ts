import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import { getVariedStarterTokenBalance } from './csvUtils.ts';
import type {
  Advertisement,
  AdvertisementLocation,
  AdvertisementTemplate,
  AdvertiserAccount,
  ApprovalRequest,
  AuditLog,
  AutomationLog,
  AutomationTask,
  EmailConnection,
  IntegrationCredential,
  NotificationItem,
  UserProfile,
  VerificationRecord,
} from '../types/megamanager.ts';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

function getTimestampSeconds(val: unknown): number {
  if (val && typeof val === 'object' && 'seconds' in val && typeof (val as { seconds: unknown }).seconds === 'number') {
    return (val as { seconds: number }).seconds;
  }
  return 0;
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const path = `users/${safeUid}`;
  const isBootstrapAdmin = email.toLowerCase() === 'clintonweisei09@gmail.com';
  const cleanName = (displayName || email.split('@')[0] || 'Operator').slice(0, 120);
  const userRef = doc(db, 'users', safeUid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: safeUid,
        email: email.slice(0, 160),
        displayName: cleanName,
        role: isBootstrapAdmin ? 'super_admin' : 'reviewer',
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data() as Partial<UserProfile>;
      const updates: Record<string, unknown> = {
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      };
      if (isBootstrapAdmin && (existingData.role !== 'super_admin' || existingData.status !== 'ACTIVE')) {
        updates.role = 'super_admin';
        updates.status = 'ACTIVE';
      }
      await updateDoc(userRef, updates);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeCollection<T>(
  collectionName: string,
  ownerId: string,
  hasUnrestrictedReadAccess: boolean,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, collectionName);
  const filterField = collectionName === 'users' ? 'uid' : 'ownerId';
  const q = hasUnrestrictedReadAccess
    ? query(colRef, orderBy('createdAt', 'desc'))
    : query(colRef, where(filterField, '==', ownerId));

  return onSnapshot(
    q,
    (snapshot) => {
      const rows = snapshot.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Record<string, unknown>),
        }) as Record<string, unknown>)
        .sort((a, b) => getTimestampSeconds(b.createdAt) - getTimestampSeconds(a.createdAt)) as T[];
      onData(rows);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, collectionName);
      } catch (e) {
        if (onError && e instanceof Error) onError(e);
      }
    }
  );
}

export async function recordAuditLog(
  ownerId: string,
  actorUid: string,
  actorEmail: string,
  action: string,
  resourceType: string,
  resourceId: string,
  summary: string
): Promise<void> {
  const activeActorUid = auth.currentUser?.uid || actorUid || ownerId;
  const resolvedOwnerId = sanitizeId(ownerId || activeActorUid);
  const rawEmail = (auth.currentUser?.email || actorEmail || 'operator@example.com').trim();
  const safeEmail = (rawEmail.length >= 3 ? rawEmail : 'operator@example.com').slice(0, 160);
  const safeAction = (action.trim().length >= 2 ? action.trim() : 'ACTION').slice(0, 80);
  const safeResourceType = (resourceType.trim().length >= 2 ? resourceType.trim() : 'system').slice(0, 60);
  const safeResourceId = (resourceId.trim().length >= 1 ? resourceId.trim() : 'system').slice(0, 128);
  const safeSummary = (summary.trim().length >= 2 ? summary.trim() : 'Operator action recorded.').slice(0, 400);

  try {
    await addDoc(collection(db, 'audit_logs'), {
      ownerId: resolvedOwnerId,
      actorUid: activeActorUid,
      actorEmail: safeEmail,
      action: safeAction,
      resourceType: safeResourceType,
      resourceId: safeResourceId,
      summary: safeSummary,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'audit_logs');
  }
}

export async function addNotification(
  ownerId: string,
  title: string,
  message: string,
  severity: NotificationItem['severity'] = 'info'
): Promise<void> {
  try {
    await addDoc(collection(db, 'notifications'), {
      ownerId,
      title: title.slice(0, 120),
      message: message.slice(0, 400),
      severity,
      read: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'notifications');
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function createAdvertiserAccount(
  ownerId: string,
  actorEmail: string,
  payload: Omit<AdvertiserAccount, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const cleanCode = payload.accountCode.trim().slice(0, 40);
  const cleanName = payload.advertiserName.trim().slice(0, 120);
  const cleanBiz = payload.businessIdentifier.trim().slice(0, 120);
  const cleanEmail = payload.email.trim().slice(0, 160);
  const cleanState = payload.primaryState.trim().slice(0, 2).toUpperCase();
  const cleanCity = payload.primaryCity.trim().slice(0, 80);
  const cleanZip = payload.targetZip.trim().slice(0, 10);

  if (!/^[a-zA-Z0-9_-]{3,40}$/.test(cleanCode)) {
    throw new Error('Unique Account ID must be 3-40 alphanumeric, hyphen, or underscore characters.');
  }
  if (cleanName.length < 2) {
    throw new Error('Advertiser Name must be at least 2 characters.');
  }
  if (cleanBiz.length < 2) {
    throw new Error('Business Identifier must be at least 2 characters.');
  }
  if (cleanEmail.length < 5 || !cleanEmail.includes('@')) {
    throw new Error('A valid Associated Email (at least 5 characters) is required.');
  }
  if (cleanState.length !== 2) {
    throw new Error('US State must be a 2-letter state code.');
  }
  if (cleanCity.length < 2) {
    throw new Error('City must be at least 2 characters.');
  }
  if (cleanZip.length < 5) {
    throw new Error('ZIP Code must be at least 5 characters.');
  }

  try {
    const tokenBalance =
      typeof payload.tokenBalance === 'number' && Number.isFinite(payload.tokenBalance)
        ? Math.max(0, Math.min(1000000, Math.round(payload.tokenBalance)))
        : getVariedStarterTokenBalance(cleanCode);
    const accountDoc: Record<string, unknown> = {
      ownerId,
      accountCode: cleanCode,
      advertiserName: cleanName,
      businessIdentifier: cleanBiz,
      email: cleanEmail,
      status: payload.status,
      verificationStatus: payload.verificationStatus,
      availabilityStatus: payload.availabilityStatus,
      primaryState: cleanState,
      primaryCity: cleanCity,
      targetZip: cleanZip,
      environment: payload.environment,
      tokenBalance,
      notes: (payload.notes || '').slice(0, 1000),
      lastSyncedAt: new Date().toISOString(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (payload.profileTokenPrefix) {
      accountDoc.profileTokenPrefix = payload.profileTokenPrefix.slice(0, 40);
    }

    const activeUid = auth.currentUser?.uid || ownerId;
    const activeEmail = auth.currentUser?.email || actorEmail;
    const docRef = await addDoc(collection(db, 'advertiser_accounts'), {
      ...accountDoc,
      ownerId: activeUid,
    });
    await recordAuditLog(
      activeUid,
      activeUid,
      activeEmail,
      'CREATE_ACCOUNT',
      'advertiser_accounts',
      docRef.id,
      `Added authorized account ${cleanCode} (${cleanName}) with ${tokenBalance} tokens.`
    );
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'advertiser_accounts');
  }
}

export async function updateAdvertiserAccount(
  id: string,
  ownerId: string,
  actorEmail: string,
  updates: Partial<AdvertiserAccount>
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.accountCode !== undefined) allowed.accountCode = updates.accountCode.trim().slice(0, 40);
    if (updates.advertiserName !== undefined) allowed.advertiserName = updates.advertiserName.slice(0, 120);
    if (updates.businessIdentifier !== undefined) allowed.businessIdentifier = updates.businessIdentifier.slice(0, 120);
    if (updates.email !== undefined) allowed.email = updates.email.slice(0, 160);
    if (updates.status !== undefined) allowed.status = updates.status;
    if (updates.verificationStatus !== undefined) allowed.verificationStatus = updates.verificationStatus;
    if (updates.availabilityStatus !== undefined) allowed.availabilityStatus = updates.availabilityStatus;
    if (updates.primaryState !== undefined) allowed.primaryState = updates.primaryState.slice(0, 2).toUpperCase();
    if (updates.primaryCity !== undefined) allowed.primaryCity = updates.primaryCity.slice(0, 80);
    if (updates.targetZip !== undefined) allowed.targetZip = updates.targetZip.slice(0, 10);
    if (updates.environment !== undefined) allowed.environment = updates.environment;
    if (updates.tokenBalance !== undefined) {
      allowed.tokenBalance = Math.max(0, Math.min(1000000, Math.round(updates.tokenBalance)));
    }
    if (updates.profileTokenPrefix !== undefined) {
      allowed.profileTokenPrefix = updates.profileTokenPrefix.slice(0, 40);
    }
    if (updates.notes !== undefined) allowed.notes = updates.notes.slice(0, 1000);
    if (updates.lastSyncedAt !== undefined) allowed.lastSyncedAt = updates.lastSyncedAt;

    await updateDoc(doc(db, 'advertiser_accounts', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `advertiser_accounts/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'UPDATE_ACCOUNT',
    'advertiser_accounts',
    id,
    `Updated account ${updates.accountCode || id} metadata/status.`
  );
}

export async function deleteAdvertiserAccount(
  id: string,
  ownerId: string,
  actorEmail: string,
  accountCode: string
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'advertiser_accounts', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `advertiser_accounts/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'DELETE_ACCOUNT',
    'advertiser_accounts',
    id,
    `Removed account record ${accountCode}.`
  );
}

export async function createEmailConnection(
  ownerId: string,
  actorEmail: string,
  payload: Omit<EmailConnection, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  const cleanConnectionEmail = (payload.email || activeEmail || '').trim().slice(0, 160);
  if (cleanConnectionEmail.length < 5 || !cleanConnectionEmail.includes('@')) {
    throw new Error('A valid Gmail address is required to create an email connection.');
  }

  let docId = '';
  try {
    const docRef = await addDoc(collection(db, 'email_connections'), {
      ownerId: activeUid,
      email: cleanConnectionEmail,
      provider: 'google_gmail_oauth',
      connectionHealth: payload.connectionHealth,
      verificationStatus: payload.verificationStatus,
      confirmationMessageCount: payload.confirmationMessageCount,
      lastCheckedAt: payload.lastCheckedAt || new Date().toISOString(),
      environment: payload.environment,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'email_connections');
  }

  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'CONNECT_GMAIL',
    'email_connections',
    docId,
    `Connected authorized Gmail inbox ${cleanConnectionEmail}.`
  );
  return docId;
}

export async function updateEmailConnection(
  id: string,
  updates: Partial<EmailConnection>
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.connectionHealth !== undefined) allowed.connectionHealth = updates.connectionHealth;
    if (updates.verificationStatus !== undefined) allowed.verificationStatus = updates.verificationStatus;
    if (updates.confirmationMessageCount !== undefined) allowed.confirmationMessageCount = updates.confirmationMessageCount;
    if (updates.lastCheckedAt !== undefined) allowed.lastCheckedAt = updates.lastCheckedAt;
    await updateDoc(doc(db, 'email_connections', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `email_connections/${id}`);
  }
}

export async function createAdvertisement(
  ownerId: string,
  actorEmail: string,
  payload: Omit<Advertisement, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  let docId = '';
  try {
    const docRef = await addDoc(collection(db, 'advertisements'), {
      ownerId: activeUid,
      title: payload.title.slice(0, 140),
      category: payload.category,
      description: payload.description.slice(0, 2000),
      accountId: payload.accountId,
      accountCode: payload.accountCode.slice(0, 40),
      targetState: payload.targetState.slice(0, 2).toUpperCase(),
      targetCity: payload.targetCity.slice(0, 80),
      targetZip: payload.targetZip.slice(0, 10),
      imageUrls: (payload.imageUrls || []).slice(0, 5),
      status: payload.status,
      publishMode: payload.publishMode,
      confirmationRef: (payload.confirmationRef || '').slice(0, 120),
      environment: payload.environment,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'advertisements');
  }
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'CREATE_AD',
    'advertisements',
    docId,
    `Created advertisement draft "${payload.title}" for ${payload.accountCode}.`
  );
  return docId;
}

export async function updateAdvertisement(
  id: string,
  ownerId: string,
  actorEmail: string,
  updates: Partial<Advertisement>
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.title !== undefined) allowed.title = updates.title.slice(0, 140);
    if (updates.category !== undefined) allowed.category = updates.category;
    if (updates.description !== undefined) allowed.description = updates.description.slice(0, 2000);
    if (updates.targetState !== undefined) allowed.targetState = updates.targetState.slice(0, 2).toUpperCase();
    if (updates.targetCity !== undefined) allowed.targetCity = updates.targetCity.slice(0, 80);
    if (updates.targetZip !== undefined) allowed.targetZip = updates.targetZip.slice(0, 10);
    if (updates.imageUrls !== undefined) allowed.imageUrls = updates.imageUrls.slice(0, 5);
    if (updates.status !== undefined) allowed.status = updates.status;
    if (updates.publishMode !== undefined) allowed.publishMode = updates.publishMode;
    if (updates.confirmationRef !== undefined) allowed.confirmationRef = updates.confirmationRef.slice(0, 120);

    await updateDoc(doc(db, 'advertisements', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `advertisements/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'UPDATE_AD',
    'advertisements',
    id,
    `Updated advertisement ${id} (status: ${updates.status || 'edited'}).`
  );
}

export async function deleteAdvertisement(id: string, ownerId: string, actorEmail: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'advertisements', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `advertisements/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(activeUid, activeUid, activeEmail, 'DELETE_AD', 'advertisements', id, `Deleted advertisement ${id}.`);
}

export async function createTemplate(
  ownerId: string,
  payload: Omit<AdvertisementTemplate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const docRef = await addDoc(collection(db, 'advertisement_templates'), {
      ownerId,
      name: payload.name.slice(0, 100),
      category: payload.category,
      titleTemplate: payload.titleTemplate.slice(0, 140),
      descriptionTemplate: payload.descriptionTemplate.slice(0, 2000),
      defaultState: payload.defaultState.slice(0, 2).toUpperCase(),
      defaultCity: payload.defaultCity.slice(0, 80),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'advertisement_templates');
  }
}

export async function createAdLocation(
  ownerId: string,
  actorEmail: string,
  payload: Omit<AdvertisementLocation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  let docId = '';
  try {
    const docRef = await addDoc(collection(db, 'advertisement_locations'), {
      ownerId: activeUid,
      ...payload,
      stateCode: payload.stateCode.slice(0, 2).toUpperCase(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'advertisement_locations');
  }
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'ASSIGN_LOCATION',
    'advertisement_locations',
    docId,
    `Assigned campaign "${payload.campaignName}" to ${payload.city}, ${payload.stateCode} (${payload.zipCode}).`
  );
  return docId;
}

export async function deleteAdLocation(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'advertisement_locations', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `advertisement_locations/${id}`);
  }
}

export async function submitApprovalRequest(
  ownerId: string,
  actorEmail: string,
  payload: Omit<ApprovalRequest, 'id' | 'ownerId' | 'status' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  let docId = '';
  try {
    const docRef = await addDoc(collection(db, 'approval_requests'), {
      ownerId: activeUid,
      ...payload,
      status: 'PENDING',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'approval_requests');
  }
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'SUBMIT_APPROVAL',
    'approval_requests',
    docId,
    `Submitted ${payload.requestType} request for "${payload.targetTitle}".`
  );
  return docId;
}

export async function resolveApprovalRequest(
  id: string,
  ownerId: string,
  reviewerEmail: string,
  decision: 'APPROVED' | 'REJECTED',
  reviewNotes: string,
  confirmationEvidence?: string
): Promise<void> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || reviewerEmail;
  try {
    await updateDoc(doc(db, 'approval_requests', id), {
      status: decision,
      reviewerEmail: activeEmail.slice(0, 160),
      reviewNotes: reviewNotes.slice(0, 500),
      confirmationEvidence: (confirmationEvidence || '').slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `approval_requests/${id}`);
  }
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    `APPROVAL_${decision}`,
    'approval_requests',
    id,
    `${decision} request ${id}: ${reviewNotes}`
  );
}

export async function createAutomationTask(
  ownerId: string,
  payload: Omit<AutomationTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  try {
    const docRef = await addDoc(collection(db, 'automation_tasks'), {
      ownerId,
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'automation_tasks');
  }
}

export async function updateAutomationTask(
  id: string,
  updates: Partial<AutomationTask>
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) allowed.status = updates.status;
    if (updates.retryCount !== undefined) {
      allowed.retryCount = Math.max(0, Math.min(10, Math.round(updates.retryCount)));
    }
    if (updates.lastError !== undefined) allowed.lastError = updates.lastError.slice(0, 500);
    if (updates.scheduleCron !== undefined) allowed.scheduleCron = updates.scheduleCron.slice(0, 64);
    await updateDoc(doc(db, 'automation_tasks', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `automation_tasks/${id}`);
  }
}

export async function appendAutomationLog(
  ownerId: string,
  payload: Omit<AutomationLog, 'id' | 'ownerId' | 'createdAt'>
): Promise<void> {
  try {
    await addDoc(collection(db, 'automation_logs'), {
      ownerId,
      ...payload,
      message: payload.message.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'automation_logs');
  }
}

export async function saveIntegrationCredential(
  ownerId: string,
  actorEmail: string,
  payload: Omit<IntegrationCredential, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  let docId = '';
  try {
    const docRef = await addDoc(collection(db, 'integration_credentials'), {
      ownerId: activeUid,
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'integration_credentials');
  }
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'CREATE_TOKEN',
    'integration_credentials',
    docId,
    `Created ${payload.tokenKind} "${payload.label}" (${payload.tokenPrefix}...).`
  );
  return docId;
}

export async function updateIntegrationCredential(
  id: string,
  ownerId: string,
  actorEmail: string,
  updates: Partial<IntegrationCredential>,
  actionLabel = 'UPDATE_TOKEN'
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.status !== undefined) allowed.status = updates.status;
    if (updates.health !== undefined) allowed.health = updates.health;
    if (updates.tokenPrefix !== undefined) allowed.tokenPrefix = updates.tokenPrefix;
    if (updates.tokenHash !== undefined) allowed.tokenHash = updates.tokenHash;
    if (updates.expiresAt !== undefined) allowed.expiresAt = updates.expiresAt;
    await updateDoc(doc(db, 'integration_credentials', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `integration_credentials/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    actionLabel,
    'integration_credentials',
    id,
    `${actionLabel} on credential ${id} (status: ${updates.status || 'updated'}).`
  );
}

export async function updateUserRole(
  targetUid: string,
  ownerId: string,
  actorEmail: string,
  role: UserProfile['role'],
  status: UserProfile['status']
): Promise<void> {
  const safeTargetUid = sanitizeId(targetUid);
  try {
    await updateDoc(doc(db, 'users', safeTargetUid), {
      role,
      status,
      updatedAt: serverTimestamp(),
    });
    const adminRef = doc(db, 'admins', safeTargetUid);
    if ((role === 'admin' || role === 'super_admin') && status === 'ACTIVE') {
      await setDoc(adminRef, {
        uid: safeTargetUid,
        role,
        updatedAt: serverTimestamp(),
      });
    } else {
      await deleteDoc(adminRef).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${safeTargetUid}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    'UPDATE_USER_ROLE',
    'users',
    safeTargetUid,
    `Updated user ${safeTargetUid} role to ${role} (${status}).`
  );
}

export async function createVerificationRecord(
  ownerId: string,
  actorEmail: string,
  payload: Omit<VerificationRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  const isDemoSim = Boolean(payload.isDemoSimulated) && payload.environment === 'demo_sandbox';
  let docId = '';
  try {
    const docBody: Record<string, unknown> = {
      ownerId: activeUid,
      accountId: payload.accountId,
      accountCode: payload.accountCode.slice(0, 40),
      verificationType: payload.verificationType,
      providerName: payload.providerName.slice(0, 80),
      ageConfirmed18Plus: Boolean(payload.ageConfirmed18Plus),
      isDemoSimulated: isDemoSim,
      status: payload.status,
      environment: payload.environment,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (payload.providerRefId) docBody.providerRefId = payload.providerRefId.slice(0, 128);
    if (payload.phoneMasked) docBody.phoneMasked = payload.phoneMasked.slice(0, 32);
    if (payload.kycDecisionNotes) docBody.kycDecisionNotes = payload.kycDecisionNotes.slice(0, 500);
    if (payload.reviewerEmail) docBody.reviewerEmail = payload.reviewerEmail.slice(0, 160);
    if (payload.expiresAt) docBody.expiresAt = payload.expiresAt.slice(0, 64);
    if (payload.verifiedAt) docBody.verifiedAt = payload.verifiedAt.slice(0, 64);
    if (payload.lastCheckedAt) docBody.lastCheckedAt = payload.lastCheckedAt.slice(0, 64);

    const docRef = await addDoc(collection(db, 'verification_records'), docBody);
    docId = docRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'verification_records');
  }

  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    isDemoSim ? 'DEMO_SIMULATE_VERIFICATION' : 'CREATE_VERIFICATION',
    'verification_records',
    docId,
    `${isDemoSim ? 'DEMO ONLY: Simulated' : 'Initiated'} ${payload.verificationType} verification (${payload.status}) for ${payload.accountCode}.`
  );

  if (payload.status === 'PENDING') {
    await addNotification(
      activeUid,
      `Verification Attention: ${payload.accountCode}`,
      `${payload.verificationType} check via ${payload.providerName} is PENDING.`,
      'info'
    );
  }

  return docId;
}

export async function updateVerificationRecord(
  id: string,
  ownerId: string,
  actorEmail: string,
  updates: Partial<VerificationRecord>,
  actionLabel = 'UPDATE_VERIFICATION'
): Promise<void> {
  try {
    const allowed: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.providerName !== undefined) allowed.providerName = updates.providerName.slice(0, 80);
    if (updates.providerRefId !== undefined) allowed.providerRefId = updates.providerRefId.slice(0, 128);
    if (updates.phoneMasked !== undefined) allowed.phoneMasked = updates.phoneMasked.slice(0, 32);
    if (updates.ageConfirmed18Plus !== undefined) allowed.ageConfirmed18Plus = Boolean(updates.ageConfirmed18Plus);
    if (updates.isDemoSimulated !== undefined) allowed.isDemoSimulated = Boolean(updates.isDemoSimulated);
    if (updates.kycDecisionNotes !== undefined) allowed.kycDecisionNotes = updates.kycDecisionNotes.slice(0, 500);
    if (updates.reviewerEmail !== undefined) allowed.reviewerEmail = updates.reviewerEmail.slice(0, 160);
    if (updates.status !== undefined) allowed.status = updates.status;
    if (updates.expiresAt !== undefined) allowed.expiresAt = updates.expiresAt.slice(0, 64);
    if (updates.verifiedAt !== undefined) allowed.verifiedAt = updates.verifiedAt.slice(0, 64);
    if (updates.lastCheckedAt !== undefined) allowed.lastCheckedAt = updates.lastCheckedAt.slice(0, 64);

    await updateDoc(doc(db, 'verification_records', id), allowed);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `verification_records/${id}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId;
  const activeEmail = auth.currentUser?.email || actorEmail;
  await recordAuditLog(
    activeUid,
    activeUid,
    activeEmail,
    actionLabel,
    'verification_records',
    id,
    `${actionLabel} on verification ${id} (status: ${updates.status || 'updated'}).`
  );
}

export async function genericCreateDocument(
  collectionName: string,
  payload: Record<string, unknown>,
  ownerId?: string,
  actorEmail?: string
): Promise<string> {
  const activeUid = auth.currentUser?.uid || ownerId || '';
  const activeEmail = auth.currentUser?.email || actorEmail || 'operator@example.com';
  const { id: customId, createdAt: _c, updatedAt: _u, ...rest } = payload;
  const docBody: Record<string, unknown> = {
    ...rest,
    ownerId: typeof rest.ownerId === 'string' && rest.ownerId.trim() ? rest.ownerId.trim() : activeUid,
    createdAt: serverTimestamp(),
  };
  if (collectionName !== 'audit_logs' && collectionName !== 'automation_logs') {
    docBody.updatedAt = serverTimestamp();
  }
  if (collectionName === 'users') {
    delete docBody.ownerId;
  }

  const rawTargetId =
    typeof customId === 'string' && customId.trim()
      ? customId.trim()
      : collectionName === 'users' && typeof rest.uid === 'string' && rest.uid.trim()
      ? rest.uid.trim()
      : '';

  let createdId = '';
  try {
    if (rawTargetId && /^[a-zA-Z0-9_-]{1,128}$/.test(rawTargetId)) {
      await setDoc(doc(db, collectionName, rawTargetId), docBody);
      createdId = rawTargetId;
    } else {
      const ref = await addDoc(collection(db, collectionName), docBody);
      createdId = ref.id;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, collectionName);
  }

  if (collectionName !== 'audit_logs' && activeUid) {
    try {
      await recordAuditLog(
        activeUid,
        activeUid,
        activeEmail,
        'BACKEND_CREATE_DOC',
        collectionName,
        createdId,
        `Created ${collectionName}/${createdId} from Backend Console.`
      );
    } catch {
      // Non-fatal audit log write
    }
  }
  return createdId;
}

export async function genericUpdateDocument(
  collectionName: string,
  docId: string,
  patch: Record<string, unknown>,
  ownerId?: string,
  actorEmail?: string,
  isSuperAdmin = false
): Promise<void> {
  if (collectionName === 'audit_logs' || collectionName === 'automation_logs') {
    throw new Error(`${collectionName} is append-only and cannot be modified.`);
  }
  const { id: _id, createdAt: _c, updatedAt: _u, ...cleanPatch } = patch;
  if (!isSuperAdmin) {
    delete cleanPatch.ownerId;
    if (collectionName === 'users') {
      delete cleanPatch.role;
      delete cleanPatch.status;
      delete cleanPatch.uid;
    }
  }
  try {
    await updateDoc(doc(db, collectionName, docId), {
      ...cleanPatch,
      updatedAt: serverTimestamp(),
    });
    if (collectionName === 'users' && isSuperAdmin && ('role' in cleanPatch || 'status' in cleanPatch)) {
      const safeUid = sanitizeId(docId);
      const refreshedSnap = await getDoc(doc(db, 'users', docId));
      const merged = (refreshedSnap.exists() ? refreshedSnap.data() : cleanPatch) as Partial<UserProfile>;
      const role = merged.role ?? cleanPatch.role;
      const status = merged.status ?? cleanPatch.status;
      const adminRef = doc(db, 'admins', safeUid);
      if ((role === 'admin' || role === 'super_admin') && status === 'ACTIVE') {
        await setDoc(adminRef, {
          uid: safeUid,
          role,
          updatedAt: serverTimestamp(),
        });
      } else if (role !== undefined || status !== undefined) {
        await deleteDoc(adminRef).catch(() => {});
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${collectionName}/${docId}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId || '';
  const activeEmail = auth.currentUser?.email || actorEmail || 'operator@example.com';
  if (activeUid) {
    try {
      await recordAuditLog(
        activeUid,
        activeUid,
        activeEmail,
        isSuperAdmin ? 'SUPER_ADMIN_UPDATE_DOC' : 'BACKEND_UPDATE_DOC',
        collectionName,
        docId,
        `Updated ${collectionName}/${docId} from Backend Console.`
      );
    } catch {
      // Non-fatal audit log write
    }
  }
}

export async function genericDeleteDocument(
  collectionName: string,
  docId: string,
  ownerId?: string,
  actorEmail?: string,
  isSuperAdmin = false
): Promise<void> {
  if (collectionName === 'audit_logs' || collectionName === 'automation_logs') {
    throw new Error(`${collectionName} is append-only and cannot be deleted.`);
  }
  if (collectionName === 'users' && !isSuperAdmin) {
    throw new Error('Only super_admin operators may delete user profiles.');
  }
  try {
    await deleteDoc(doc(db, collectionName, docId));
    if (collectionName === 'users') {
      await deleteDoc(doc(db, 'admins', sanitizeId(docId))).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${collectionName}/${docId}`);
  }
  const activeUid = auth.currentUser?.uid || ownerId || '';
  const activeEmail = auth.currentUser?.email || actorEmail || 'operator@example.com';
  if (activeUid) {
    try {
      await recordAuditLog(
        activeUid,
        activeUid,
        activeEmail,
        isSuperAdmin ? 'SUPER_ADMIN_DELETE_DOC' : 'BACKEND_DELETE_DOC',
        collectionName,
        docId,
        `Deleted ${collectionName}/${docId} from Backend Console.`
      );
    } catch {
      // Non-fatal audit log write
    }
  }
}

export { seedTenAuthorizedDemoRecords } from './seedDemoData.ts';
