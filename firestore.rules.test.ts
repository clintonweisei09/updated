import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
const blueprint = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf-8'));

describe('Firestore Security Rules & Blueprint Invariants (Dirty Dozen Verification)', () => {
  it('enforces global default-deny catch-all rule', () => {
    expect(rulesContent).toContain('match /{document=**}');
    expect(rulesContent).toContain('allow read, write: if false;');
  });

  it('requires verified email on all authenticated operations', () => {
    expect(rulesContent).toContain('request.auth.token.email_verified == true');
  });

  it('covers every collection declared in firebase-blueprint.json', () => {
    const collections = Object.keys(blueprint.firestore).map((p) => p.split('/')[1]);
    for (const col of collections) {
      expect(rulesContent).toContain(`match /${col}/`);
    }
  });

  it('blocks shadow fields and plaintext password keys via strict keys().hasOnly', () => {
    expect(rulesContent).toContain('data.keys().hasOnly(');
    expect(rulesContent).not.toContain('plaintextPassword');
    expect(rulesContent).not.toContain('bypassedKyc');
  });

  it('enforces path ID hardening and temporal integrity', () => {
    expect(rulesContent).toContain('isValidId(');
    expect(rulesContent).toContain('incoming().createdAt == request.time');
    expect(rulesContent).toContain('incoming().updatedAt == request.time');
    expect(rulesContent).toContain('incoming().createdAt == existing().createdAt');
  });

  it('prevents list scraping and avoids get()/exists() in allow list blocks', () => {
    const listLines = rulesContent.split('\n').filter((line) => line.trim().startsWith('allow list:'));
    expect(listLines.length).toBeGreaterThanOrEqual(10);
    for (const line of listLines) {
      expect(line).not.toContain('get(');
      expect(line).not.toContain('exists(');
    }
  });

  it('keeps audit_logs and automation_logs append-only', () => {
    expect(rulesContent).toContain('match /audit_logs/{auditId}');
    expect(rulesContent).toContain('allow update, delete: if false;');
  });

  it('validates non-secret advertiser profile tokenBalance and profileTokenPrefix in rules and blueprint', () => {
    expect(rulesContent).toContain("'tokenBalance'");
    expect(rulesContent).toContain("'profileTokenPrefix'");
    const accountProps = blueprint.entities.AdvertiserAccount.properties;
    expect(accountProps.tokenBalance).toBeDefined();
    expect(accountProps.profileTokenPrefix).toBeDefined();
  });

  it('grants super_admin unrestricted read/write access across all operational collections, users, and admins', () => {
    expect(rulesContent).toContain('function isSuperAdmin()');
    expect(rulesContent).toContain('allow list: if isSuperAdmin();');
    expect(rulesContent).toContain('allow create, update, delete: if isValidId(adminId) && isSuperAdmin();');
    expect(rulesContent).toContain('allow delete: if isValidId(userId) && isSuperAdmin();');
    expect(rulesContent).toContain('(incoming().ownerId == request.auth.uid || isSuperAdmin() || isAdmin())');
    expect(rulesContent).toContain('isOwner(existing().ownerId) || isSuperAdmin() || isAdmin()');
    expect(rulesContent).toContain('allow list: if isSuperAdmin() || (isVerifiedUser() && resource.data.ownerId == request.auth.uid);');
  });

  it('isolates persisted Gmail OAuth tokens in owner-private subcollection without list or cross-user read', () => {
    expect(rulesContent).toContain('function isValidUserPrivateOAuth(data, userId)');
    expect(rulesContent).toContain('match /private/{docId}');
    expect(rulesContent).toContain("allow get: if isValidId(userId) && docId == 'gmail_oauth' && isOwner(userId);");
    expect(rulesContent).toContain('allow list: if false;');
    expect(blueprint.entities.UserPrivateOAuth).toBeDefined();
    expect(blueprint.firestore['/users/{userId}/private/{docId}']).toBeDefined();
  });
});
