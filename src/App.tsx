import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { MotionConfig } from 'motion/react';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AuthGateScreen } from './components/GoogleSignInButton.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { AccountsView } from './components/AccountsView.tsx';
import { VerificationManagementView } from './components/VerificationManagementView.tsx';
import { IntegrationsView } from './components/IntegrationsView.tsx';
import { EmailConnectionsView } from './components/EmailConnectionsView.tsx';
import { AdvertisementsView } from './components/AdvertisementsView.tsx';
import { CampaignsView } from './components/CampaignsView.tsx';
import { USLocationsView } from './components/USLocationsView.tsx';
import { AutomationView } from './components/AutomationView.tsx';
import { TokenManagementView } from './components/TokenManagementView.tsx';
import { ActivityLogsView } from './components/ActivityLogsView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { BackendDatabaseConsole } from './components/BackendDatabaseConsole.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { ToastContainer, type ToastMessage } from './components/ToastContainer.tsx';
import { apiFetch } from './lib/apiClient.ts';
import {
  auth,
  clearCachedGoogleAccessToken,
  formatFirebaseAuthError,
  getCachedGoogleAccessToken,
  reconnectGmailOAuth,
  signInWithGoogle,
  signOutUser,
  subscribeAuthState,
  testConnection,
} from './lib/firebase.ts';
import {
  addNotification,
  appendAutomationLog,
  createAdLocation,
  createAdvertisement,
  createAdvertiserAccount,
  createAutomationTask,
  createEmailConnection,
  createTemplate,
  createVerificationRecord,
  deleteAdLocation,
  deleteAdvertisement,
  deleteAdvertiserAccount,
  ensureUserProfile,
  genericCreateDocument,
  genericDeleteDocument,
  genericUpdateDocument,
  markNotificationRead,
  recordAuditLog,
  resolveApprovalRequest,
  saveIntegrationCredential,
  seedTenAuthorizedDemoRecords,
  submitApprovalRequest,
  subscribeCollection,
  updateAdvertisement,
  updateAdvertiserAccount,
  updateAutomationTask,
  updateEmailConnection,
  updateIntegrationCredential,
  updateUserRole,
  updateVerificationRecord,
} from './lib/firestoreService.ts';
import { filterByEnvironment } from './lib/csvUtils.ts';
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
  EnvironmentMode,
  IntegrationCredential,
  NavSection,
  NotificationItem,
  UserProfile,
  VerificationRecord,
} from './types/megamanager.ts';

function MegaManagerShell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleAccessToken, setGoogleAccessToken] = useState<string | null>(() =>
    getCachedGoogleAccessToken()
  );

  // Default directly to Accounts (no Dashboard on front page; Backend & Database is in Sidebar)
  const [activeSection, setActiveSection] = useState<NavSection>('accounts');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [editingAdId, setEditingAdId] = useState<string | null>(null);

  const [envFilter, setEnvFilter] = useState<'all' | EnvironmentMode>('all');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('mm_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [seeding, setSeeding] = useState(false);
  const listenerErrorsRef = useRef<Set<string>>(new Set());
  const testedConnectionRef = useRef(false);

  const [integrationsStatus, setIntegrationsStatus] = useState<{
    geminiConfigured: boolean;
    mapsConfigured: boolean;
    mapsBrowserKey: string;
    gmailOAuthSupported: boolean;
  }>({
    geminiConfigured: false,
    mapsConfigured: Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY),
    mapsBrowserKey: String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''),
    gmailOAuthSupported: true,
  });

  // Firestore Real-time Collections State
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [accounts, setAccounts] = useState<AdvertiserAccount[]>([]);
  const [emailConnections, setEmailConnections] = useState<EmailConnection[]>([]);
  const [advertisements, setAdvertisements] = useState<Advertisement[]>([]);
  const [templates, setTemplates] = useState<AdvertisementTemplate[]>([]);
  const [locations, setLocations] = useState<AdvertisementLocation[]>([]);
  const [automationTasks, setAutomationTasks] = useState<AutomationTask[]>([]);
  const [automationLogs, setAutomationLogs] = useState<AutomationLog[]>([]);
  const [credentials, setCredentials] = useState<IntegrationCredential[]>([]);
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [verifications, setVerifications] = useState<VerificationRecord[]>([]);

  const pushToast = useCallback(
    (title: string, description: string, type: ToastMessage['type'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5000);
    },
    []
  );

  // Theme class sync
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('mm_theme', theme);
  }, [theme]);

  const initializedUidRef = useRef<string | null>(null);

  const initializeSignedInUser = useCallback(
    async (nextUser: User | null) => {
      if (!nextUser || !nextUser.email) {
        initializedUidRef.current = null;
        return;
      }
      if (initializedUidRef.current === nextUser.uid) {
        return;
      }
      initializedUidRef.current = nextUser.uid;
      try {
        if (!testedConnectionRef.current) {
          testedConnectionRef.current = true;
          await testConnection();
        }
        await ensureUserProfile(nextUser.uid, nextUser.email, nextUser.displayName || '');
        apiFetch<{
          geminiConfigured: boolean;
          mapsConfigured: boolean;
          mapsBrowserKey?: string;
          gmailOAuthSupported: boolean;
        }>('/api/integrations/status')
          .then((statusRes) => {
            setIntegrationsStatus((prev) => ({
              geminiConfigured: Boolean(statusRes.geminiConfigured),
              mapsConfigured: Boolean(statusRes.mapsConfigured || prev.mapsConfigured),
              mapsBrowserKey: statusRes.mapsBrowserKey || prev.mapsBrowserKey,
              gmailOAuthSupported: Boolean(statusRes.gmailOAuthSupported),
            }));
          })
          .catch(() => {
            // Optional backend status check failure must not block workspace
          });
      } catch (err) {
        initializedUidRef.current = null;
        console.error('Initialization error:', err);
        pushToast(
          'Firestore Initialization Warning',
          err instanceof Error ? err.message : 'Unable to initialize Firestore profile.',
          'warning'
        );
      }
    },
    [pushToast]
  );

  // Auth subscription & Firestore connection verification
  useEffect(() => {
    const unsub = subscribeAuthState(async (nextUser, nextToken) => {
      setUser(nextUser);
      setGoogleAccessToken((prev) => nextToken ?? (nextUser ? prev : null));
      setAuthReady(true);
      await initializeSignedInUser(nextUser);
    });
    return () => unsub();
  }, [initializeSignedInUser]);

  const userEmail = user?.email || '';
  const isBootstrappedAdmin = userEmail.toLowerCase() === 'clintonweisei02@gmail.com';

  const currentUserProfile = useMemo(
    () => users.find((u) => u.uid === user?.uid) || null,
    [users, user]
  );

  const isSuperAdmin =
    isBootstrappedAdmin ||
    (currentUserProfile?.role === 'super_admin' && currentUserProfile?.status === 'ACTIVE');

  const effectiveRole: UserProfile['role'] = isSuperAdmin
    ? 'super_admin'
    : currentUserProfile?.status === 'SUSPENDED'
    ? 'reviewer'
    : currentUserProfile?.role || 'reviewer';

  const canApprove =
    isSuperAdmin ||
    (effectiveRole === 'admin' && currentUserProfile?.status === 'ACTIVE');

  // Firestore Real-time Subscriptions (super_admin receives unrestricted collection-wide streams)
  useEffect(() => {
    if (!user) return;
    const ownerId = user.uid;
    listenerErrorsRef.current.clear();

    const handleCollectionError = (colName: string) => (err: Error) => {
      if (listenerErrorsRef.current.has(colName)) return;
      listenerErrorsRef.current.add(colName);
      let friendly = err.message;
      try {
        const parsed = JSON.parse(err.message) as { error?: string };
        if (parsed.error) friendly = parsed.error;
      } catch {
        // Keep raw message if not serialized JSON
      }
      pushToast(`Firestore Sync (${colName})`, friendly, 'error');
    };

    const unsubs = [
      subscribeCollection<UserProfile>('users', ownerId, isSuperAdmin, setUsers, handleCollectionError('users')),
      subscribeCollection<AdvertiserAccount>(
        'advertiser_accounts',
        ownerId,
        isSuperAdmin,
        setAccounts,
        handleCollectionError('advertiser_accounts')
      ),
      subscribeCollection<EmailConnection>(
        'email_connections',
        ownerId,
        isSuperAdmin,
        setEmailConnections,
        handleCollectionError('email_connections')
      ),
      subscribeCollection<Advertisement>(
        'advertisements',
        ownerId,
        isSuperAdmin,
        setAdvertisements,
        handleCollectionError('advertisements')
      ),
      subscribeCollection<AdvertisementTemplate>(
        'advertisement_templates',
        ownerId,
        isSuperAdmin,
        setTemplates,
        handleCollectionError('advertisement_templates')
      ),
      subscribeCollection<AdvertisementLocation>(
        'advertisement_locations',
        ownerId,
        isSuperAdmin,
        setLocations,
        handleCollectionError('advertisement_locations')
      ),
      subscribeCollection<AutomationTask>(
        'automation_tasks',
        ownerId,
        isSuperAdmin,
        setAutomationTasks,
        handleCollectionError('automation_tasks')
      ),
      subscribeCollection<AutomationLog>(
        'automation_logs',
        ownerId,
        isSuperAdmin,
        setAutomationLogs,
        handleCollectionError('automation_logs')
      ),
      subscribeCollection<IntegrationCredential>(
        'integration_credentials',
        ownerId,
        isSuperAdmin,
        setCredentials,
        handleCollectionError('integration_credentials')
      ),
      subscribeCollection<ApprovalRequest>(
        'approval_requests',
        ownerId,
        isSuperAdmin,
        setApprovalRequests,
        handleCollectionError('approval_requests')
      ),
      subscribeCollection<AuditLog>(
        'audit_logs',
        ownerId,
        isSuperAdmin,
        setAuditLogs,
        handleCollectionError('audit_logs')
      ),
      subscribeCollection<NotificationItem>(
        'notifications',
        ownerId,
        isSuperAdmin,
        setNotifications,
        handleCollectionError('notifications')
      ),
      subscribeCollection<VerificationRecord>(
        'verification_records',
        ownerId,
        isSuperAdmin,
        setVerifications,
        handleCollectionError('verification_records')
      ),
    ];

    return () => {
      for (const u of unsubs) u();
    };
  }, [user, isSuperAdmin, pushToast]);

  const scopedAccounts = useMemo(() => filterByEnvironment(accounts, envFilter), [accounts, envFilter]);
  const scopedAds = useMemo(() => filterByEnvironment(advertisements, envFilter), [advertisements, envFilter]);
  const scopedLocations = useMemo(() => filterByEnvironment(locations, envFilter), [locations, envFilter]);
  const scopedEmails = useMemo(() => filterByEnvironment(emailConnections, envFilter), [emailConnections, envFilter]);
  const scopedTasks = useMemo(() => filterByEnvironment(automationTasks, envFilter), [automationTasks, envFilter]);
  const scopedLogs = useMemo(() => filterByEnvironment(automationLogs, envFilter), [automationLogs, envFilter]);
  const scopedApprovals = useMemo(() => filterByEnvironment(approvalRequests, envFilter), [approvalRequests, envFilter]);
  const scopedVerifications = useMemo(() => filterByEnvironment(verifications, envFilter), [verifications, envFilter]);

  const scopedCollections = useMemo(
    () => ({
      advertiser_accounts: scopedAccounts,
      advertisements: scopedAds,
      verification_records: scopedVerifications,
      automation_tasks: scopedTasks,
      integration_credentials: credentials,
      email_connections: scopedEmails,
      advertisement_locations: scopedLocations,
      advertisement_templates: templates,
      approval_requests: scopedApprovals,
      audit_logs: auditLogs,
      automation_logs: scopedLogs,
      notifications,
      users,
    }),
    [
      scopedAccounts,
      scopedAds,
      scopedVerifications,
      scopedTasks,
      credentials,
      scopedEmails,
      scopedLocations,
      templates,
      scopedApprovals,
      auditLogs,
      scopedLogs,
      notifications,
      users,
    ]
  );

  const pendingApprovalCount = useMemo(
    () => scopedApprovals.filter((r) => r.status === 'PENDING').length,
    [scopedApprovals]
  );

  const pendingVerificationCount = useMemo(
    () =>
      scopedVerifications.filter(
        (v) => v.status === 'PENDING' || v.status === 'CONFIGURATION_REQUIRED'
      ).length,
    [scopedVerifications]
  );

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const handleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const res = await signInWithGoogle();
      if (!res) {
        return;
      }
      setUser(res.user);
      setGoogleAccessToken(getCachedGoogleAccessToken());
      await initializeSignedInUser(res.user);
      pushToast('Signed In', `Authenticated as ${res.user.email}`, 'success');
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleReconnectGmail = async (): Promise<string | null> => {
    const res = await reconnectGmailOAuth();
    setUser(res.user);
    setGoogleAccessToken(res.accessToken);
    await initializeSignedInUser(res.user);
    return res.email;
  };

  const handleSeedDemo = async () => {
    if (!user) return;
    setSeeding(true);
    try {
      await seedTenAuthorizedDemoRecords(user.uid, userEmail);
      pushToast(
        '10 Sample Accounts Loaded',
        'Populated Firestore with 10 sample advertiser accounts and supporting records.',
        'success'
      );
    } catch (err) {
      let friendly = err instanceof Error ? err.message : 'Unable to write sample records.';
      try {
        const parsed = JSON.parse(friendly) as { error?: string; path?: string };
        if (parsed.error) {
          friendly = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
        }
      } catch {
        // Use raw message
      }
      pushToast('Seed Failed', friendly, 'error');
    } finally {
      setSeeding(false);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <p className="text-sm text-slate-500 dark:text-slate-400">Initializing MegaManager workspace...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGateScreen
        onSignIn={handleSignIn}
        loading={authLoading}
        error={authError}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <Sidebar
        activeSection={activeSection}
        onSelect={setActiveSection}
        pendingApprovalCount={pendingApprovalCount}
        pendingVerificationCount={pendingVerificationCount}
        unreadNotifications={unreadNotifications}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopBar
          activeSection={activeSection}
          userEmail={userEmail}
          userRole={effectiveRole}
          theme={theme}
          onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
          envFilter={envFilter}
          onChangeEnvFilter={setEnvFilter}
          onOpenMobileNav={() => setMobileNavOpen(true)}
          onSignOut={() => void signOutUser()}
        />

        <main className="flex-1 p-4 lg:p-6 overflow-y-auto">
          {activeSection === 'accounts' && (
            <AccountsView
              accounts={scopedAccounts}
              advertisements={scopedAds}
              locations={scopedLocations}
              auditLogs={auditLogs}
              verifications={scopedVerifications}
              onCreateAccount={(payload) => createAdvertiserAccount(user.uid, userEmail, payload)}
              onUpdateAccount={(id, updates) => updateAdvertiserAccount(id, user.uid, userEmail, updates)}
              onDeleteAccount={(id, accountCode) =>
                deleteAdvertiserAccount(id, user.uid, userEmail, accountCode)
              }
              onAutoPostAd={(payload) => createAdvertisement(user.uid, userEmail, payload)}
              onSaveProfileTokenCredential={async (payload) => {
                await saveIntegrationCredential(user.uid, userEmail, payload);
              }}
              onEditAd={(ad) => {
                setEditingAdId(ad.id);
                setActiveSection('advertisements');
              }}
              onSeedDemo={handleSeedDemo}
              seeding={seeding}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'verifications' && (
            <VerificationManagementView
              verifications={scopedVerifications}
              accounts={scopedAccounts}
              userEmail={userEmail}
              canApprove={canApprove}
              onCreateVerification={(payload) => createVerificationRecord(user.uid, userEmail, payload)}
              onUpdateVerification={(id, updates, actionLabel) =>
                updateVerificationRecord(id, user.uid, userEmail, updates, actionLabel)
              }
              onNotifyAdmins={(title, message, severity) =>
                addNotification(user.uid, title, message, severity)
              }
              onScheduleReminderTask={async (payload) => {
                await createAutomationTask(user.uid, payload);
              }}
              onNavigate={setActiveSection}
              onActivateDemoSandbox={() => setEnvFilter('demo_sandbox')}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'integrations' && (
            <IntegrationsView
              canManage={canApprove}
              isDemoSandboxActive={envFilter === 'demo_sandbox'}
              onActivateDemoSandbox={() => {
                setEnvFilter('demo_sandbox');
                pushToast(
                  'Demo Sandbox Enabled',
                  'Environment scope switched to Demo Sandbox (DEMO ONLY test mode).',
                  'info'
                );
              }}
              onNavigate={setActiveSection}
              onLogAdminAudit={async (action, summary) => {
                const activeUid = auth.currentUser?.uid || user.uid;
                const activeEmail = auth.currentUser?.email || userEmail;
                await recordAuditLog(activeUid, activeUid, activeEmail, action, 'integrations', 'system', summary);
              }}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'emails' && (
            <EmailConnectionsView
              connections={scopedEmails}
              googleAccessToken={googleAccessToken}
              userEmail={userEmail}
              onReconnectGoogle={handleReconnectGmail}
              onClearGoogleToken={() => {
                clearCachedGoogleAccessToken();
                setGoogleAccessToken(null);
              }}
              onCreateConnection={async (email) => {
                const activeUid = auth.currentUser?.uid || user.uid;
                const activeEmail = auth.currentUser?.email || userEmail;
                await createEmailConnection(activeUid, activeEmail, {
                  email,
                  provider: 'google_gmail_oauth',
                  connectionHealth: 'HEALTHY',
                  verificationStatus: 'CONFIRMED',
                  confirmationMessageCount: 0,
                  environment: envFilter === 'demo_sandbox' ? 'demo_sandbox' : 'production',
                });
              }}
              onUpdateConnection={(id, updates) => updateEmailConnection(id, updates)}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'advertisements' && (
            <AdvertisementsView
              advertisements={scopedAds}
              templates={templates}
              accounts={scopedAccounts}
              approvalRequests={scopedApprovals}
              verifications={scopedVerifications}
              userEmail={userEmail}
              canApprove={canApprove}
              onCreateAd={(payload) => createAdvertisement(user.uid, userEmail, payload)}
              onUpdateAd={(id, updates) => updateAdvertisement(id, user.uid, userEmail, updates)}
              onDeleteAd={(id) => deleteAdvertisement(id, user.uid, userEmail)}
              onCreateTemplate={async (payload) => {
                await createTemplate(user.uid, payload);
              }}
              onSubmitApproval={async (payload) => {
                await submitApprovalRequest(user.uid, userEmail, payload);
                await addNotification(
                  user.uid,
                  'Approval Requested',
                  `${payload.requestType} submitted for "${payload.targetTitle}".`,
                  'info'
                );
              }}
              onNavigateToVerifications={() => setActiveSection('verifications')}
              initialEditAdId={editingAdId}
              onConsumeInitialEditAd={() => setEditingAdId(null)}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'campaigns' && (
            <CampaignsView
              advertisements={scopedAds}
              locations={scopedLocations}
              accounts={scopedAccounts}
              approvalRequests={scopedApprovals}
              verifications={scopedVerifications}
              userEmail={userEmail}
              canApprove={canApprove}
              onResolveApproval={async (req, decision, notes, evidence) => {
                await resolveApprovalRequest(req.id, user.uid, userEmail, decision, notes, evidence);
                if (req.requestType === 'PUBLISH_AD' && req.targetId) {
                  await updateAdvertisement(req.targetId, user.uid, userEmail, {
                    status: decision === 'APPROVED' ? 'PUBLISHED_CONFIRMED' : 'REJECTED',
                    confirmationRef: evidence || req.confirmationEvidence || '',
                  });
                }
              }}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'locations' && (
            <USLocationsView
              mapsApiKey={integrationsStatus.mapsBrowserKey}
              locations={scopedLocations}
              advertisements={scopedAds}
              onAssignLocation={async (payload) => {
                await createAdLocation(user.uid, userEmail, payload);
              }}
              onDeleteLocation={(id) => deleteAdLocation(id)}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'automation' && (
            <AutomationView
              tasks={scopedTasks}
              logs={scopedLogs}
              onCreateTask={async (payload) => {
                await createAutomationTask(user.uid, payload);
              }}
              onUpdateTask={(id, updates) => updateAutomationTask(id, updates)}
              onAppendLog={(payload) => appendAutomationLog(user.uid, payload)}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'tokens' && (
            <TokenManagementView
              credentials={credentials}
              integrationsStatus={integrationsStatus}
              onCreateTokenRecord={async (payload) => {
                await saveIntegrationCredential(user.uid, userEmail, payload);
              }}
              onUpdateTokenRecord={(id, updates, actionLabel) =>
                updateIntegrationCredential(id, user.uid, userEmail, updates, actionLabel)
              }
              onNotify={pushToast}
            />
          )}

          {activeSection === 'logs' && (
            <ActivityLogsView
              auditLogs={auditLogs}
              notifications={notifications}
              onMarkNotificationRead={(id) => markNotificationRead(id)}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'reports' && (
            <ReportsView
              accounts={scopedAccounts}
              advertisements={scopedAds}
              locations={scopedLocations}
              approvals={scopedApprovals}
              auditLogs={auditLogs}
              verifications={scopedVerifications}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'backend_db' && (
            <BackendDatabaseConsole
              embedded
              userUid={user.uid}
              userEmail={userEmail}
              userRole={effectiveRole}
              isSuperAdmin={isSuperAdmin}
              collections={scopedCollections}
              onSeedDemo={handleSeedDemo}
              seeding={seeding}
              onCreateAccount={(payload) => createAdvertiserAccount(user.uid, userEmail, payload)}
              onUpdateAccount={(id, updates) => updateAdvertiserAccount(id, user.uid, userEmail, updates)}
              onDeleteAccount={(id, accountCode) =>
                deleteAdvertiserAccount(id, user.uid, userEmail, accountCode)
              }
              onGenericCreateDoc={(collectionName, payload) =>
                genericCreateDocument(collectionName, payload, user.uid, userEmail)
              }
              onGenericUpdateDoc={(collectionName, docId, patch) =>
                genericUpdateDocument(collectionName, docId, patch, user.uid, userEmail, isSuperAdmin)
              }
              onGenericDeleteDoc={(collectionName, docId) =>
                genericDeleteDocument(collectionName, docId, user.uid, userEmail, isSuperAdmin)
              }
              onUpdateUserRole={(targetUid, role, status) =>
                updateUserRole(targetUid, user.uid, userEmail, role, status)
              }
              googleAccessToken={googleAccessToken}
              onAuthorizeGmail={handleReconnectGmail}
              onNotify={pushToast}
            />
          )}

          {activeSection === 'settings' && (
            <SettingsView
              currentUserProfile={currentUserProfile}
              users={users}
              isSuperAdmin={isSuperAdmin}
              theme={theme}
              onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              onUpdateUserRole={(targetUid, role, status) =>
                updateUserRole(targetUid, user.uid, userEmail, role, status)
              }
              onSeedDemo={handleSeedDemo}
              seeding={seeding}
              onOpenBackendDb={() => setActiveSection('backend_db')}
              onNotify={pushToast}
            />
          )}
        </main>
      </div>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <MegaManagerShell />
      </MotionConfig>
    </ErrorBoundary>
  );
}
