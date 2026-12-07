/**
 * Phase 0 Security Rules Verification Suite (Dirty Dozen Attack Payloads)
 * Verifies that all 12 adversarial payloads defined in security_spec.md
 * are rejected by Zoviyo's Firestore security rules.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  actor: 'member' | 'outsider' | 'suspended' | 'reportedUser' | 'admin';
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
  ruleGate: string;
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Self-Privilege Escalation on PublicProfile',
    collectionPath: 'publicProfiles/user_attacker',
    operation: 'create',
    actor: 'member',
    payload: { uid: 'user_attacker', roleLabel: 'admin', status: 'active' },
    expected: 'PERMISSION_DENIED',
    ruleGate: "!isBootstrappedOwner() && incoming().roleLabel == 'member'",
  },
  {
    id: 2,
    name: 'Admin Registry Injection',
    collectionPath: 'admins/user_attacker',
    operation: 'create',
    actor: 'member',
    payload: { uid: 'user_attacker', role: 'owner', grantedBy: 'user_attacker' },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'isBootstrappedOwner()',
  },
  {
    id: 3,
    name: 'PII Cross-Read on UserVault',
    collectionPath: 'userVaults/user_victim',
    operation: 'get',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
    ruleGate: 'isSelf(userId)',
  },
  {
    id: 4,
    name: 'Shadow Field Injection on PublicProfile',
    collectionPath: 'publicProfiles/user_attacker',
    operation: 'update',
    actor: 'member',
    payload: { displayName: 'Mallory', isVerified: true },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'data.keys().hasOnly([...]) && affectedKeys().hasOnly([...])',
  },
  {
    id: 5,
    name: 'ID Poisoning with Oversized Chat ID',
    collectionPath: `chats/${'A'.repeat(200)}`,
    operation: 'create',
    actor: 'member',
    payload: { chatId: 'A'.repeat(200), type: 'group' },
    expected: 'PERMISSION_DENIED',
    ruleGate: "isValidId(chatId) // <= 128 chars, ^[a-zA-Z0-9_\\-]+$",
  },
  {
    id: 6,
    name: 'Sender Impersonation in Chat Messages',
    collectionPath: 'chats/group_1/messages/msg_spoof',
    operation: 'create',
    actor: 'member',
    payload: { chatId: 'group_1', senderId: 'user_victim', ciphertext: 'spoof' },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'incoming().senderId == request.auth.uid',
  },
  {
    id: 7,
    name: 'Unauthorized Private Chat Read by Non-Member',
    collectionPath: 'chats/dm_alice_bob/messages',
    operation: 'list',
    actor: 'outsider',
    expected: 'PERMISSION_DENIED',
    ruleGate: 'isRoomMember() || isAdmin()',
  },
  {
    id: 8,
    name: 'Admin Channel Broadcast Hijack by Member',
    collectionPath: 'chats/channel_official/messages/msg_hijack',
    operation: 'create',
    actor: 'member',
    payload: { chatId: 'channel_official', senderId: 'user_member', ciphertext: 'fake notice' },
    expected: 'PERMISSION_DENIED',
    ruleGate: "get(.../chats/$(chatId)).data.type == 'channel' && isAdmin()",
  },
  {
    id: 9,
    name: 'Suspended User Message Bypass',
    collectionPath: 'chats/group_1/messages/msg_banned',
    operation: 'create',
    actor: 'suspended',
    payload: { chatId: 'group_1', senderId: 'user_suspended', ciphertext: 'bypass' },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'isNotSuspended()',
  },
  {
    id: 10,
    name: 'Backdated Client Timestamp Forgery',
    collectionPath: 'chats/group_1/messages/msg_backdate',
    operation: 'create',
    actor: 'member',
    payload: { createdAt: '2020-01-01T00:00:00.000Z' },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'incoming().createdAt == request.time',
  },
  {
    id: 11,
    name: 'Safety Report Tampering by Reported User',
    collectionPath: 'reports/rep_illegal_1',
    operation: 'update',
    actor: 'reportedUser',
    payload: { status: 'dismissed' },
    expected: 'PERMISSION_DENIED',
    ruleGate: 'allow update: if isAdmin()',
  },
  {
    id: 12,
    name: 'Audit Log Deletion / Mutation Attempt',
    collectionPath: 'auditLogs/log_1',
    operation: 'delete',
    actor: 'admin',
    expected: 'PERMISSION_DENIED',
    ruleGate: 'allow update: if false; allow delete: if false;',
  },
];
