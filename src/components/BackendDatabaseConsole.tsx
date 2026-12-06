import { useMemo, useState } from 'react';
import {
  Database,
  Server,
  Users,
  Sun,
  Moon,
  LogOut,
  ExternalLink,
  Copy,
  Check,
  Play,
  Plus,
  Trash2,
  Download,
  Upload,
  RefreshCw,
  Search,
  Code2,
  Table2,
  Save,
  X,
  KeyRound,
  Terminal,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';

const FIRESTORE_DATABASE_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-fde783d9-7416-4328-b3ba-bd943de6a3ac';
import { SAMPLE_ACCOUNT_RECORDS } from '../data/sampleAccounts.ts';
import { auth } from '../lib/firebase.ts';
import { apiFetchRaw } from '../lib/apiClient.ts';
import {
  exportAccountsToCsv,
  getVariedStarterTokenBalance,
  parseAccountsCsv,
  SAMPLE_ACCOUNTS_CSV,
} from '../lib/csvUtils.ts';
import { DISPLAY_COLORS } from '../lib/displayStyles.ts';
import { US_STATES, getCitiesByState } from '../data/usLocations.ts';
import { TokensBadge } from './TokensBadge.tsx';
import { StatusLabel } from './StatusLabel.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import type { ToastMessage } from './ToastContainer.tsx';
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
  NotificationItem,
  UserProfile,
  VerificationRecord,
} from '../types/megamanager.ts';

type ConsoleTab = 'database' | 'backend' | 'samples';

type CollectionKey =
  | 'advertiser_accounts'
  | 'advertisements'
  | 'verification_records'
  | 'automation_tasks'
  | 'integration_credentials'
  | 'email_connections'
  | 'advertisement_locations'
  | 'advertisement_templates'
  | 'approval_requests'
  | 'audit_logs'
  | 'automation_logs'
  | 'notifications'
  | 'users';

interface BackendEndpointDef {
  id: string;
  group: string;
  method: 'GET' | 'POST';
  path: string;
  description: string;
  hasCategoryParam?: boolean;
  hasQueryParam?: boolean;
  includeGoogleToken?: boolean;
  defaultQuery?: string;
  defaultBody?: Record<string, unknown>;
}

const BACKEND_ENDPOINTS: BackendEndpointDef[] = [
  {
    id: 'health',
    group: 'System',
    method: 'GET',
    path: '/api/health',
    description: 'Unauthenticated service health check returning server timestamp.',
  },
  {
    id: 'system-info',
    group: 'System',
    method: 'GET',
    path: '/api/system/info',
    description: 'Returns Firebase project/DB bindings, caller auth info, integration status, and route catalog.',
  },
  {
    id: 'account-samples',
    group: 'Accounts',
    method: 'GET',
    path: '/api/accounts/samples',
    description: 'Returns the 10 sample advertiser account records as structured JSON.',
  },
  {
    id: 'validate-csv',
    group: 'Accounts',
    method: 'POST',
    path: '/api/accounts/validate-csv',
    description: 'Validates CSV bulk account payloads and blocks plaintext password/cookie columns.',
    defaultBody: {
      csvText: SAMPLE_ACCOUNTS_CSV,
    },
  },
  {
    id: 'integrations-list',
    group: 'Integrations',
    method: 'GET',
    path: '/api/integrations',
    description: 'Lists optional SMS, AgeSmart, Identity, and KYC integration statuses.',
  },
  {
    id: 'integrations-status',
    group: 'Integrations',
    method: 'GET',
    path: '/api/integrations/status',
    description: 'Returns optional Gemini, Google Maps, and Gmail OAuth availability flags.',
  },
  {
    id: 'integrations-toggle',
    group: 'Integrations',
    method: 'POST',
    path: '/api/integrations/:category/toggle',
    hasCategoryParam: true,
    description: 'Enables or disables an integration category (SMS_OTP, AGE_VERIFICATION, IDENTITY, KYC).',
    defaultBody: {
      enabled: true,
    },
  },
  {
    id: 'integrations-check',
    group: 'Integrations',
    method: 'POST',
    path: '/api/integrations/:category/check',
    hasCategoryParam: true,
    description: 'Runs a non-blocking connectivity check for an integration category.',
    defaultBody: {},
  },
  {
    id: 'tokens-generate',
    group: 'Tokens',
    method: 'POST',
    path: '/api/tokens/generate',
    description: 'Generates a SHA-256 hashed internal application token with configurable TTL days.',
    defaultBody: {
      ttlDays: 90,
    },
  },
  {
    id: 'tokens-verify',
    group: 'Tokens',
    method: 'POST',
    path: '/api/tokens/verify',
    description: 'Verifies a candidate internal token against its SHA-256 hash.',
    defaultBody: {
      candidate: 'mm_int_example',
      expectedHash: '0'.repeat(64),
    },
  },
  {
    id: 'automation-evaluate',
    group: 'Automation',
    method: 'POST',
    path: '/api/automation/evaluate',
    description: 'Evaluates task compliance, approval gates, and retry backoff timing.',
    defaultBody: {
      taskType: 'ACCOUNT_SYNC',
      requiresManualApproval: false,
      isApproved: true,
      retryCount: 0,
      maxRetries: 3,
      simulateTechnicalError: false,
    },
  },
  {
    id: 'verifications-providers',
    group: 'Verifications',
    method: 'GET',
    path: '/api/verifications/providers',
    description: 'Returns status across all 5 verification channels.',
  },
  {
    id: 'verifications-phone-validate',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/phone/validate',
    description: 'Validates and masks US/E.164 phone numbers without storing raw numbers.',
    defaultBody: {
      phone: '(415) 555-0199',
    },
  },
  {
    id: 'verifications-phone-request-otp',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/phone/request-otp',
    description: 'Requests SMS OTP via Twilio Verify when configured (returns NOT_CONFIGURED otherwise).',
    defaultBody: {
      phone: '4155550199',
      accountCode: 'MP-DEMO-001',
    },
  },
  {
    id: 'verifications-phone-confirm-otp',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/phone/confirm-otp',
    description: 'Confirms an SMS OTP code against Twilio Verify.',
    defaultBody: {
      phone: '4155550199',
      code: '123456',
    },
  },
  {
    id: 'verifications-agesmart-session',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/agesmart/session',
    description: 'Creates an AgeSmart.eu session or returns official verification portal info.',
    defaultBody: {
      accountCode: 'MP-DEMO-001',
    },
  },
  {
    id: 'verifications-sync',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/sync',
    description: 'Synchronizes verification record state with external provider API.',
    defaultBody: {
      verificationType: 'KYC',
      providerRefId: 'KYC-DEMO-5505',
    },
  },
  {
    id: 'verifications-demo-simulate',
    group: 'Verifications',
    method: 'POST',
    path: '/api/verifications/demo/simulate',
    description: 'Simulates a DEMO ONLY verification result restricted strictly to demo_sandbox.',
    defaultBody: {
      environment: 'demo_sandbox',
      verificationType: 'AGESMART_EU',
      accountCode: 'MP-DEMO-001',
      outcome: 'COMPLETED',
    },
  },
  {
    id: 'gmail-messages',
    group: 'Gmail & AI',
    method: 'POST',
    path: '/api/gmail/messages',
    includeGoogleToken: true,
    description: 'Lists recent Gmail messages using your connected Google OAuth access token.',
    defaultBody: {
      q: 'in:inbox',
    },
  },
  {
    id: 'gmail-send',
    group: 'Gmail & AI',
    method: 'POST',
    path: '/api/gmail/send',
    includeGoogleToken: true,
    description: 'Sends an email message through your connected Gmail OAuth session.',
    defaultBody: {
      to: 'recipient@example.com',
      subject: 'MegaManager Verification Notice',
      body: 'Status update from MegaManager backend console.',
    },
  },
  {
    id: 'ai-ad-assistant',
    group: 'Gmail & AI',
    method: 'POST',
    path: '/api/ai/ad-assistant',
    description: 'Drafts compliant adult directory ad copy when GEMINI_API_KEY is configured.',
    defaultBody: {
      category: 'WOMEN SEEK MEN',
      city: 'New York City',
      stateCode: 'NY',
      tone: 'professional, discreet, and clear',
    },
  },
];

const MUTABLE_COLLECTIONS = new Set<CollectionKey>([
  'advertiser_accounts',
  'advertisements',
  'verification_records',
  'automation_tasks',
  'integration_credentials',
  'email_connections',
  'advertisement_locations',
  'advertisement_templates',
  'approval_requests',
  'notifications',
  'users',
]);

const OWNER_ACCOUNT_PATCH_KEYS = [
  'accountCode',
  'advertiserName',
  'businessIdentifier',
  'email',
  'status',
  'verificationStatus',
  'availabilityStatus',
  'primaryState',
  'primaryCity',
  'targetZip',
  'environment',
  'tokenBalance',
  'profileTokenPrefix',
  'notes',
  'lastSyncedAt',
] as const;

interface BackendDatabaseConsoleProps {
  embedded?: boolean;
  userUid: string;
  userEmail: string;
  userRole: string;
  isSuperAdmin: boolean;
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  envFilter?: 'all' | EnvironmentMode;
  onChangeEnvFilter?: (env: 'all' | EnvironmentMode) => void;
  onSignOut?: () => void;
  collections: {
    advertiser_accounts: AdvertiserAccount[];
    advertisements: Advertisement[];
    verification_records: VerificationRecord[];
    automation_tasks: AutomationTask[];
    integration_credentials: IntegrationCredential[];
    email_connections: EmailConnection[];
    advertisement_locations: AdvertisementLocation[];
    advertisement_templates: AdvertisementTemplate[];
    approval_requests: ApprovalRequest[];
    audit_logs: AuditLog[];
    automation_logs: AutomationLog[];
    notifications: NotificationItem[];
    users: UserProfile[];
  };
  onSeedDemo: () => Promise<void>;
  seeding: boolean;
  onCreateAccount: (payload: Omit<AdvertiserAccount, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<string>;
  onUpdateAccount: (id: string, updates: Partial<AdvertiserAccount>) => Promise<void>;
  onDeleteAccount: (id: string, accountCode: string) => Promise<void>;
  onGenericCreateDoc?: (collectionName: string, payload: Record<string, unknown>) => Promise<string>;
  onGenericUpdateDoc: (collectionName: string, docId: string, patch: Record<string, unknown>) => Promise<void>;
  onGenericDeleteDoc: (collectionName: string, docId: string) => Promise<void>;
  onUpdateUserRole: (targetUid: string, role: UserProfile['role'], status: UserProfile['status']) => Promise<void>;
  googleAccessToken?: string | null;
  onAuthorizeGmail?: () => Promise<string | null>;
  onNotify: (title: string, description: string, type?: ToastMessage['type']) => void;
}

function serializeFirestoreValue(val: unknown): unknown {
  if (val && typeof val === 'object') {
    if ('toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
      return (val as { toDate: () => Date }).toDate().toISOString();
    }
    if ('seconds' in val && typeof (val as { seconds: unknown }).seconds === 'number') {
      return new Date((val as { seconds: number }).seconds * 1000).toISOString();
    }
    if (Array.isArray(val)) {
      return val.map(serializeFirestoreValue);
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return val;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function BackendDatabaseConsole({
  embedded = false,
  userUid,
  userEmail,
  userRole,
  isSuperAdmin,
  theme = 'light',
  onToggleTheme,
  envFilter = 'all',
  onChangeEnvFilter,
  onSignOut,
  collections,
  onSeedDemo,
  seeding,
  onCreateAccount,
  onUpdateAccount,
  onDeleteAccount,
  onGenericCreateDoc,
  onGenericUpdateDoc,
  onGenericDeleteDoc,
  onUpdateUserRole,
  googleAccessToken = null,
  onAuthorizeGmail,
  onNotify,
}: BackendDatabaseConsoleProps) {
  const [activeTab, setActiveTab] = useState<ConsoleTab>('database');
  const [activeCollection, setActiveCollection] = useState<CollectionKey>('advertiser_accounts');
  const [dbViewMode, setDbViewMode] = useState<'table' | 'json'>('table');
  const [dbSearch, setDbSearch] = useState('');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [editorJson, setEditorJson] = useState('');
  const [savingDoc, setSavingDoc] = useState(false);

  // Create Account Drawer/Modal
  const [showCreateAccount, setShowCreateAccount] = useState(false);
  const [creatingAccount, setCreatingAccount] = useState(false);
  const [newAccCode, setNewAccCode] = useState('');
  const [newAccName, setNewAccName] = useState('');
  const [newAccBiz, setNewAccBiz] = useState('');
  const [newAccEmail, setNewAccEmail] = useState('');
  const [newAccState, setNewAccState] = useState('NY');
  const [newAccCity, setNewAccCity] = useState('New York City');
  const [newAccZip, setNewAccZip] = useState('10001');
  const [newAccTokens, setNewAccTokens] = useState(() => String(getVariedStarterTokenBalance(0)));
  const [newAccEnv, setNewAccEnv] = useState<EnvironmentMode>('demo_sandbox');
  const [newAccNotes, setNewAccNotes] = useState('');

  // CSV Import Modal
  const [showCsvImport, setShowCsvImport] = useState(false);
  const [csvInput, setCsvInput] = useState(SAMPLE_ACCOUNTS_CSV);
  const [importingCsv, setImportingCsv] = useState(false);

  // Delete confirmation
  const [pendingDelete, setPendingDelete] = useState<{ collection: CollectionKey; id: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Generic Create Document Modal (any collection)
  const [showCreateDoc, setShowCreateDoc] = useState(false);
  const [createDocJson, setCreateDocJson] = useState('');
  const [creatingDoc, setCreatingDoc] = useState(false);

  // Backend API Runner State
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>('system-info');
  const [categoryParam, setCategoryParam] = useState<'SMS_OTP' | 'AGE_VERIFICATION' | 'IDENTITY' | 'KYC'>('SMS_OTP');
  const [queryParam, setQueryParam] = useState('q=in:inbox');
  const [requestBodyText, setRequestBodyText] = useState('{}');
  const [attachGoogleToken, setAttachGoogleToken] = useState(false);
  const [runningApi, setRunningApi] = useState(false);
  const [apiResponse, setApiResponse] = useState<{
    httpStatus: number;
    durationMs: number;
    data: unknown;
  } | null>(null);
  const [includeRealTokenInCurl, setIncludeRealTokenInCurl] = useState(false);
  const [liveTokenPreview, setLiveTokenPreview] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Sample Accounts View State
  const [sampleViewMode, setSampleViewMode] = useState<'table' | 'json' | 'csv'>('table');
  const [liveSampleJson, setLiveSampleJson] = useState<string | null>(null);

  const firestoreConsoleUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${FIRESTORE_DATABASE_ID}/data`;

  const copyText = async (key: string, text: string, label = 'Copied') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
      onNotify(label, 'Value copied to clipboard.', 'success');
    } catch {
      onNotify('Clipboard Unavailable', 'Copy manually from the displayed text block.', 'warning');
    }
  };

  const handleCopyAuthToken = async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      onNotify('Not Signed In', 'Sign in first to generate an ID token.', 'warning');
      return;
    }
    try {
      const token = await currentUser.getIdToken();
      await copyText('bearer-token', token, 'Firebase Bearer ID Token Copied');
    } catch (err) {
      onNotify('Token Error', err instanceof Error ? err.message : 'Unable to fetch ID token.', 'error');
    }
  };

  const collectionEntries: { key: CollectionKey; label: string; count: number }[] = [
    { key: 'advertiser_accounts', label: 'advertiser_accounts', count: collections.advertiser_accounts.length },
    { key: 'advertisements', label: 'advertisements', count: collections.advertisements.length },
    { key: 'verification_records', label: 'verification_records', count: collections.verification_records.length },
    { key: 'automation_tasks', label: 'automation_tasks', count: collections.automation_tasks.length },
    { key: 'integration_credentials', label: 'integration_credentials', count: collections.integration_credentials.length },
    { key: 'email_connections', label: 'email_connections', count: collections.email_connections.length },
    { key: 'advertisement_locations', label: 'advertisement_locations', count: collections.advertisement_locations.length },
    { key: 'advertisement_templates', label: 'advertisement_templates', count: collections.advertisement_templates.length },
    { key: 'approval_requests', label: 'approval_requests', count: collections.approval_requests.length },
    { key: 'audit_logs', label: 'audit_logs', count: collections.audit_logs.length },
    { key: 'automation_logs', label: 'automation_logs', count: collections.automation_logs.length },
    { key: 'notifications', label: 'notifications', count: collections.notifications.length },
    { key: 'users', label: 'users', count: collections.users.length },
  ];

  const activeDocs = useMemo(() => {
    const raw = (collections[activeCollection] || []) as unknown as Record<string, unknown>[];
    const q = dbSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((docItem) => JSON.stringify(serializeFirestoreValue(docItem)).toLowerCase().includes(q));
  }, [collections, activeCollection, dbSearch]);

  const selectedDoc = useMemo(() => {
    if (!selectedDocId) return null;
    const raw = (collections[activeCollection] || []) as unknown as Record<string, unknown>[];
    return raw.find((item) => String(item.id || item.uid) === selectedDocId) || null;
  }, [collections, activeCollection, selectedDocId]);

  const handleSelectDoc = (docItem: Record<string, unknown>) => {
    const docId = String(docItem.id || docItem.uid || '');
    setSelectedDocId(docId);
    const { id: _id, createdAt: _c, updatedAt: _u, ...editable } = serializeFirestoreValue(docItem) as Record<
      string,
      unknown
    >;
    setEditorJson(JSON.stringify(editable, null, 2));
  };

  const handleSaveDocChanges = async () => {
    if (!selectedDoc || !selectedDocId) return;
    if (!MUTABLE_COLLECTIONS.has(activeCollection)) {
      onNotify('Append-Only Collection', `${activeCollection} records are immutable audit logs.`, 'warning');
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      const candidate = JSON.parse(editorJson);
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        throw new Error('Document JSON must be an object.');
      }
      parsed = candidate as Record<string, unknown>;
    } catch (err) {
      onNotify('Invalid JSON', err instanceof Error ? err.message : 'Unable to parse JSON.', 'error');
      return;
    }

    setSavingDoc(true);
    try {
      if (activeCollection === 'advertiser_accounts' && !isSuperAdmin) {
        const patch: Partial<AdvertiserAccount> = {};
        for (const key of OWNER_ACCOUNT_PATCH_KEYS) {
          if (key in parsed) {
            (patch as Record<string, unknown>)[key] = parsed[key];
          }
        }
        await onUpdateAccount(selectedDocId, patch);
      } else if (activeCollection === 'users') {
        if (!isSuperAdmin) {
          await onGenericUpdateDoc('users', selectedDocId, {
            displayName: String(parsed.displayName || '').slice(0, 120),
            ...(typeof parsed.email === 'string' ? { email: parsed.email.slice(0, 160) } : {}),
          });
        } else {
          const { uid: _uid, id: _i, createdAt: _c, updatedAt: _u, ...userPatch } = parsed;
          await onGenericUpdateDoc('users', selectedDocId, userPatch);
        }
      } else {
        const { createdAt: _c, updatedAt: _u, id: _i, ...rest } = parsed;
        const patch = isSuperAdmin ? rest : (({ ownerId: _o, ...allowed }) => allowed)(rest);
        await onGenericUpdateDoc(activeCollection, selectedDocId, patch);
      }
      onNotify('Document Updated', `Saved changes to ${activeCollection}/${selectedDocId}.`, 'success');
    } catch (err) {
      onNotify('Firestore Update Failed', err instanceof Error ? err.message : 'Permission or validation error.', 'error');
    } finally {
      setSavingDoc(false);
    }
  };

  const buildCollectionStarterJson = (col: CollectionKey): string => {
    const firstAcc = collections.advertiser_accounts[0];
    const sampleAccountId = firstAcc?.id || 'REPLACE_WITH_ACCOUNT_ID';
    const sampleAccountCode = firstAcc?.accountCode || 'MP-PROD-001';
    const env: EnvironmentMode = envFilter === 'production' ? 'production' : 'demo_sandbox';
    const templates: Record<CollectionKey, Record<string, unknown>> = {
      advertiser_accounts: {
        ownerId: userUid,
        accountCode: 'MP-PROD-101',
        advertiserName: 'Sample Studio',
        businessIdentifier: 'AUTH-NY-101',
        email: 'operator@example.com',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED_MANUAL',
        availabilityStatus: 'AVAILABLE',
        primaryState: 'NY',
        primaryCity: 'New York City',
        targetZip: '10001',
        tokenBalance: getVariedStarterTokenBalance(0),
        environment: env,
        notes: '',
      },
      advertisements: {
        ownerId: userUid,
        title: 'New Verified Campaign Listing',
        category: 'WOMEN SEEK MEN',
        description: 'Authorized advertisement copy prepared in Backend Console for consenting adults.',
        accountId: sampleAccountId,
        accountCode: sampleAccountCode,
        targetState: 'NY',
        targetCity: 'New York City',
        targetZip: '10001',
        imageUrls: [],
        status: 'DRAFT',
        publishMode: 'MANUAL_HANDOFF',
        environment: env,
      },
      verification_records: {
        ownerId: userUid,
        accountId: sampleAccountId,
        accountCode: sampleAccountCode,
        verificationType: 'IDENTITY',
        providerName: 'Internal Compliance Review',
        ageConfirmed18Plus: true,
        isDemoSimulated: env === 'demo_sandbox',
        status: 'PENDING',
        environment: env,
      },
      automation_tasks: {
        ownerId: userUid,
        name: 'Scheduled Account Sync',
        taskType: 'ACCOUNT_SYNC',
        targetId: sampleAccountId,
        status: 'QUEUED',
        retryCount: 0,
        maxRetries: 3,
        requiresManualApproval: false,
        environment: env,
      },
      integration_credentials: {
        ownerId: userUid,
        label: 'Operator API Metadata',
        tokenKind: 'INTERNAL_APP_TOKEN',
        provider: 'MEGAMANAGER_INTERNAL',
        tokenPrefix: 'mm_int_00',
        tokenHash: '0'.repeat(64),
        status: 'ACTIVE',
        health: 'HEALTHY',
        scopes: ['accounts:read'],
        expiresAt: new Date(Date.now() + 90 * 86400000).toISOString(),
      },
      email_connections: {
        ownerId: userUid,
        email: userEmail || 'operator@example.com',
        provider: 'google_gmail_oauth',
        connectionHealth: 'HEALTHY',
        verificationStatus: 'CONFIRMED',
        confirmationMessageCount: 0,
        environment: env,
      },
      advertisement_locations: {
        ownerId: userUid,
        campaignName: 'Manhattan Campaign',
        adId: collections.advertisements[0]?.id || 'AD-001',
        accountId: sampleAccountId,
        stateCode: 'NY',
        stateName: 'New York',
        city: 'New York City',
        zipCode: '10001',
        lat: 40.7128,
        lng: -74.006,
        status: 'ACTIVE',
        environment: env,
      },
      advertisement_templates: {
        ownerId: userUid,
        name: 'Standard US Metro Template',
        category: 'WOMEN SEEK MEN',
        titleTemplate: 'Verified Listing in {{city}}',
        descriptionTemplate: 'Professional verified advertiser profile serving {{city}}, {{state}}.',
        defaultState: 'NY',
        defaultCity: 'New York City',
      },
      approval_requests: {
        ownerId: userUid,
        requestType: 'PUBLISH_AD',
        targetId: collections.advertisements[0]?.id || sampleAccountId,
        targetTitle: 'Approval Request from Backend Console',
        accountCode: sampleAccountCode,
        requestedByEmail: userEmail || 'operator@example.com',
        status: 'PENDING',
        environment: env,
      },
      notifications: {
        ownerId: userUid,
        title: 'Backend Notice',
        message: 'Created by app owner in Backend & Database Console.',
        severity: 'info',
        read: false,
      },
      audit_logs: {
        ownerId: userUid,
        actorUid: userUid,
        actorEmail: userEmail || 'operator@example.com',
        action: 'MANUAL_AUDIT_ENTRY',
        resourceType: 'system',
        resourceId: 'backend_console',
        summary: 'Manual audit entry recorded from Backend Console.',
      },
      automation_logs: {
        ownerId: userUid,
        taskId: collections.automation_tasks[0]?.id || 'TASK-001',
        taskName: 'Manual Backend Task Log',
        taskType: 'ACCOUNT_SYNC',
        level: 'INFO',
        message: 'Log entry written from Backend Console.',
        environment: env,
      },
      users: {
        uid: 'NEW_USER_UID',
        email: 'operator@example.com',
        displayName: 'New Operator',
        role: 'admin',
        status: 'ACTIVE',
      },
    };
    return JSON.stringify(templates[col], null, 2);
  };

  const handleOpenCreateDoc = () => {
    if (activeCollection === 'advertiser_accounts') {
      setShowCreateAccount(true);
      return;
    }
    setCreateDocJson(buildCollectionStarterJson(activeCollection));
    setShowCreateDoc(true);
  };

  const handleCreateGenericDoc = async () => {
    if (!onGenericCreateDoc) return;
    let parsed: Record<string, unknown>;
    try {
      const candidate = JSON.parse(createDocJson);
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
        throw new Error('Document JSON must be an object.');
      }
      parsed = candidate as Record<string, unknown>;
    } catch (err) {
      onNotify('Invalid JSON', err instanceof Error ? err.message : 'Unable to parse JSON.', 'error');
      return;
    }

    setCreatingDoc(true);
    try {
      const createdId = await onGenericCreateDoc(activeCollection, parsed);
      setShowCreateDoc(false);
      setSelectedDocId(createdId);
      onNotify('Document Created', `Written to ${activeCollection}/${createdId}.`, 'success');
    } catch (err) {
      onNotify('Create Document Failed', err instanceof Error ? err.message : 'Permission or validation error.', 'error');
    } finally {
      setCreatingDoc(false);
    }
  };

  const handleCreateNewAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingAccount(true);
    try {
      const parsedTokens = newAccTokens.trim() === '' ? undefined : Number(newAccTokens);
      if (parsedTokens !== undefined && (!Number.isFinite(parsedTokens) || parsedTokens < 0 || parsedTokens > 1000000)) {
        throw new Error('Token balance must be between 0 and 1,000,000.');
      }
      const createdId = await onCreateAccount({
        accountCode: newAccCode.trim(),
        advertiserName: newAccName.trim(),
        businessIdentifier: newAccBiz.trim(),
        email: newAccEmail.trim(),
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED_MANUAL',
        availabilityStatus: 'AVAILABLE',
        primaryState: newAccState,
        primaryCity: newAccCity,
        targetZip: newAccZip.trim(),
        environment: newAccEnv,
        tokenBalance: parsedTokens,
        profileTokenPrefix: `mm_int_${newAccCode.trim().toLowerCase().slice(0, 12)}`,
        notes: newAccNotes.trim(),
      });
      onNotify('Account Written to Firestore', `Created advertiser_accounts/${createdId}.`, 'success');
      setShowCreateAccount(false);
      setNewAccCode('');
      setNewAccName('');
      setNewAccBiz('');
      setNewAccEmail('');
      setNewAccNotes('');
      setNewAccTokens(String(getVariedStarterTokenBalance(Math.floor(Math.random() * 100))));
    } catch (err) {
      onNotify('Create Account Failed', err instanceof Error ? err.message : 'Unable to write document.', 'error');
    } finally {
      setCreatingAccount(false);
    }
  };

  const handleImportCsv = async () => {
    const parsed = parseAccountsCsv(csvInput);
    if (parsed.errors.length > 0) {
      onNotify('CSV Validation Rejected', parsed.errors[0], 'error');
      return;
    }
    setImportingCsv(true);
    let created = 0;
    let failed = 0;
    for (const row of parsed.validRows) {
      try {
        await onCreateAccount({
          accountCode: row.accountCode,
          advertiserName: row.advertiserName,
          businessIdentifier: row.businessIdentifier,
          email: row.email,
          status: row.status,
          verificationStatus: 'PENDING_CONFIRMATION',
          availabilityStatus: 'AVAILABLE',
          primaryState: row.primaryState,
          primaryCity: row.primaryCity,
          targetZip: row.targetZip,
          tokenBalance: row.tokenBalance,
          environment: envFilter === 'production' ? 'production' : 'demo_sandbox',
          notes: row.notes || '',
        });
        created += 1;
      } catch {
        failed += 1;
      }
    }
    setImportingCsv(false);
    setShowCsvImport(false);
    onNotify(
      failed > 0 ? 'CSV Import Partially Completed' : 'CSV Import Complete',
      `Inserted ${created} account(s) into Firestore${failed > 0 ? `, ${failed} skipped` : ''}.`,
      failed > 0 ? 'warning' : 'success'
    );
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      if (pendingDelete.collection === 'advertiser_accounts') {
        await onDeleteAccount(pendingDelete.id, pendingDelete.label);
      } else {
        await onGenericDeleteDoc(pendingDelete.collection, pendingDelete.id);
      }
      if (selectedDocId === pendingDelete.id) {
        setSelectedDocId(null);
        setEditorJson('');
      }
      onNotify('Document Deleted', `Removed ${pendingDelete.collection}/${pendingDelete.id}.`, 'success');
      setPendingDelete(null);
    } catch (err) {
      onNotify('Delete Failed', err instanceof Error ? err.message : 'Unable to delete document.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  // Backend Endpoint Runner Logic
  const activeEndpoint = useMemo(
    () => BACKEND_ENDPOINTS.find((e) => e.id === selectedEndpointId) || BACKEND_ENDPOINTS[0],
    [selectedEndpointId]
  );

  const handleSelectEndpoint = (ep: BackendEndpointDef) => {
    setSelectedEndpointId(ep.id);
    setRequestBodyText(ep.defaultBody ? JSON.stringify(ep.defaultBody, null, 2) : '{}');
    setQueryParam(ep.defaultQuery || '');
    setAttachGoogleToken(Boolean(ep.includeGoogleToken));
    setApiResponse(null);
  };

  const resolvedEndpointPath = useMemo(() => {
    let p = activeEndpoint.path;
    if (activeEndpoint.hasCategoryParam) {
      p = p.replace(':category', categoryParam);
    }
    if (activeEndpoint.hasQueryParam && queryParam.trim()) {
      p = `${p}?${queryParam.trim().replace(/^\?/, '')}`;
    }
    return p;
  }, [activeEndpoint, categoryParam, queryParam]);

  const handleExecuteEndpoint = async () => {
    setRunningApi(true);
    const start = performance.now();
    try {
      let bodyStr: string | undefined;
      if (activeEndpoint.method === 'POST') {
        JSON.parse(requestBodyText || '{}');
        bodyStr = requestBodyText || '{}';
      }

      if (activeEndpoint.path === '/api/health') {
        const res = await fetch('/api/health');
        const data = await res.json();
        setApiResponse({
          httpStatus: res.status,
          durationMs: Math.round(performance.now() - start),
          data,
        });
      } else {
        const result = await apiFetchRaw(resolvedEndpointPath, {
          method: activeEndpoint.method,
          body: bodyStr,
          includeGoogleAccessToken: attachGoogleToken,
          googleAccessToken,
        });
        setApiResponse({
          httpStatus: result.httpStatus,
          durationMs: Math.round(performance.now() - start),
          data: result.data,
        });
      }
    } catch (err) {
      setApiResponse({
        httpStatus: 0,
        durationMs: Math.round(performance.now() - start),
        data: { error: err instanceof Error ? err.message : 'Request failed' },
      });
    } finally {
      setRunningApi(false);
    }
  };

  const toggleCurlLiveToken = async () => {
    if (!includeRealTokenInCurl) {
      try {
        const tok = await auth.currentUser?.getIdToken();
        setLiveTokenPreview(tok || null);
        setIncludeRealTokenInCurl(true);
      } catch {
        onNotify('Token Error', 'Unable to retrieve Firebase ID token.', 'error');
      }
    } else {
      setIncludeRealTokenInCurl(false);
      setLiveTokenPreview(null);
    }
  };

  const curlCommand = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
    const tokenVal = includeRealTokenInCurl && liveTokenPreview ? liveTokenPreview : '$FIREBASE_ID_TOKEN';
    const lines = [`curl -X ${activeEndpoint.method} "${origin}${resolvedEndpointPath}"`];
    if (activeEndpoint.path !== '/api/health') {
      lines.push(`  -H "Authorization: Bearer ${tokenVal}"`);
    }
    if (activeEndpoint.method === 'POST') {
      lines.push(`  -H "Content-Type: application/json"`);
      const compactBody = (() => {
        try {
          return JSON.stringify(JSON.parse(requestBodyText || '{}'));
        } catch {
          return requestBodyText || '{}';
        }
      })();
      lines.push(`  -d '${compactBody.replace(/'/g, `'\\''`)}'`);
    }
    return lines.join(' \\\n');
  }, [activeEndpoint, resolvedEndpointPath, requestBodyText, includeRealTokenInCurl, liveTokenPreview]);

  const sampleAccountsJson = useMemo(() => JSON.stringify(SAMPLE_ACCOUNT_RECORDS, null, 2), []);
  const sampleAccountsCsv = useMemo(
    () =>
      exportAccountsToCsv(
        SAMPLE_ACCOUNT_RECORDS.map((r) => ({
          ...r,
          ownerId: userUid,
          environment: 'demo_sandbox',
        }))
      ),
    [userUid]
  );

  const handleFetchLiveSamplesFromBackend = async () => {
    try {
      const res = await apiFetchRaw('/api/accounts/samples');
      setLiveSampleJson(JSON.stringify(res.data, null, 2));
      setSampleViewMode('json');
      onNotify('Backend Samples Loaded', 'Fetched 10 sample accounts from GET /api/accounts/samples.', 'success');
    } catch (err) {
      onNotify('Backend Fetch Error', err instanceof Error ? err.message : 'Request failed.', 'error');
    }
  };

  const stateCities = useMemo(() => getCitiesByState(newAccState), [newAccState]);

  return (
    <div className={embedded ? 'space-y-5 text-slate-900 dark:text-slate-100' : 'min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col'}>
      {embedded ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
          <nav
            className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto"
            aria-label="Backend and database views"
          >
            {(
              [
                { id: 'database', label: 'Database (Firestore)', icon: Database },
                { id: 'backend', label: 'Backend API (/api/*)', icon: Server },
                { id: 'samples', label: '10 Sample Accounts', icon: Users },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-slate-500 dark:text-slate-400">
              DB: <strong className={DISPLAY_COLORS.location}>{FIRESTORE_DATABASE_ID}</strong>
            </span>
            <button
              type="button"
              onClick={() => void handleCopyAuthToken()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              {copiedKey === 'bearer-token' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <KeyRound className="w-3.5 h-3.5" />}
              <span>Copy Bearer Token</span>
            </button>
            <a
              href={firestoreConsoleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <span>Open Firestore Console</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      ) : (
        <>
          <header className="h-14 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-6 min-w-0">
              <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
                MegaManager
              </span>

              <nav
                className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto"
                aria-label="Backend and database views"
              >
                {(
                  [
                    { id: 'database', label: 'Database (Firestore)', icon: Database },
                    { id: 'backend', label: 'Backend API (/api/*)', icon: Server },
                    { id: 'samples', label: '10 Sample Accounts', icon: Users },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isActive
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {onChangeEnvFilter && (
                <div
                  className="hidden xl:flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg"
                  role="group"
                  aria-label="Environment scope filter"
                >
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'demo_sandbox', label: 'Demo' },
                      { id: 'production', label: 'Prod' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeEnvFilter(opt.id)}
                      className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        envFilter === opt.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                </button>
              )}

              <div className="hidden md:flex items-center gap-2 text-xs border-l border-slate-200 dark:border-slate-800 pl-3">
                <span className={`truncate max-w-[160px] ${DISPLAY_COLORS.email}`}>{userEmail}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className={DISPLAY_COLORS.action}>{userRole}</span>
              </div>

              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              )}
            </div>
          </header>

          <div className="bg-slate-100/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800 px-4 lg:px-6 py-2.5">
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono">
                <span className="text-slate-500 dark:text-slate-400">
                  Project: <strong className={DISPLAY_COLORS.code}>{firebaseConfig.projectId}</strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <span className="text-slate-500 dark:text-slate-400">
                  Firestore DB:{' '}
                  <strong className={DISPLAY_COLORS.location}>{FIRESTORE_DATABASE_ID}</strong>
                </span>
                <span className="text-slate-300 dark:text-slate-700">|</span>
                <span className="text-slate-500 dark:text-slate-400">
                  UID: <strong className={DISPLAY_COLORS.name}>{userUid}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyAuthToken()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                >
                  {copiedKey === 'bearer-token' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <KeyRound className="w-3.5 h-3.5" />}
                  <span>Copy Bearer Token</span>
                </button>
                <a
                  href={firestoreConsoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <span>Open Firestore Console</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Main Operator Console Body */}
      <div className={embedded ? 'w-full' : 'flex-1 max-w-[1440px] w-full mx-auto p-4 lg:p-6'}>
        {activeTab === 'database' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Collection List */}
            <aside className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-3">
              <div className="px-2 pt-1 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Firestore Collections
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {collectionEntries.length}
                </span>
              </div>

              <div className="space-y-0.5 max-h-[420px] overflow-y-auto">
                {collectionEntries.map((col) => {
                  const selected = activeCollection === col.key;
                  return (
                    <button
                      key={col.key}
                      type="button"
                      onClick={() => {
                        setActiveCollection(col.key);
                        setSelectedDocId(null);
                        setEditorJson('');
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                        selected
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <span className="truncate">{col.label}</span>
                      <span className="tabular-nums text-[11px] opacity-75">{col.count}</span>
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void onSeedDemo()}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${seeding ? 'animate-spin' : ''}`} />
                  <span>{seeding ? 'Writing Samples...' : 'Load 10 Sample Accounts'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCsvImport(true)}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Accounts CSV</span>
                </button>
              </div>
            </aside>

            {/* Center & Right: Collection Documents + Document JSON Editor */}
            <section className="lg:col-span-9 space-y-4">
              {/* Toolbar */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={dbSearch}
                    onChange={(e) => setDbSearch(e.target.value)}
                    placeholder={`Filter ${activeCollection} documents...`}
                    className="w-full bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setDbViewMode('table')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                        dbViewMode === 'table'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      <span>Rows</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDbViewMode('json')}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                        dbViewMode === 'json'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Raw JSON</span>
                    </button>
                  </div>

                  {onGenericCreateDoc && (
                    <button
                      type="button"
                      onClick={handleOpenCreateDoc}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-medium hover:opacity-90 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{activeCollection === 'advertiser_accounts' ? 'New Account' : 'New Document'}</span>
                    </button>
                  )}

                  {activeCollection === 'advertiser_accounts' && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          'advertiser_accounts.csv',
                          exportAccountsToCsv(collections.advertiser_accounts),
                          'text/csv'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>CSV</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        `${activeCollection}.json`,
                        JSON.stringify(activeDocs.map(serializeFirestoreValue), null, 2),
                        'application/json'
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>JSON</span>
                  </button>
                </div>
              </div>

              {/* Documents + Selected Document Inspector Grid */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                <div
                  className={`${
                    selectedDoc ? 'xl:col-span-7' : 'xl:col-span-12'
                  } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
                >
                  {activeDocs.length === 0 ? (
                    <div className="p-8 text-center space-y-3">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        No documents found in <span className="font-mono">{activeCollection}</span>.
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Use "Load 10 Sample Accounts" or create a new record directly to populate Firestore.
                      </p>
                    </div>
                  ) : dbViewMode === 'json' ? (
                    <pre className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[580px] overflow-y-auto leading-relaxed">
                      {JSON.stringify(activeDocs.map(serializeFirestoreValue), null, 2)}
                    </pre>
                  ) : (
                    <div className="overflow-x-auto max-h-[580px] overflow-y-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 sticky top-0">
                          <tr>
                            <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Doc ID / Code</th>
                            <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Primary Fields</th>
                            <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">State / Scope</th>
                            <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400 text-right">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {activeDocs.map((item) => {
                            const docId = String(item.id || item.uid || '');
                            const isSelected = selectedDocId === docId;
                            const nameText = String(
                              item.advertiserName ||
                                item.displayName ||
                                item.title ||
                                item.name ||
                                item.label ||
                                item.campaignName ||
                                item.action ||
                                docId
                            );
                            const codeText = String(item.accountCode || item.businessIdentifier || item.providerRefId || docId);
                            const emailText = String(item.email || item.actorEmail || item.requestedByEmail || '');
                            const locText =
                              item.primaryCity && item.primaryState
                                ? `${item.primaryCity}, ${item.primaryState} ${item.targetZip || ''}`
                                : item.targetCity && item.targetState
                                ? `${item.targetCity}, ${item.targetState}`
                                : item.city && item.stateCode
                                ? `${item.city}, ${item.stateCode}`
                                : '';
                            const statusVal = String(item.status || item.level || '');

                            return (
                              <tr
                                key={docId}
                                onClick={() => handleSelectDoc(item)}
                                className={`cursor-pointer transition-colors ${
                                  isSelected
                                    ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <td className="px-4 py-3 align-top">
                                  <div className={DISPLAY_COLORS.code}>{codeText}</div>
                                  <div className="text-[11px] font-mono text-slate-400 truncate max-w-[160px]">
                                    {docId}
                                  </div>
                                </td>
                                <td className="px-4 py-3 align-top space-y-0.5">
                                  <div className={DISPLAY_COLORS.name}>{nameText}</div>
                                  {emailText && <div className={DISPLAY_COLORS.email}>{emailText}</div>}
                                  {locText && <div className={DISPLAY_COLORS.location}>{locText}</div>}
                                  {typeof item.tokenBalance === 'number' && (
                                    <div className="pt-0.5">
                                      <TokensBadge balance={item.tokenBalance} />
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 align-top space-y-1">
                                  {statusVal && <StatusLabel status={statusVal} />}
                                  {Boolean(item.environment) && (
                                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                      {String(item.environment)}
                                    </div>
                                  )}
                                </td>
                                <td
                                  className="px-4 py-3 align-top text-right whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleSelectDoc(item)}
                                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 mr-1.5 cursor-pointer"
                                  >
                                    Inspect
                                  </button>
                                  {MUTABLE_COLLECTIONS.has(activeCollection) &&
                                    (activeCollection !== 'users' || (isSuperAdmin && docId !== userUid)) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPendingDelete({
                                          collection: activeCollection,
                                          id: docId,
                                          label: codeText,
                                        })
                                      }
                                      className="p-1 rounded border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                      aria-label={`Delete ${docId}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Selected Document JSON Editor */}
                {selectedDoc && (
                  <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          Document Inspector
                        </p>
                        <p className={`text-[11px] truncate ${DISPLAY_COLORS.code}`}>
                          {activeCollection}/{selectedDocId}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              'doc-json',
                              JSON.stringify(serializeFirestoreValue(selectedDoc), null, 2),
                              'Document JSON Copied'
                            )
                          }
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          title="Copy document JSON"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDocId(null);
                            setEditorJson('');
                          }}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          aria-label="Close document inspector"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <textarea
                      value={editorJson}
                      onChange={(e) => setEditorJson(e.target.value)}
                      readOnly={!MUTABLE_COLLECTIONS.has(activeCollection)}
                      rows={18}
                      spellCheck={false}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />

                    {MUTABLE_COLLECTIONS.has(activeCollection) ? (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isSuperAdmin ? 'Owner Full-Access Mode · All fields editable' : 'Validates against Firestore security rules on save.'}
                        </span>
                        <button
                          type="button"
                          disabled={savingDoc}
                          onClick={() => void handleSaveDocChanges()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{savingDoc ? 'Saving...' : 'Save to Firestore'}</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Audit and automation logs are immutable append-only records.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'backend' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Endpoint Catalog */}
            <aside className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 space-y-2 max-h-[700px] overflow-y-auto">
              <div className="px-2 pt-1 flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Express Backend Endpoints
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  {BACKEND_ENDPOINTS.length}
                </span>
              </div>

              <div className="space-y-1">
                {BACKEND_ENDPOINTS.map((ep) => {
                  const isSelected = ep.id === activeEndpoint.id;
                  return (
                    <button
                      key={ep.id}
                      type="button"
                      onClick={() => handleSelectEndpoint(ep)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-center gap-2 cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                          : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                          ep.method === 'GET'
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                            : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {ep.method}
                      </span>
                      <span className="text-xs font-mono truncate">{ep.path}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* Endpoint Request & Response Workbench */}
            <section className="lg:col-span-8 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 font-mono text-sm">
                      <span className={DISPLAY_COLORS.action}>{activeEndpoint.method}</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {resolvedEndpointPath}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{activeEndpoint.description}</p>
                  </div>

                  <button
                    type="button"
                    disabled={runningApi}
                    onClick={() => void handleExecuteEndpoint()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors disabled:opacity-60 cursor-pointer shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{runningApi ? 'Executing...' : 'Send Request'}</span>
                  </button>
                </div>

                {activeEndpoint.hasCategoryParam && (
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="font-medium text-slate-600 dark:text-slate-300">:category</label>
                    <select
                      value={categoryParam}
                      onChange={(e) =>
                        setCategoryParam(e.target.value as 'SMS_OTP' | 'AGE_VERIFICATION' | 'IDENTITY' | 'KYC')
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 font-mono text-xs"
                    >
                      <option value="SMS_OTP">SMS_OTP</option>
                      <option value="AGE_VERIFICATION">AGE_VERIFICATION</option>
                      <option value="IDENTITY">IDENTITY</option>
                      <option value="KYC">KYC</option>
                    </select>
                  </div>
                )}

                {activeEndpoint.hasQueryParam && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Query String</label>
                    <input
                      type="text"
                      value={queryParam}
                      onChange={(e) => setQueryParam(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                )}

                {activeEndpoint.includeGoogleToken && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={attachGoogleToken}
                        onChange={(e) => setAttachGoogleToken(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>
                        Include connected Google OAuth token (
                        {googleAccessToken ? 'active' : 'not authorized yet'})
                      </span>
                    </label>
                    {!googleAccessToken && onAuthorizeGmail && (
                      <button
                        type="button"
                        onClick={() => {
                          void onAuthorizeGmail()
                            .then((email) => {
                              if (email) {
                                onNotify('Gmail Connected', `Authorized Gmail OAuth session for ${email}.`, 'success');
                              }
                            })
                            .catch((err) => {
                              onNotify(
                                'Gmail Authorization Failed',
                                err instanceof Error ? err.message : 'Unable to authorize Gmail.',
                                'error'
                              );
                            });
                        }}
                        className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                      >
                        Authorize Gmail
                      </button>
                    )}
                  </div>
                )}

                {activeEndpoint.method === 'POST' && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Request JSON Payload
                    </label>
                    <textarea
                      value={requestBodyText}
                      onChange={(e) => setRequestBodyText(e.target.value)}
                      rows={8}
                      spellCheck={false}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                )}

                {/* cURL Generator */}
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>cURL Command</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void toggleCurlLiveToken()}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {includeRealTokenInCurl ? 'Mask Bearer Token' : 'Embed Live Bearer Token'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyText('curl', curlCommand, 'cURL Command Copied')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copy cURL</span>
                      </button>
                    </div>
                  </div>
                  <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto leading-relaxed">
                    {curlCommand}
                  </pre>
                </div>
              </div>

              {/* Response Panel */}
              {apiResponse && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span
                        className={`font-semibold ${
                          apiResponse.httpStatus >= 200 && apiResponse.httpStatus < 300
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        HTTP {apiResponse.httpStatus || 'ERR'}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        {apiResponse.durationMs} ms
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          'api-resp',
                          JSON.stringify(apiResponse.data, null, 2),
                          'Response JSON Copied'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Response</span>
                    </button>
                  </div>
                  <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[380px] overflow-y-auto">
                    {JSON.stringify(apiResponse.data, null, 2)}
                  </pre>
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'samples' && (
          <div className="space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  10 Sample Advertiser Accounts
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ready for direct Firestore seeding (`advertiser_accounts`), JSON/CSV export, or `GET /api/accounts/samples`.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  {(['table', 'json', 'csv'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSampleViewMode(m)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium uppercase cursor-pointer ${
                        sampleViewMode === m
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => void handleFetchLiveSamplesFromBackend()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Server className="w-3.5 h-3.5" />
                  <span>Fetch from API</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'samples-json',
                      sampleViewMode === 'csv' ? sampleAccountsCsv : liveSampleJson || sampleAccountsJson,
                      '10 Sample Accounts Copied'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy {sampleViewMode === 'csv' ? 'CSV' : 'JSON'}</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      sampleViewMode === 'csv' ? 'sample-10-accounts.csv' : 'sample-10-accounts.json',
                      sampleViewMode === 'csv' ? sampleAccountsCsv : sampleAccountsJson,
                      sampleViewMode === 'csv' ? 'text/csv' : 'application/json'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>

                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => void onSeedDemo()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{seeding ? 'Writing...' : 'Write 10 to Firestore'}</span>
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {sampleViewMode === 'table' && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Account ID</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Name &amp; Business ID</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Email</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">US Market</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Tokens</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Status</th>
                        <th className="px-4 py-2.5 font-semibold text-slate-500 dark:text-slate-400">Verification</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {SAMPLE_ACCOUNT_RECORDS.map((acc) => (
                        <tr key={acc.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={DISPLAY_COLORS.code}>{acc.accountCode}</span>
                          </td>
                          <td className="px-4 py-3">
                            <div className={DISPLAY_COLORS.name}>{acc.advertiserName}</div>
                            <div className={`text-[11px] ${DISPLAY_COLORS.code}`}>{acc.businessIdentifier}</div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={DISPLAY_COLORS.email}>{acc.email}</span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={DISPLAY_COLORS.location}>
                              {acc.primaryCity}, {acc.primaryState} {acc.targetZip}
                            </span>
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <TokensBadge balance={acc.tokenBalance} />
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusLabel status={acc.status} />
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <StatusLabel status={acc.verificationStatus} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {sampleViewMode === 'json' && (
                <pre className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[600px] overflow-y-auto leading-relaxed">
                  {liveSampleJson || sampleAccountsJson}
                </pre>
              )}

              {sampleViewMode === 'csv' && (
                <pre className="p-4 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-[600px] overflow-y-auto leading-relaxed">
                  {sampleAccountsCsv}
                </pre>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Create New Account Modal */}
      {showCreateAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Write New Record to `advertiser_accounts`</h3>
              <button
                type="button"
                onClick={() => setShowCreateAccount(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateNewAccount} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Account ID</label>
                  <input
                    required
                    minLength={3}
                    maxLength={40}
                    pattern="[a-zA-Z0-9_-]+"
                    value={newAccCode}
                    onChange={(e) => setNewAccCode(e.target.value)}
                    placeholder="MP-PROD-101"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Business Identifier</label>
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    value={newAccBiz}
                    onChange={(e) => setNewAccBiz(e.target.value)}
                    placeholder="AUTH-NY-201"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Advertiser Name</label>
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    value={newAccName}
                    onChange={(e) => setNewAccName(e.target.value)}
                    placeholder="Aria Vance Studio"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Email</label>
                  <input
                    required
                    type="email"
                    minLength={5}
                    maxLength={160}
                    value={newAccEmail}
                    onChange={(e) => setNewAccEmail(e.target.value)}
                    placeholder="aria@example.com"
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium mb-1">State</label>
                  <select
                    value={newAccState}
                    onChange={(e) => {
                      const st = e.target.value;
                      setNewAccState(st);
                      const firstCity = getCitiesByState(st)[0];
                      if (firstCity) {
                        setNewAccCity(firstCity.name);
                        setNewAccZip(firstCity.zipCodes[0] || '10001');
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                  >
                    {US_STATES.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">City</label>
                  <select
                    value={newAccCity}
                    onChange={(e) => {
                      const cityName = e.target.value;
                      setNewAccCity(cityName);
                      const matched = stateCities.find((c) => c.name === cityName);
                      if (matched) setNewAccZip(matched.zipCodes[0] || '10001');
                    }}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                  >
                    {stateCities.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">ZIP</label>
                  <input
                    required
                    minLength={5}
                    maxLength={10}
                    value={newAccZip}
                    onChange={(e) => setNewAccZip(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Token Balance</label>
                  <input
                    type="number"
                    min={0}
                    max={1000000}
                    value={newAccTokens}
                    onChange={(e) => setNewAccTokens(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">Environment</label>
                  <select
                    value={newAccEnv}
                    onChange={(e) => setNewAccEnv(e.target.value as EnvironmentMode)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2"
                  >
                    <option value="demo_sandbox">demo_sandbox</option>
                    <option value="production">production</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium mb-1">Notes</label>
                <input
                  maxLength={1000}
                  value={newAccNotes}
                  onChange={(e) => setNewAccNotes(e.target.value)}
                  placeholder="Optional operator note..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateAccount(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingAccount}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium disabled:opacity-60 cursor-pointer"
                >
                  {creatingAccount ? 'Writing...' : 'Create Document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {showCsvImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">Import Accounts CSV into Firestore</h3>
              <button
                type="button"
                onClick={() => setShowCsvImport(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              value={csvInput}
              onChange={(e) => setCsvInput(e.target.value)}
              rows={8}
              spellCheck={false}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono"
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowCsvImport(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingCsv}
                onClick={() => void handleImportCsv()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium disabled:opacity-60 cursor-pointer"
              >
                {importingCsv ? 'Importing...' : 'Write CSV Rows to Firestore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreateDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold">
                Create Document in <span className="font-mono">{activeCollection}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateDoc(false)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Edit the JSON payload below and click Write to Firestore. Server timestamps are attached automatically.
            </p>
            <textarea
              value={createDocJson}
              onChange={(e) => setCreateDocJson(e.target.value)}
              rows={14}
              spellCheck={false}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <div className="flex justify-end gap-2 text-xs">
              <button
                type="button"
                onClick={() => setShowCreateDoc(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={creatingDoc}
                onClick={() => void handleCreateGenericDoc()}
                className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-medium disabled:opacity-60 cursor-pointer"
              >
                {creatingDoc ? 'Writing...' : 'Write to Firestore'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Delete Firestore Document?"
        description={
          pendingDelete
            ? `Permanently delete ${pendingDelete.collection}/${pendingDelete.id} (${pendingDelete.label}) from Firestore?`
            : ''
        }
        confirmLabel="Delete Document"
        destructive
        busy={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
