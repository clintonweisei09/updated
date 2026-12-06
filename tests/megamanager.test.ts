import { describe, expect, it } from 'vitest';
import {
  checkComplianceRules,
  computeRetryBackoffMs,
  evaluateTaskCompliance,
  generateInternalToken,
  verifyInternalToken,
} from '../src/server/services.ts';
import {
  buildStarterWomenSeekMenAd,
  exportAccountsToCsv,
  exportVerificationsToCsv,
  filterByEnvironment,
  getVariedStarterTokenBalance,
  hasCompletedAgeVerification,
  parseAccountsCsv,
  SAMPLE_ACCOUNTS_CSV,
} from '../src/lib/csvUtils.ts';
import {
  checkOtpRateLimit,
  confirmSmsOtp,
  createAgeSmartSession,
  getVerificationProvidersStatus,
  isSafeProviderHttpsUrl,
  maskPhoneNumber,
  recordOtpRequest,
  requestSmsOtp,
  runDemoVerificationSimulation,
  syncVerificationWithProvider,
  validatePhoneNumber,
  verifyAgeSmartWebhookSignature,
} from '../src/server/verificationService.ts';
import {
  checkIntegrationConnection,
  createDefaultIntegrationRuntime,
  getIntegrationsOverview,
  setIntegrationEnabled,
} from '../src/server/integrationManager.ts';
import { US_STATES, getCitiesByState, getStateByCode } from '../src/data/usLocations.ts';
import { SAMPLE_ACCOUNT_RECORDS } from '../src/data/sampleAccounts.ts';
import { DEMO_ACCOUNT_RECORDS } from '../src/lib/seedDemoData.ts';
import type { AdvertiserAccount, VerificationRecord } from '../src/types/megamanager.ts';
import crypto from 'node:crypto';

describe('Module 12 — MegaManager Unit & Compliance Test Suite', () => {
  it('seeds exactly 10 authorized demonstration records isolated in demo_sandbox', () => {
    expect(DEMO_ACCOUNT_RECORDS).toBe(SAMPLE_ACCOUNT_RECORDS);
    expect(SAMPLE_ACCOUNT_RECORDS).toHaveLength(10);
    const codes = new Set(SAMPLE_ACCOUNT_RECORDS.map((r) => r.accountCode));
    expect(codes.size).toBe(10);
    expect(SAMPLE_ACCOUNT_RECORDS[0].accountCode).toBe('MP-DEMO-001');
    expect(SAMPLE_ACCOUNT_RECORDS[9].accountCode).toBe('MP-DEMO-010');
  });

  it('covers all 50 US states plus District of Columbia for location targeting', () => {
    expect(US_STATES.length).toBe(51);
    expect(getStateByCode('NY')?.name).toBe('New York');
    expect(getStateByCode('DC')?.name).toBe('District of Columbia');
    expect(getCitiesByState('CA').length).toBeGreaterThanOrEqual(3);
  });

  it('validates compliant CSV imports and rejects plaintext password/cookie columns', () => {
    const valid = parseAccountsCsv(SAMPLE_ACCOUNTS_CSV);
    expect(valid.errors).toHaveLength(0);
    expect(valid.validRows).toHaveLength(2);
    expect(valid.validRows[0].accountCode).toBe('MP-PROD-201');

    const unsafeCsv = [
      'accountCode,advertiserName,businessIdentifier,email,password,primaryState,primaryCity,targetZip',
      'MP-BAD-001,Test Studio,BIZ-1,test@example.com,PlaintextSecret123,NY,New York City,10001',
    ].join('\n');
    const rejected = parseAccountsCsv(unsafeCsv);
    expect(rejected.validRows).toHaveLength(0);
    expect(rejected.errors[0]).toContain('Prohibited credential column');
  });

  it('exports CSV records without leaking credential fields', () => {
    const sample: AdvertiserAccount[] = [
      {
        id: 'acc-1',
        ownerId: 'uid-1',
        accountCode: 'MP-TEST-01',
        advertiserName: 'Test Advertiser',
        businessIdentifier: 'AUTH-100',
        email: 'ops@example.com',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED_MANUAL',
        availabilityStatus: 'AVAILABLE',
        primaryState: 'TX',
        primaryCity: 'Austin',
        targetZip: '78701',
        environment: 'production',
      },
    ];
    const csv = exportAccountsToCsv(sample);
    expect(csv).toContain('MP-TEST-01');
    expect(csv.toLowerCase()).not.toContain('password');
    expect(csv.toLowerCase()).not.toContain('cookie');
  });

  it('filters demo_sandbox vs production environments cleanly', () => {
    const mixed = [
      { id: '1', environment: 'demo_sandbox' as const },
      { id: '2', environment: 'production' as const },
    ];
    expect(filterByEnvironment(mixed, 'all')).toHaveLength(2);
    expect(filterByEnvironment(mixed, 'demo_sandbox')).toHaveLength(1);
    expect(filterByEnvironment(mixed, 'production')).toHaveLength(1);
  });

  it('generates SHA-256 hashed internal tokens and verifies them in timing-safe manner', () => {
    const tok = generateInternalToken(60);
    expect(tok.plaintextTokenOnce.startsWith('mm_int_')).toBe(true);
    expect(tok.tokenHash).toHaveLength(64);
    expect(tok.tokenPrefix).toBe(tok.plaintextTokenOnce.slice(0, 14));
    expect(verifyInternalToken(tok.plaintextTokenOnce, tok.tokenHash)).toBe(true);
    expect(verifyInternalToken(`${tok.plaintextTokenOnce}tamper`, tok.tokenHash)).toBe(false);
  });

  it('enforces manual approval checkpoints and exponential backoff in automation engine', () => {
    const gated = evaluateTaskCompliance({
      taskType: 'APPROVAL_DISPATCH',
      requiresManualApproval: true,
      isApproved: false,
      retryCount: 0,
      maxRetries: 3,
    });
    expect(gated.allowed).toBe(false);
    expect(gated.nextStatus).toBe('AWAITING_APPROVAL');

    const verificationSync = evaluateTaskCompliance({
      taskType: 'VERIFICATION_SYNC',
      requiresManualApproval: false,
      isApproved: true,
      retryCount: 0,
      maxRetries: 3,
    });
    expect(verificationSync.allowed).toBe(true);
    expect(verificationSync.nextStatus).toBe('COMPLETED');

    const retryPause = evaluateTaskCompliance({
      taskType: 'ACCOUNT_SYNC',
      requiresManualApproval: false,
      isApproved: true,
      retryCount: 2,
      maxRetries: 3,
      simulateTechnicalError: true,
    });
    expect(retryPause.allowed).toBe(false);
    expect(retryPause.nextStatus).toBe('PAUSED');
    expect(retryPause.backoffMs).toBe(computeRetryBackoffMs(2));

    const maxRetryFail = evaluateTaskCompliance({
      taskType: 'ACCOUNT_SYNC',
      requiresManualApproval: false,
      isApproved: true,
      retryCount: 3,
      maxRetries: 3,
      simulateTechnicalError: true,
    });
    expect(maxRetryFail.nextStatus).toBe('FAILED');
  });

  it('blocks prohibited verification bypass copy in ad compliance checker', () => {
    const unsafe = checkComplianceRules(
      'Fast account setup',
      'We can bypass verification and use a captcha solver for instant posting.'
    );
    expect(unsafe.compliant).toBe(false);
    expect(unsafe.issues.length).toBeGreaterThanOrEqual(2);

    const safe = checkComplianceRules(
      'Midtown Evening Dinner Companion',
      'Verified adult advertiser available in Midtown Manhattan for private social dining.'
    );
    expect(safe.compliant).toBe(true);
  });

  it('validates and masks phone numbers without exposing full numbers in storage', () => {
    const us = validatePhoneNumber('(415) 555-0199');
    expect(us.valid).toBe(true);
    expect(us.e164).toBe('+14155550199');
    expect(us.masked).toBe('***-***-0199');
    expect(maskPhoneNumber('4155550199')).toBe('***-***-0199');

    const bad = validatePhoneNumber('123');
    expect(bad.valid).toBe(false);
  });

  it('treats all external verification credentials as optional (NOT_CONFIGURED / HTTP 200) and supports partial CONFIGURATION_REQUIRED', async () => {
    const emptyOverview = getIntegrationsOverview({}, createDefaultIntegrationRuntime());
    expect(emptyOverview).toHaveLength(4);
    expect(emptyOverview.every((i) => i.connectionStatus === 'NOT_CONFIGURED' && i.configurationStatus === 'NOT_CONFIGURED')).toBe(true);

    const providers = getVerificationProvidersStatus({}, createDefaultIntegrationRuntime());
    expect(providers).toHaveLength(5);
    expect(providers.every((p) => p.status === 'NOT_CONFIGURED' && !p.configured)).toBe(true);

    const partialOverview = getIntegrationsOverview(
      { TWILIO_ACCOUNT_SID: 'AC123' },
      createDefaultIntegrationRuntime()
    );
    const smsPartial = partialOverview.find((i) => i.category === 'SMS_OTP')!;
    expect(smsPartial.configurationStatus).toBe('PARTIAL');
    expect(smsPartial.connectionStatus).toBe('CONFIGURATION_REQUIRED');

    const otpReq = await requestSmsOtp({ phoneRaw: '4155550199', accountCode: 'MP-TEST-01', env: {} });
    expect(otpReq.configured).toBe(false);
    expect(otpReq.status).toBe('NOT_CONFIGURED');
    expect(otpReq.httpStatus).toBe(200);

    const otpConf = await confirmSmsOtp({ phoneRaw: '4155550199', code: '123456', env: {} });
    expect(otpConf.configured).toBe(false);
    expect(otpConf.status).toBe('NOT_CONFIGURED');
    expect(otpConf.httpStatus).toBe(200);

    const ageSmart = await createAgeSmartSession({ accountCode: 'MP-TEST-01', env: {} });
    expect(ageSmart.configured).toBe(false);
    expect(ageSmart.status).toBe('NOT_CONFIGURED');
    expect(ageSmart.httpStatus).toBe(200);
    expect(ageSmart.officialPortalUrl).toBe('https://agesmart.eu');

    const syncRes = await syncVerificationWithProvider({
      verificationType: 'KYC',
      providerRefId: 'KYC-123',
      env: {},
    });
    expect(syncRes.configured).toBe(false);
    expect(syncRes.status).toBe('NOT_CONFIGURED');
    expect(syncRes.httpStatus).toBe(200);
  });

  it('supports admin enable/disable integration controls and non-blocking connection checks', async () => {
    const rt = createDefaultIntegrationRuntime();
    const disabledItem = setIntegrationEnabled('SMS_OTP', false, {}, rt);
    expect(disabledItem.enabled).toBe(false);
    expect(disabledItem.connectionStatus).toBe('DISABLED');

    const otpWhileDisabled = await requestSmsOtp({
      phoneRaw: '4155550199',
      accountCode: 'MP-TEST-01',
      env: {},
      runtimeOverride: rt,
    });
    expect(otpWhileDisabled.disabled).toBe(true);
    expect(otpWhileDisabled.status).toBe('DISABLED');
    expect(otpWhileDisabled.httpStatus).toBe(200);

    const checkedDisabled = await checkIntegrationConnection('SMS_OTP', {}, rt);
    expect(checkedDisabled.lastConnectionCheck).toBeTruthy();
    expect(checkedDisabled.connectionStatus).toBe('DISABLED');

    setIntegrationEnabled('SMS_OTP', true, {}, rt);
    const checkedUnconfigured = await checkIntegrationConnection('SMS_OTP', {}, rt);
    expect(checkedUnconfigured.lastConnectionCheck).toBeTruthy();
    expect(checkedUnconfigured.connectionStatus).toBe('NOT_CONFIGURED');
  });

  it('restricts DEMO ONLY simulated verification results strictly to demo_sandbox and never counts them for production', () => {
    const prodAttempt = runDemoVerificationSimulation({
      environment: 'production',
      verificationType: 'AGESMART_EU',
      accountCode: 'MP-PROD-01',
    });
    expect(prodAttempt.allowed).toBe(false);
    expect(prodAttempt.httpStatus).toBe(400);

    const demoAttempt = runDemoVerificationSimulation({
      environment: 'demo_sandbox',
      verificationType: 'AGESMART_EU',
      accountCode: 'MP-DEMO-001',
      outcome: 'COMPLETED',
    });
    expect(demoAttempt.allowed).toBe(true);
    expect(demoAttempt.isDemoSimulated).toBe(true);
    expect(demoAttempt.demoLabel).toBe('DEMO ONLY');
    expect(demoAttempt.ageConfirmed18Plus).toBe(true);

    const demoRecord: VerificationRecord = {
      id: 'demo-sim-1',
      ownerId: 'u1',
      accountId: 'acc-demo-1',
      accountCode: 'MP-DEMO-001',
      verificationType: 'AGESMART_EU',
      providerName: demoAttempt.providerName,
      providerRefId: demoAttempt.providerRefId,
      ageConfirmed18Plus: true,
      isDemoSimulated: true,
      status: 'COMPLETED',
      expiresAt: '2099-01-01',
      environment: 'demo_sandbox',
    };

    expect(hasCompletedAgeVerification('acc-demo-1', [demoRecord], Date.now(), 'demo_sandbox')).toBe(true);
    expect(hasCompletedAgeVerification('acc-demo-1', [demoRecord], Date.now(), 'production')).toBe(false);
  });

  it('enforces OTP cooldown rate limiting, SSRF HTTPS checks, and AgeSmart webhook HMAC verification', () => {
    const key = `test-rate-${Date.now()}`;
    expect(checkOtpRateLimit(key, 60, 10000).allowed).toBe(true);
    recordOtpRequest(key, 10000);
    const blocked = checkOtpRateLimit(key, 60, 25000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(45);
    expect(checkOtpRateLimit(key, 60, 71000).allowed).toBe(true);

    expect(isSafeProviderHttpsUrl('https://agesmart.eu')).toBe(true);
    expect(isSafeProviderHttpsUrl('http://agesmart.eu')).toBe(false);
    expect(isSafeProviderHttpsUrl('https://127.0.0.1/webhook')).toBe(false);
    expect(isSafeProviderHttpsUrl('https://169.254.169.254/latest')).toBe(false);

    const secret = 'agesmart_test_secret';
    const rawBody = JSON.stringify({ sessionId: 'ASM-1', status: 'COMPLETED' });
    const sig = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    expect(verifyAgeSmartWebhookSignature(rawBody, `sha256=${sig}`, secret)).toBe(true);
    expect(verifyAgeSmartWebhookSignature(rawBody, `sha256=${'0'.repeat(64)}`, secret)).toBe(false);
  });

  it('blocks ad publishing when mandatory 18+ age verification is incomplete or expired and exports verification CSV', () => {
    const records: VerificationRecord[] = [
      {
        id: 'ver-1',
        ownerId: 'u1',
        accountId: 'acc-verified',
        accountCode: 'MP-01',
        verificationType: 'AGESMART_EU',
        providerName: 'AgeSmart.eu',
        providerRefId: 'ASM-1',
        ageConfirmed18Plus: true,
        status: 'COMPLETED',
        expiresAt: '2099-01-01',
        environment: 'production',
      },
      {
        id: 'ver-2',
        ownerId: 'u1',
        accountId: 'acc-expired',
        accountCode: 'MP-02',
        verificationType: 'AGE_18',
        providerName: 'AgeVerifier',
        providerRefId: 'AGE-2',
        ageConfirmed18Plus: true,
        status: 'COMPLETED',
        expiresAt: '2020-01-01',
        environment: 'production',
      },
      {
        id: 'ver-3',
        ownerId: 'u1',
        accountId: 'acc-pending',
        accountCode: 'MP-03',
        verificationType: 'AGE_18',
        providerName: 'AgeVerifier',
        ageConfirmed18Plus: false,
        status: 'PENDING',
        environment: 'production',
      },
    ];

    expect(hasCompletedAgeVerification('acc-verified', records)).toBe(true);
    expect(hasCompletedAgeVerification('acc-expired', records)).toBe(false);
    expect(hasCompletedAgeVerification('acc-pending', records)).toBe(false);
    expect(hasCompletedAgeVerification('acc-none', records)).toBe(false);

    const csv = exportVerificationsToCsv(records);
    expect(csv).toContain('AGESMART_EU');
    expect(csv).toContain('ASM-1');
  });

  it('builds editable starter "WOMEN SEEK MEN" ad payload with valid location & manual handoff status', () => {
    const starter = buildStarterWomenSeekMenAd({
      accountId: 'acct_123',
      accountCode: 'MP-PROD-500',
      advertiserName: 'Aria Studio',
      primaryCity: 'Miami',
      primaryState: 'fl',
      targetZip: '33131',
      environment: 'production',
    });

    expect(starter.category).toBe('WOMEN SEEK MEN');
    expect(starter.accountId).toBe('acct_123');
    expect(starter.accountCode).toBe('MP-PROD-500');
    expect(starter.targetState).toBe('FL');
    expect(starter.targetCity).toBe('Miami');
    expect(starter.targetZip).toBe('33131');
    expect(starter.status).toBe('MANUAL_PUBLISH_REQUIRED');
    expect(starter.publishMode).toBe('MANUAL_HANDOFF');
    expect(starter.title).toContain('Women Seek Men');
  });

  it('assigns varied token balances instead of defaulting every profile to 20 and preserves explicit 0 tokens', () => {
    const demoTokens = DEMO_ACCOUNT_RECORDS.map((r) => r.tokenBalance ?? -1);
    const distinctDemoTokens = new Set(demoTokens);
    expect(distinctDemoTokens.size).toBeGreaterThanOrEqual(8);
    expect(distinctDemoTokens.has(20)).toBe(true);
    expect(distinctDemoTokens.has(23)).toBe(true);
    expect(distinctDemoTokens.has(48)).toBe(true);
    expect(distinctDemoTokens.has(30)).toBe(true);
    expect(distinctDemoTokens.has(100)).toBe(true);

    const starterSamples = new Set([
      getVariedStarterTokenBalance('MP-PROD-A'),
      getVariedStarterTokenBalance('MP-PROD-B'),
      getVariedStarterTokenBalance('MP-PROD-C'),
      getVariedStarterTokenBalance(0),
      getVariedStarterTokenBalance(1),
      getVariedStarterTokenBalance(2),
      getVariedStarterTokenBalance(3),
    ]);
    expect(starterSamples.size).toBeGreaterThanOrEqual(4);

    const csvWithZeroAndVaried = [
      'accountCode,advertiserName,businessIdentifier,email,primaryState,primaryCity,targetZip,tokenBalance',
      'MP-ZERO-01,Zero Token Studio,BIZ-Z1,zero@example.com,NY,New York City,10001,0',
      'MP-EXPLICIT-48,Forty Eight Studio,BIZ-48,48@example.com,FL,Miami,33131,48',
      'MP-OMIT-01,Omitted One,BIZ-O1,o1@example.com,TX,Austin,78701,',
      'MP-OMIT-02,Omitted Two,BIZ-O2,o2@example.com,CA,Los Angeles,90001,',
    ].join('\n');

    const parsed = parseAccountsCsv(csvWithZeroAndVaried);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.validRows[0].tokenBalance).toBe(0);
    expect(parsed.validRows[1].tokenBalance).toBe(48);
    expect(parsed.validRows[2].tokenBalance).toBeGreaterThan(0);
    expect(parsed.validRows[3].tokenBalance).toBeGreaterThan(0);

    const exported = exportAccountsToCsv([
      {
        id: 'acc-zero',
        ownerId: 'uid-1',
        accountCode: 'MP-ZERO-01',
        advertiserName: 'Zero Token Studio',
        businessIdentifier: 'BIZ-Z1',
        email: 'zero@example.com',
        status: 'ACTIVE',
        verificationStatus: 'VERIFIED_MANUAL',
        availabilityStatus: 'AVAILABLE',
        primaryState: 'NY',
        primaryCity: 'New York City',
        targetZip: '10001',
        tokenBalance: 0,
        environment: 'production',
      },
    ]);
    expect(exported).toContain('"0"');
  });
});
