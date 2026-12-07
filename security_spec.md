# Zoviyo Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants

1. **Identity & PII Isolation**: Email addresses, secret passcode hashes, and encrypted E2EE private keys live exclusively in `/userVaults/{userId}` and are readable/writable ONLY by `request.auth.uid == userId` with a verified email. No other user or admin can read `/userVaults/{userId}`.
2. **RBAC Enforcement**: Admin privileges are derived solely from the bootstrapped Owner (`dgope645@gmail.com` with `email_verified == true`) or an existing record in `/admins/{uid}`. Users cannot self-assign `roleLabel: 'owner' | 'admin'` or create their own `/admins/{uid}` document.
3. **Master Gate Membership**: Access to `/chats/{chatId}/messages/{messageId}` and `/chats/{chatId}/media/{mediaId}` requires the parent `/chats/{chatId}` document to exist AND either the chat is a public channel/group (`isPublic == true`), the caller is a verified member in `/chats/{chatId}/members/{uid}`, or the caller is an Admin/Owner. Revoking membership immediately revokes subcollection access.
4. **Channel Broadcast Integrity**: Only Owners/Admins can create `'channel'` rooms or post messages to `'channel'` rooms.
5. **Suspended Account Enforcement**: Users whose `/publicProfiles/{uid}.status == 'suspended'` cannot create new chat rooms, post messages, or upload media.
6. **Temporal & Immutability Integrity**: All `createdAt` and `updatedAt` fields strictly equal `request.time`. Ownership fields (`uid`, `creatorId`, `senderId`, `reporterId`, `createdAt`) are immutable after creation.
7. **Zero-Trust List Queries**: Every `allow list` rule enforces access boundaries on `resource.data` or bound path wildcards without trusting client queries.
8. **Owner Moderation Authority**: Owners/Admins can review reports, delete any message or chat room, warn or suspend users for illegal activity, and record immutable audit logs.

## 2. The "Dirty Dozen" Attack Payloads

1. **Self-Privilege Escalation (PublicProfile)**: Member tries to create `/publicProfiles/{uid}` with `roleLabel: "admin"` or update `roleLabel` / `status` / `warningCount`. -> `PERMISSION_DENIED`.
2. **Admin Registry Injection**: Non-owner tries to create `/admins/{uid}` with `role: "owner"`. -> `PERMISSION_DENIED`.
3. **PII Cross-Read (UserVault)**: Authenticated User B tries to `get` `/userVaults/{userA}` to steal User A's email or encrypted private key. -> `PERMISSION_DENIED`.
4. **Shadow Field Injection**: User updates `/publicProfiles/{uid}` including an extra ghost field `isVerified: true`. -> `PERMISSION_DENIED`.
5. **ID Poisoning**: Attacker attempts to create `/chats/{1500-char-garbage-id}` or an ID containing spaces/slashes. -> `PERMISSION_DENIED`.
6. **Sender Impersonation**: Member of chat sends a message in `/chats/{chatId}/messages/{msgId}` with `senderId: "victimUid"`. -> `PERMISSION_DENIED`.
7. **Unauthorized Private Chat Read**: Non-member User C attempts to `get` or `list` `/chats/{privateChatId}/messages`. -> `PERMISSION_DENIED`.
8. **Channel Broadcast Hijack**: Regular member tries to post a message inside an `Admin Channel` (`type == 'channel'`). -> `PERMISSION_DENIED`.
9. **Suspended User Bypass**: User with `status: 'suspended'` tries to create a message in a group chat. -> `PERMISSION_DENIED`.
10. **Timestamp Forgery**: User creates a message with backdated client `createdAt` instead of `serverTimestamp()` (`request.time`). -> `PERMISSION_DENIED`.
11. **Report Tampering & Cross-Read**: Reported user tries to read or dismiss a `/reports/{reportId}` filed against them. -> `PERMISSION_DENIED`.
12. **Audit Log Erasure / Mutation**: Any user or admin tries to update or delete an immutable `/auditLogs/{logId}` entry. -> `PERMISSION_DENIED`.
