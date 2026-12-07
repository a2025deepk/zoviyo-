import type { Timestamp } from 'firebase/firestore';

export type RoleLabel = 'owner' | 'admin' | 'member';
export type UserStatus = 'active' | 'warned' | 'suspended';
export type ChatType = 'private' | 'group' | 'channel';
export type MessageType = 'text' | 'image' | 'video' | 'system';
export type ReportCategory =
  | 'illegal_activity'
  | 'scam_fraud'
  | 'harassment'
  | 'malware_phishing'
  | 'other';
export type ReportStatus = 'open' | 'warned' | 'deleted' | 'banned' | 'dismissed';
export type ModerationAction =
  | 'delete_message'
  | 'delete_chat'
  | 'warn_user'
  | 'suspend_user'
  | 'restore_user'
  | 'promote_admin'
  | 'demote_admin'
  | 'dismiss_report';

/**
 * Verbatim validation limits synchronized with firebase-blueprint.json & firestore.rules
 */
export const SCHEMA_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 60,
  USERNAME_MIN: 2,
  USERNAME_MAX: 32,
  USERNAME_PATTERN: /^[a-z0-9_.]+$/,
  BIO_MAX: 160,
  PHOTO_DATA_URL_MAX: 180000,
  CHAT_TITLE_MAX: 80,
  CHAT_DESC_MAX: 240,
  PREVIEW_MAX: 160,
  CIPHERTEXT_MAX: 8000,
  MEDIA_DATA_MAX: 780000,
  MEDIA_SIZE_MAX: 800000,
  REPORT_REASON_MIN: 3,
  REPORT_REASON_MAX: 500,
  REPORT_EVIDENCE_MAX: 2000,
  WARNING_NOTE_MAX: 300,
  MOD_SUMMARY_MAX: 300,
} as const;

export interface PublicProfile {
  uid: string;
  displayName: string;
  username: string;
  photoDataUrl: string;
  avatarColor: string;
  bio: string;
  publicKeyX: string;
  publicKeyY: string;
  safetyFingerprint: string;
  roleLabel: RoleLabel;
  status: UserStatus;
  warningCount: number;
  warningNote: string;
  isOnline: boolean;
  acceptedSafetyPolicy: boolean;
  lastSeenAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserVault {
  uid: string;
  email: string;
  secretCodeHash: string;
  secretCodeSalt: string;
  encryptedPrivateKey: string;
  privateKeyIv: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AdminRecord {
  uid: string;
  role: 'owner' | 'admin';
  grantedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatRoom {
  chatId: string;
  type: ChatType;
  title: string;
  description: string;
  avatarColor: string;
  photoDataUrl: string;
  creatorId: string;
  isPublic: boolean;
  participantA: string;
  participantB: string;
  memberCount: number;
  lastMessagePreview: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMember {
  uid: string;
  chatId: string;
  role: RoleLabel;
  wrappedRoomKey: string;
  wrappedKeyIv: string;
  keySenderUid: string;
  addedBy: string;
  joinedAt: Timestamp | null;
}

export interface UserChatRef {
  uid: string;
  chatId: string;
  type: ChatType;
  peerUid: string;
  title: string;
  addedBy: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderRole: RoleLabel;
  type: MessageType;
  isEncrypted: boolean;
  ciphertext: string;
  iv: string;
  mediaId: string;
  mediaMime: string;
  mediaName: string;
  deletedByOwner: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ChatMedia {
  chatId: string;
  senderId: string;
  isEncrypted: boolean;
  iv: string;
  data: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  createdAt: Timestamp | null;
}

export interface SafetyReport {
  id: string;
  reporterId: string;
  reporterName: string;
  reportedUserId: string;
  reportedUserName: string;
  chatId: string;
  messageId: string;
  category: ReportCategory;
  reason: string;
  evidenceText: string;
  status: ReportStatus;
  resolutionNote: string;
  resolvedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ModerationLog {
  id: string;
  actorId: string;
  actorName: string;
  action: ModerationAction;
  targetId: string;
  summary: string;
  createdAt: Timestamp | null;
}

export const AVATAR_PRESETS: { id: string; label: string; gradient: string }[] = [
  { id: 'coral', label: 'Coral Sunset', gradient: 'from-[#FF7B47] to-[#F4376D]' },
  { id: 'mango', label: 'Mango Gold', gradient: 'from-[#FF9A3C] to-[#FF5757]' },
  { id: 'berry', label: 'Berry Bloom', gradient: 'from-[#EC4899] to-[#8B5CF6]' },
  { id: 'ocean', label: 'Ocean Teal', gradient: 'from-[#06B6D4] to-[#3B82F6]' },
  { id: 'emerald', label: 'Mint Leaf', gradient: 'from-[#10B981] to-[#0D9488]' },
  { id: 'plum', label: 'Royal Plum', gradient: 'from-[#A855F7] to-[#EC4899]' },
];

export function getAvatarGradient(colorId?: string): string {
  const found = AVATAR_PRESETS.find((c) => c.id === colorId);
  return found ? found.gradient : AVATAR_PRESETS[0].gradient;
}

export function sanitizeUsername(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, '')
    .slice(0, SCHEMA_LIMITS.USERNAME_MAX);
  return cleaned.length >= 2 ? cleaned : `user_${Math.floor(1000 + Math.random() * 9000)}`;
}

export function makeSafeId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.slice(0, SCHEMA_LIMITS.ID_MAX);
}

export function makePrivateChatId(uidA: string, uidB: string): string {
  const [first, second] = [uidA, uidB].sort();
  return `dm_${first.slice(0, 28)}_${second.slice(0, 28)}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}
