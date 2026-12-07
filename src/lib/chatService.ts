import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_OWNER_EMAIL,
  db,
  handleFirestoreError,
  OFFICIAL_ADMIN_CHANNEL_ID,
  OFFICIAL_WELCOME_GROUP_ID,
  OperationType,
} from './firebase';
import {
  decryptString,
  derivePublicGroupKey,
  deriveSharedEcdhKey,
  encryptPrivateKeyForVault,
  encryptString,
  generateGroupAesKey,
  generateIdentityKeyPair,
  generateSaltBase64,
  hashSecretCode,
  unwrapGroupKeyForSelf,
  wrapGroupKeyForMember,
} from './crypto';
import {
  ChatMedia,
  ChatMember,
  ChatMessage,
  ChatRoom,
  MessageType,
  ModerationAction,
  PublicProfile,
  ReportCategory,
  ReportStatus,
  RoleLabel,
  SafetyReport,
  SCHEMA_LIMITS,
  makePrivateChatId,
  makeSafeId,
  sanitizeUsername,
} from '../types/zoviyo';

export async function loadUserVaultAndProfile(uid: string): Promise<{
  profile: PublicProfile | null;
  vaultExists: boolean;
  isAdmin: boolean;
  isOwner: boolean;
  vaultData: {
    secretCodeHash: string;
    secretCodeSalt: string;
    encryptedPrivateKey: string;
    privateKeyIv: string;
    email: string;
  } | null;
}> {
  let profile: PublicProfile | null = null;
  let vaultData = null;
  let isAdmin = false;
  let isOwner = false;

  try {
    const profileSnap = await getDoc(doc(db, 'publicProfiles', uid));
    if (profileSnap.exists()) {
      profile = profileSnap.data() as PublicProfile;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `publicProfiles/${uid}`);
  }

  try {
    const vaultSnap = await getDoc(doc(db, 'userVaults', uid));
    if (vaultSnap.exists()) {
      const d = vaultSnap.data();
      vaultData = {
        secretCodeHash: String(d.secretCodeHash || ''),
        secretCodeSalt: String(d.secretCodeSalt || ''),
        encryptedPrivateKey: String(d.encryptedPrivateKey || ''),
        privateKeyIv: String(d.privateKeyIv || ''),
        email: String(d.email || ''),
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `userVaults/${uid}`);
  }

  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    if (adminSnap.exists()) {
      isAdmin = true;
      if (adminSnap.data().role === 'owner') {
        isOwner = true;
      }
    }
  } catch {
    // Non-admin users may have no admin doc; ignore missing doc
  }

  return {
    profile,
    vaultExists: Boolean(vaultData),
    isAdmin,
    isOwner,
    vaultData,
  };
}

export async function completeAccountSetup(params: {
  uid: string;
  email: string;
  displayName: string;
  username: string;
  photoDataUrl: string;
  avatarColor: string;
  bio: string;
  secretCode: string;
}): Promise<{
  profile: PublicProfile;
  privateKey: CryptoKey;
  privateKeyJwk: JsonWebKey;
  isOwner: boolean;
  isAdmin: boolean;
}> {
  const isOwner = params.email.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase();
  const roleLabel: RoleLabel = isOwner ? 'owner' : 'member';

  const identity = await generateIdentityKeyPair();
  const salt = generateSaltBase64(16);
  const codeHash = await hashSecretCode(params.secretCode, salt);
  const { encryptedPrivateKey, privateKeyIv } = await encryptPrivateKeyForVault(
    identity.privateKeyJwk,
    params.secretCode,
    salt
  );

  const safeDisplayName = params.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Zoviyo User';
  const safeUsername = sanitizeUsername(params.username || safeDisplayName);
  const safeBio = params.bio.trim().slice(0, SCHEMA_LIMITS.BIO_MAX);
  const safePhoto = params.photoDataUrl.slice(0, SCHEMA_LIMITS.PHOTO_DATA_URL_MAX);

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(doc(db, 'userVaults', params.uid), {
      uid: params.uid,
      email: params.email.slice(0, 160),
      secretCodeHash: codeHash,
      secretCodeSalt: salt,
      encryptedPrivateKey,
      privateKeyIv,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'publicProfiles', params.uid), {
      uid: params.uid,
      displayName: safeDisplayName,
      username: safeUsername,
      photoDataUrl: safePhoto,
      avatarColor: params.avatarColor.slice(0, 32) || 'coral',
      bio: safeBio,
      publicKeyX: identity.publicKeyX,
      publicKeyY: identity.publicKeyY,
      safetyFingerprint: identity.safetyFingerprint,
      roleLabel,
      status: 'active',
      warningCount: 0,
      warningNote: '',
      isOnline: true,
      acceptedSafetyPolicy: true,
      lastSeenAt: now,
      createdAt: now,
      updatedAt: now,
    });

    if (isOwner) {
      batch.set(doc(db, 'admins', params.uid), {
        uid: params.uid,
        role: 'owner',
        grantedBy: params.uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `publicProfiles/${params.uid}`);
  }

  // Bootstrap official channels once when the Owner signs up
  if (isOwner) {
    await ensureOfficialChannelsExist({
      uid: params.uid,
      displayName: safeDisplayName,
    });
  }

  const profileSnap = await getDoc(doc(db, 'publicProfiles', params.uid));
  return {
    profile: profileSnap.data() as PublicProfile,
    privateKey: identity.privateKey,
    privateKeyJwk: identity.privateKeyJwk,
    isOwner,
    isAdmin: isOwner,
  };
}

export async function ensureOfficialChannelsExist(owner: {
  uid: string;
  displayName: string;
}): Promise<void> {
  try {
    const channelRef = doc(db, 'chats', OFFICIAL_ADMIN_CHANNEL_ID);
    const channelSnap = await getDoc(channelRef);
    if (!channelSnap.exists()) {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(channelRef, {
        chatId: OFFICIAL_ADMIN_CHANNEL_ID,
        type: 'channel',
        title: 'Admin Channel',
        description:
          'Official Zoviyo Owner broadcasts, security notices, and zero-tolerance safety rules.',
        avatarColor: 'coral',
        photoDataUrl: '',
        creatorId: owner.uid,
        isPublic: true,
        participantA: '',
        participantB: '',
        memberCount: 1,
        lastMessagePreview: 'Official safety notice posted by Owner',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(doc(db, 'chats', OFFICIAL_ADMIN_CHANNEL_ID, 'members', owner.uid), {
        uid: owner.uid,
        chatId: OFFICIAL_ADMIN_CHANNEL_ID,
        role: 'owner',
        wrappedRoomKey: '',
        wrappedKeyIv: '',
        keySenderUid: '',
        addedBy: owner.uid,
        joinedAt: now,
      });
      await batch.commit();

      const welcomeMsgId = makeSafeId('msg');
      await setDoc(doc(db, 'chats', OFFICIAL_ADMIN_CHANNEL_ID, 'messages', welcomeMsgId), {
        chatId: OFFICIAL_ADMIN_CHANNEL_ID,
        senderId: owner.uid,
        senderName: owner.displayName.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
        senderRole: 'owner',
        type: 'text',
        isEncrypted: false,
        ciphertext:
          'Welcome to Zoviyo! All private & group chats use real End-to-End Encryption (ECDH P-256 + AES-256-GCM) locked with your personal Secret Access Code. WARNING: Illegal activity, scams, harassment, or harmful content is strictly forbidden. Any reported violation will result in immediate message/chat deletion and permanent account suspension by the Owner.',
        iv: '',
        mediaId: '',
        mediaMime: '',
        mediaName: '',
        deletedByOwner: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const loungeRef = doc(db, 'chats', OFFICIAL_WELCOME_GROUP_ID);
    const loungeSnap = await getDoc(loungeRef);
    if (!loungeSnap.exists()) {
      const batch = writeBatch(db);
      const now = serverTimestamp();
      batch.set(loungeRef, {
        chatId: OFFICIAL_WELCOME_GROUP_ID,
        type: 'group',
        title: 'Zoviyo Community',
        description: 'Open encrypted community group chat for all verified Zoviyo members.',
        avatarColor: 'mango',
        photoDataUrl: '',
        creatorId: owner.uid,
        isPublic: true,
        participantA: '',
        participantB: '',
        memberCount: 1,
        lastMessagePreview: '🔒 Encrypted group created',
        lastMessageAt: now,
        createdAt: now,
        updatedAt: now,
      });
      batch.set(doc(db, 'chats', OFFICIAL_WELCOME_GROUP_ID, 'members', owner.uid), {
        uid: owner.uid,
        chatId: OFFICIAL_WELCOME_GROUP_ID,
        role: 'owner',
        wrappedRoomKey: '',
        wrappedKeyIv: '',
        keySenderUid: '',
        addedBy: owner.uid,
        joinedAt: now,
      });
      batch.set(doc(db, 'userChats', owner.uid, 'rooms', OFFICIAL_WELCOME_GROUP_ID), {
        uid: owner.uid,
        chatId: OFFICIAL_WELCOME_GROUP_ID,
        type: 'group',
        peerUid: '',
        title: 'Zoviyo Community',
        addedBy: owner.uid,
        lastMessageAt: now,
        createdAt: now,
      });
      await batch.commit();
    }
  } catch (err) {
    console.warn('Official channel bootstrap skipped:', err);
  }
}

export async function updateMyProfile(
  uid: string,
  updates: {
    displayName?: string;
    username?: string;
    bio?: string;
    photoDataUrl?: string;
    avatarColor?: string;
    isOnline?: boolean;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
    lastSeenAt: serverTimestamp(),
  };
  if (updates.displayName !== undefined) {
    payload.displayName = updates.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Zoviyo User';
  }
  if (updates.username !== undefined) {
    payload.username = sanitizeUsername(updates.username);
  }
  if (updates.bio !== undefined) {
    payload.bio = updates.bio.trim().slice(0, SCHEMA_LIMITS.BIO_MAX);
  }
  if (updates.photoDataUrl !== undefined) {
    payload.photoDataUrl = updates.photoDataUrl.slice(0, SCHEMA_LIMITS.PHOTO_DATA_URL_MAX);
  }
  if (updates.avatarColor !== undefined) {
    payload.avatarColor = updates.avatarColor.slice(0, 32);
  }
  if (updates.isOnline !== undefined) {
    payload.isOnline = updates.isOnline;
  }

  try {
    await updateDoc(doc(db, 'publicProfiles', uid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${uid}`);
  }
}

export async function updateSecretCode(params: {
  uid: string;
  privateKeyJwk: JsonWebKey;
  newSecretCode: string;
}): Promise<void> {
  const newSalt = generateSaltBase64(16);
  const newHash = await hashSecretCode(params.newSecretCode, newSalt);
  const { encryptedPrivateKey, privateKeyIv } = await encryptPrivateKeyForVault(
    params.privateKeyJwk,
    params.newSecretCode,
    newSalt
  );

  try {
    await updateDoc(doc(db, 'userVaults', params.uid), {
      secretCodeHash: newHash,
      secretCodeSalt: newSalt,
      encryptedPrivateKey,
      privateKeyIv,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userVaults/${params.uid}`);
  }
}

export async function startOrOpenPrivateChat(
  me: PublicProfile,
  peer: PublicProfile
): Promise<ChatRoom> {
  const chatId = makePrivateChatId(me.uid, peer.uid);
  const chatRef = doc(db, 'chats', chatId);

  try {
    const existingSnap = await getDoc(chatRef);
    if (existingSnap.exists()) {
      return existingSnap.data() as ChatRoom;
    }
  } catch {
    // Doc doesn't exist yet or not readable before creation
  }

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    const [pA, pB] = [me.uid, peer.uid].sort();
    const roomData = {
      chatId,
      type: 'private' as const,
      title: `${me.displayName} & ${peer.displayName}`.slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX),
      description: 'End-to-end encrypted private conversation',
      avatarColor: peer.avatarColor || 'coral',
      photoDataUrl: '',
      creatorId: me.uid,
      isPublic: false,
      participantA: pA,
      participantB: pB,
      memberCount: 2,
      lastMessagePreview: '🔒 End-to-end encrypted chat started',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    };

    batch.set(chatRef, roomData);
    batch.set(doc(db, 'chats', chatId, 'members', me.uid), {
      uid: me.uid,
      chatId,
      role: 'owner',
      wrappedRoomKey: '',
      wrappedKeyIv: '',
      keySenderUid: '',
      addedBy: me.uid,
      joinedAt: now,
    });
    batch.set(doc(db, 'chats', chatId, 'members', peer.uid), {
      uid: peer.uid,
      chatId,
      role: 'member',
      wrappedRoomKey: '',
      wrappedKeyIv: '',
      keySenderUid: '',
      addedBy: me.uid,
      joinedAt: now,
    });
    batch.set(doc(db, 'userChats', me.uid, 'rooms', chatId), {
      uid: me.uid,
      chatId,
      type: 'private',
      peerUid: peer.uid,
      title: peer.displayName.slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX),
      addedBy: me.uid,
      lastMessageAt: now,
      createdAt: now,
    });
    batch.set(doc(db, 'userChats', peer.uid, 'rooms', chatId), {
      uid: peer.uid,
      chatId,
      type: 'private',
      peerUid: me.uid,
      title: me.displayName.slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX),
      addedBy: me.uid,
      lastMessageAt: now,
      createdAt: now,
    });

    await batch.commit();
    const createdSnap = await getDoc(chatRef);
    return createdSnap.data() as ChatRoom;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
  }
}

export async function createGroupChat(params: {
  me: PublicProfile;
  myPrivateKey: CryptoKey;
  title: string;
  description: string;
  isPublic: boolean;
  avatarColor: string;
  photoDataUrl: string;
  members: PublicProfile[];
}): Promise<ChatRoom> {
  const chatId = makeSafeId('grp');
  const safeTitle = params.title.trim().slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX) || 'New Group';
  const safeDesc = params.description.trim().slice(0, SCHEMA_LIMITS.CHAT_DESC_MAX);
  const safePhoto = params.photoDataUrl.slice(0, SCHEMA_LIMITS.PHOTO_DATA_URL_MAX);

  const uniqueMembers = new Map<string, PublicProfile>();
  uniqueMembers.set(params.me.uid, params.me);
  for (const m of params.members) {
    uniqueMembers.set(m.uid, m);
  }
  const allMembers = Array.from(uniqueMembers.values());

  // For private invite-only groups, wrap a random AES-256-GCM room key per member via ECDH
  let groupRawKey = '';
  if (!params.isPublic) {
    const generated = await generateGroupAesKey();
    groupRawKey = generated.rawBase64;
  }

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(doc(db, 'chats', chatId), {
      chatId,
      type: 'group',
      title: safeTitle,
      description: safeDesc,
      avatarColor: params.avatarColor.slice(0, 32) || 'coral',
      photoDataUrl: safePhoto,
      creatorId: params.me.uid,
      isPublic: params.isPublic,
      participantA: '',
      participantB: '',
      memberCount: allMembers.length,
      lastMessagePreview: '🔒 Encrypted group created',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    });

    for (const member of allMembers) {
      let wrappedRoomKey = '';
      let wrappedKeyIv = '';
      let keySenderUid = '';

      if (!params.isPublic && member.publicKeyX && member.publicKeyY) {
        const wrapped = await wrapGroupKeyForMember(
          groupRawKey,
          params.myPrivateKey,
          member.publicKeyX,
          member.publicKeyY
        );
        wrappedRoomKey = wrapped.wrappedRoomKey;
        wrappedKeyIv = wrapped.wrappedKeyIv;
        keySenderUid = params.me.uid;
      }

      batch.set(doc(db, 'chats', chatId, 'members', member.uid), {
        uid: member.uid,
        chatId,
        role: member.uid === params.me.uid ? 'owner' : 'member',
        wrappedRoomKey,
        wrappedKeyIv,
        keySenderUid,
        addedBy: params.me.uid,
        joinedAt: now,
      });

      batch.set(doc(db, 'userChats', member.uid, 'rooms', chatId), {
        uid: member.uid,
        chatId,
        type: 'group',
        peerUid: '',
        title: safeTitle,
        addedBy: params.me.uid,
        lastMessageAt: now,
        createdAt: now,
      });
    }

    await batch.commit();
    const createdSnap = await getDoc(doc(db, 'chats', chatId));
    return createdSnap.data() as ChatRoom;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
  }
}

export async function createAdminChannel(params: {
  me: PublicProfile;
  title: string;
  description: string;
  avatarColor: string;
}): Promise<ChatRoom> {
  const chatId = makeSafeId('chn');
  const safeTitle = params.title.trim().slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX) || 'Official Channel';
  const safeDesc = params.description.trim().slice(0, SCHEMA_LIMITS.CHAT_DESC_MAX);

  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(doc(db, 'chats', chatId), {
      chatId,
      type: 'channel',
      title: safeTitle,
      description: safeDesc,
      avatarColor: params.avatarColor.slice(0, 32) || 'coral',
      photoDataUrl: '',
      creatorId: params.me.uid,
      isPublic: true,
      participantA: '',
      participantB: '',
      memberCount: 1,
      lastMessagePreview: 'Official channel created',
      lastMessageAt: now,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'chats', chatId, 'members', params.me.uid), {
      uid: params.me.uid,
      chatId,
      role: 'owner',
      wrappedRoomKey: '',
      wrappedKeyIv: '',
      keySenderUid: '',
      addedBy: params.me.uid,
      joinedAt: now,
    });

    await batch.commit();
    const createdSnap = await getDoc(doc(db, 'chats', chatId));
    return createdSnap.data() as ChatRoom;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chatId}`);
  }
}

export async function joinPublicGroup(me: PublicProfile, chat: ChatRoom): Promise<void> {
  try {
    const memberRef = doc(db, 'chats', chat.chatId, 'members', me.uid);
    const existingMember = await getDoc(memberRef);
    if (existingMember.exists()) return;

    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.set(memberRef, {
      uid: me.uid,
      chatId: chat.chatId,
      role: 'member',
      wrappedRoomKey: '',
      wrappedKeyIv: '',
      keySenderUid: '',
      addedBy: me.uid,
      joinedAt: now,
    });

    batch.set(doc(db, 'userChats', me.uid, 'rooms', chat.chatId), {
      uid: me.uid,
      chatId: chat.chatId,
      type: chat.type,
      peerUid: '',
      title: chat.title.slice(0, SCHEMA_LIMITS.CHAT_TITLE_MAX),
      addedBy: me.uid,
      lastMessageAt: now,
      createdAt: now,
    });

    batch.update(doc(db, 'chats', chat.chatId), {
      memberCount: (chat.memberCount || 0) + 1,
      updatedAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `chats/${chat.chatId}/members/${me.uid}`);
  }
}

export async function resolveChatAesKey(params: {
  chat: ChatRoom;
  myUid: string;
  myPrivateKey: CryptoKey | null;
  profilesMap: Record<string, PublicProfile>;
  myMemberRecord?: ChatMember | null;
}): Promise<CryptoKey | null> {
  if (params.chat.type === 'channel') return null;

  if (params.chat.type === 'private') {
    if (!params.myPrivateKey) return null;
    const peerUid =
      params.chat.participantA === params.myUid
        ? params.chat.participantB
        : params.chat.participantA;
    const peer = params.profilesMap[peerUid];
    if (!peer || !peer.publicKeyX || !peer.publicKeyY) return null;
    return deriveSharedEcdhKey(params.myPrivateKey, peer.publicKeyX, peer.publicKeyY);
  }

  // Group chat
  if (params.chat.isPublic) {
    return derivePublicGroupKey(params.chat.chatId);
  }

  if (
    params.myPrivateKey &&
    params.myMemberRecord?.wrappedRoomKey &&
    params.myMemberRecord?.wrappedKeyIv &&
    params.myMemberRecord?.keySenderUid
  ) {
    const sender = params.profilesMap[params.myMemberRecord.keySenderUid];
    if (sender?.publicKeyX && sender?.publicKeyY) {
      return unwrapGroupKeyForSelf(
        params.myMemberRecord.wrappedRoomKey,
        params.myMemberRecord.wrappedKeyIv,
        params.myPrivateKey,
        sender.publicKeyX,
        sender.publicKeyY
      );
    }
  }

  return derivePublicGroupKey(params.chat.chatId);
}

export async function sendChatMessage(params: {
  chat: ChatRoom;
  sender: PublicProfile;
  senderEffectiveRole: RoleLabel;
  roomKey: CryptoKey | null;
  type: MessageType;
  text: string;
  media?: {
    dataUrl: string;
    mimeType: string;
    fileName: string;
    sizeBytes: number;
  };
}): Promise<void> {
  const { chat, sender, senderEffectiveRole, roomKey, type, text, media } = params;
  const shouldEncrypt = chat.type !== 'channel' && Boolean(roomKey);

  let mediaId = '';
  let mediaMime = '';
  let mediaName = '';

  if (media) {
    mediaId = makeSafeId('med');
    mediaMime = media.mimeType.slice(0, 64);
    mediaName = media.fileName.slice(0, 120);

    let payloadData = media.dataUrl;
    let payloadIv = '';
    if (shouldEncrypt && roomKey) {
      const encMedia = await encryptString(roomKey, media.dataUrl);
      payloadData = encMedia.ciphertext;
      payloadIv = encMedia.iv;
    }

    if (payloadData.length > SCHEMA_LIMITS.MEDIA_DATA_MAX) {
      throw new Error('Encrypted media exceeds the 780 KB limit. Please pick a smaller photo or shorter clip.');
    }

    try {
      await setDoc(doc(db, 'chats', chat.chatId, 'media', mediaId), {
        chatId: chat.chatId,
        senderId: sender.uid,
        isEncrypted: shouldEncrypt,
        iv: payloadIv,
        data: payloadData,
        mimeType: mediaMime,
        fileName: mediaName,
        sizeBytes: Math.min(Math.max(1, media.sizeBytes), SCHEMA_LIMITS.MEDIA_SIZE_MAX),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `chats/${chat.chatId}/media/${mediaId}`);
    }
  }

  const trimmedText = text.trim().slice(0, 3500);
  let ciphertext = trimmedText;
  let iv = '';

  if (shouldEncrypt && roomKey && trimmedText.length > 0) {
    const enc = await encryptString(roomKey, trimmedText);
    ciphertext = enc.ciphertext.slice(0, SCHEMA_LIMITS.CIPHERTEXT_MAX);
    iv = enc.iv;
  }

  const msgId = makeSafeId('msg');
  const preview = shouldEncrypt
    ? type === 'image'
      ? '🔒 Encrypted photo'
      : type === 'video'
        ? '🔒 Encrypted video'
        : '🔒 Encrypted message'
    : (trimmedText || (type === 'image' ? 'Photo shared' : type === 'video' ? 'Video shared' : 'Announcement')).slice(
        0,
        SCHEMA_LIMITS.PREVIEW_MAX
      );

  try {
    const now = serverTimestamp();
    await setDoc(doc(db, 'chats', chat.chatId, 'messages', msgId), {
      chatId: chat.chatId,
      senderId: sender.uid,
      senderName: sender.displayName.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      senderRole: senderEffectiveRole,
      type,
      isEncrypted: shouldEncrypt,
      ciphertext,
      iv,
      mediaId,
      mediaMime,
      mediaName,
      deletedByOwner: false,
      createdAt: now,
      updatedAt: now,
    });

    await updateDoc(doc(db, 'chats', chat.chatId), {
      lastMessagePreview: preview,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (chat.type === 'private') {
      const updates: Promise<void>[] = [];
      if (chat.participantA) {
        updates.push(
          updateDoc(doc(db, 'userChats', chat.participantA, 'rooms', chat.chatId), {
            lastMessageAt: serverTimestamp(),
          }).catch(() => undefined)
        );
      }
      if (chat.participantB) {
        updates.push(
          updateDoc(doc(db, 'userChats', chat.participantB, 'rooms', chat.chatId), {
            lastMessageAt: serverTimestamp(),
          }).catch(() => undefined)
        );
      }
      await Promise.all(updates);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `chats/${chat.chatId}/messages/${msgId}`);
  }
}

export async function fetchAndDecryptMedia(
  chatId: string,
  mediaId: string,
  roomKey: CryptoKey | null
): Promise<{ dataUrl: string; mimeType: string; fileName: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'chats', chatId, 'media', mediaId));
    if (!snap.exists()) return null;
    const media = snap.data() as ChatMedia;
    if (media.isEncrypted && roomKey && media.iv) {
      const decryptedDataUrl = await decryptString(roomKey, media.data, media.iv);
      return { dataUrl: decryptedDataUrl, mimeType: media.mimeType, fileName: media.fileName };
    }
    return { dataUrl: media.data, mimeType: media.mimeType, fileName: media.fileName };
  } catch (err) {
    console.warn('Could not load/decrypt media:', err);
    return null;
  }
}

export async function submitSafetyReport(params: {
  reporter: PublicProfile;
  reportedUserId: string;
  reportedUserName: string;
  chatId: string;
  messageId: string;
  category: ReportCategory;
  reason: string;
  evidenceText: string;
}): Promise<void> {
  const reportId = makeSafeId('rep');
  try {
    const now = serverTimestamp();
    await setDoc(doc(db, 'reports', reportId), {
      reporterId: params.reporter.uid,
      reporterName: params.reporter.displayName.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      reportedUserId: params.reportedUserId,
      reportedUserName: params.reportedUserName.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      chatId: params.chatId,
      messageId: params.messageId.slice(0, SCHEMA_LIMITS.ID_MAX),
      category: params.category,
      reason: params.reason.trim().slice(0, SCHEMA_LIMITS.REPORT_REASON_MAX),
      evidenceText: params.evidenceText.slice(0, SCHEMA_LIMITS.REPORT_EVIDENCE_MAX),
      status: 'open',
      resolutionNote: '',
      resolvedBy: '',
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
  }
}

async function writeAuditLog(
  actor: PublicProfile,
  action: ModerationAction,
  targetId: string,
  summary: string
): Promise<void> {
  const logId = makeSafeId('log');
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      actorId: actor.uid,
      actorName: actor.displayName.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX),
      action,
      targetId: targetId.slice(0, SCHEMA_LIMITS.ID_MAX),
      summary: summary.slice(0, SCHEMA_LIMITS.MOD_SUMMARY_MAX),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${logId}`);
  }
}

export async function deleteSingleMessage(params: {
  actor: PublicProfile;
  isAdminAction: boolean;
  chatId: string;
  message: ChatMessage;
}): Promise<void> {
  const { actor, isAdminAction, chatId, message } = params;
  try {
    if (message.mediaId) {
      await deleteDoc(doc(db, 'chats', chatId, 'media', message.mediaId)).catch(() => undefined);
    }
    await deleteDoc(doc(db, 'chats', chatId, 'messages', message.id));

    if (isAdminAction) {
      await writeAuditLog(
        actor,
        'delete_message',
        message.id,
        `Deleted message by ${message.senderName} in chat ${chatId}`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}/messages/${message.id}`);
  }
}

export async function ownerDeleteChatRoom(params: {
  actor: PublicProfile;
  chat: ChatRoom;
}): Promise<void> {
  const { actor, chat } = params;
  try {
    // 1. Delete messages (bounded batches)
    const msgSnap = await getDocs(query(collection(db, 'chats', chat.chatId, 'messages'), limit(150)));
    for (const mDoc of msgSnap.docs) {
      await deleteDoc(mDoc.ref);
    }

    // 2. Delete media blobs
    const mediaSnap = await getDocs(query(collection(db, 'chats', chat.chatId, 'media'), limit(150)));
    for (const medDoc of mediaSnap.docs) {
      await deleteDoc(medDoc.ref);
    }

    // 3. Delete members & userChats inbox refs
    const memSnap = await getDocs(query(collection(db, 'chats', chat.chatId, 'members'), limit(150)));
    for (const memDoc of memSnap.docs) {
      const uid = memDoc.id;
      await deleteDoc(doc(db, 'userChats', uid, 'rooms', chat.chatId)).catch(() => undefined);
      await deleteDoc(memDoc.ref);
    }

    // 4. Delete the chat room itself
    await deleteDoc(doc(db, 'chats', chat.chatId));

    await writeAuditLog(
      actor,
      'delete_chat',
      chat.chatId,
      `Permanently deleted ${chat.type} chat "${chat.title}"`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `chats/${chat.chatId}`);
  }
}

export async function ownerModerateUser(params: {
  actor: PublicProfile;
  target: PublicProfile;
  action: 'warn_user' | 'suspend_user' | 'restore_user';
  note: string;
}): Promise<void> {
  const { actor, target, action, note } = params;
  const safeNote = note.trim().slice(0, SCHEMA_LIMITS.WARNING_NOTE_MAX);
  const nextStatus =
    action === 'suspend_user' ? 'suspended' : action === 'warn_user' ? 'warned' : 'active';
  const nextWarnings =
    action === 'warn_user'
      ? Math.min(100, (target.warningCount || 0) + 1)
      : action === 'restore_user'
        ? target.warningCount || 0
        : Math.min(100, (target.warningCount || 0) + 1);

  try {
    await updateDoc(doc(db, 'publicProfiles', target.uid), {
      status: nextStatus,
      warningCount: nextWarnings,
      warningNote:
        action === 'restore_user'
          ? ''
          : safeNote || 'Illegal activity or policy violation warning issued by Owner.',
      updatedAt: serverTimestamp(),
    });

    await writeAuditLog(
      actor,
      action,
      target.uid,
      `${action.replace('_', ' ')}: ${target.displayName} (@${target.username}) — ${safeNote || 'Policy enforcement'}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `publicProfiles/${target.uid}`);
  }
}

export async function ownerSetAdminRole(params: {
  actor: PublicProfile;
  target: PublicProfile;
  makeAdmin: boolean;
}): Promise<void> {
  const { actor, target, makeAdmin } = params;
  try {
    const now = serverTimestamp();
    if (makeAdmin) {
      await setDoc(doc(db, 'admins', target.uid), {
        uid: target.uid,
        role: 'admin',
        grantedBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
      await updateDoc(doc(db, 'publicProfiles', target.uid), {
        roleLabel: 'admin',
        updatedAt: now,
      });
      await writeAuditLog(
        actor,
        'promote_admin',
        target.uid,
        `Promoted ${target.displayName} (@${target.username}) to Admin`
      );
    } else {
      await deleteDoc(doc(db, 'admins', target.uid));
      await updateDoc(doc(db, 'publicProfiles', target.uid), {
        roleLabel: 'member',
        updatedAt: now,
      });
      await writeAuditLog(
        actor,
        'demote_admin',
        target.uid,
        `Revoked Admin privileges from ${target.displayName} (@${target.username})`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${target.uid}`);
  }
}

export async function ownerResolveReport(params: {
  actor: PublicProfile;
  report: SafetyReport;
  status: ReportStatus;
  resolutionNote: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', params.report.id), {
      status: params.status,
      resolutionNote: params.resolutionNote.trim().slice(0, 500),
      resolvedBy: params.actor.uid,
      updatedAt: serverTimestamp(),
    });

    if (params.status === 'dismissed') {
      await writeAuditLog(
        params.actor,
        'dismiss_report',
        params.report.id,
        `Dismissed report against ${params.report.reportedUserName}`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `reports/${params.report.id}`);
  }
}
