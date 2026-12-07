import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCheck,
  Film,
  Flag,
  Image as ImageIcon,
  Lock,
  Plus,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Trash2,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { computePairSafetyNumber, decryptString } from '../lib/crypto';
import {
  deleteSingleMessage,
  fetchAndDecryptMedia,
  joinPublicGroup,
  resolveChatAesKey,
  sendChatMessage,
} from '../lib/chatService';
import { compressChatImage, prepareChatVideo } from '../lib/media';
import {
  ChatMember,
  ChatMessage,
  ChatRoom,
  PublicProfile,
  RoleLabel,
} from '../types/zoviyo';
import { Avatar } from './Avatar';
import { VideoRecorderModal } from './VideoRecorderModal';

interface ChatViewProps {
  chat: ChatRoom;
  me: PublicProfile;
  myPrivateKey: CryptoKey;
  isOwner: boolean;
  isAdmin: boolean;
  profilesMap: Record<string, PublicProfile>;
  onBackMobile: () => void;
  onStartPrivateChat: (peer: PublicProfile) => void;
  onOpenReport: (params: {
    reportedUserId: string;
    reportedUserName: string;
    chatId: string;
    messageId: string;
    evidenceText: string;
  }) => void;
  onOwnerDeleteChat: (chat: ChatRoom) => Promise<void>;
}

const QUICK_EMOJIS = ['😊', '🔥', '🙌', '❤️', '✨', '👍', '🎉', '😍', '🙏', '💯', '🚀', '🛡️'];

function formatTime(ts: ChatMessage['createdAt']): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Now';
  const d = ts.toDate();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

export const ChatView: React.FC<ChatViewProps> = ({
  chat,
  me,
  myPrivateKey,
  isOwner,
  isAdmin,
  profilesMap,
  onBackMobile,
  onStartPrivateChat,
  onOpenReport,
  onOwnerDeleteChat,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [members, setMembers] = useState<ChatMember[]>([]);
  const [decryptedTexts, setDecryptedTexts] = useState<Record<string, string>>({});
  const [mediaCache, setMediaCache] = useState<
    Record<string, { dataUrl: string; mimeType: string; fileName: string }>
  >({});
  const [roomKey, setRoomKey] = useState<CryptoKey | null>(null);
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [showSafetyInfo, setShowSafetyInfo] = useState(false);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showVideoRecorder, setShowVideoRecorder] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<{
    dataUrl: string;
    mimeType: string;
    fileName: string;
  } | null>(null);
  const [errorBanner, setErrorBanner] = useState('');

  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const peerProfile = useMemo(() => {
    if (chat.type !== 'private') return null;
    const peerUid = chat.participantA === me.uid ? chat.participantB : chat.participantA;
    return profilesMap[peerUid] || null;
  }, [chat, me.uid, profilesMap]);

  const myMemberRecord = useMemo(
    () => members.find((m) => m.uid === me.uid) || null,
    [members, me.uid]
  );

  const isMember = Boolean(myMemberRecord) || chat.type === 'channel' || isAdmin;
  const canPost =
    me.status !== 'suspended' &&
    (chat.type === 'channel' ? isAdmin : Boolean(myMemberRecord) || isAdmin);

  // 1. Subscribe to chat members
  useEffect(() => {
    const membersPath = `chats/${chat.chatId}/members`;
    const q = query(collection(db, 'chats', chat.chatId, 'members'), limit(60));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ChatMember);
        setMembers(list);
      },
      (err) => {
        console.warn('Members listener error:', err);
      }
    );
    return unsub;
  }, [chat.chatId]);

  // 2. Subscribe to chat messages
  useEffect(() => {
    setMessages([]);
    setDecryptedTexts({});
    const messagesPath = `chats/${chat.chatId}/messages`;
    const q = query(
      collection(db, 'chats', chat.chatId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(80)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ChatMessage, 'id'>),
        }));
        setMessages(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, messagesPath);
      }
    );
    return unsub;
  }, [chat.chatId]);

  // 3. Resolve E2EE AES-256-GCM room key & safety number
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const key = await resolveChatAesKey({
          chat,
          myUid: me.uid,
          myPrivateKey,
          profilesMap,
          myMemberRecord,
        });
        if (active) setRoomKey(key);

        if (chat.type === 'private' && peerProfile?.publicKeyX && peerProfile?.publicKeyY) {
          const sn = await computePairSafetyNumber(
            me.publicKeyX,
            me.publicKeyY,
            peerProfile.publicKeyX,
            peerProfile.publicKeyY
          );
          if (active) setSafetyNumber(sn);
        } else if (active) {
          setSafetyNumber('');
        }
      } catch (err) {
        console.warn('Could not derive E2EE room key:', err);
        if (active) setRoomKey(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [chat, me.uid, me.publicKeyX, me.publicKeyY, myPrivateKey, profilesMap, myMemberRecord, peerProfile]);

  // 4. Decrypt incoming messages locally on client
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const m of messages) {
        if (m.deletedByOwner) {
          next[m.id] = 'Removed by Zoviyo Owner for policy violation.';
          continue;
        }
        if (!m.isEncrypted || !m.iv) {
          next[m.id] = m.ciphertext;
          continue;
        }
        if (!roomKey) {
          next[m.id] = '🔒 Encrypted message (keys syncing or private room)';
          continue;
        }
        try {
          next[m.id] = await decryptString(roomKey, m.ciphertext, m.iv);
        } catch {
          next[m.id] = '🔒 End-to-end encrypted payload (private to participants)';
        }
      }
      if (!cancelled) {
        setDecryptedTexts(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [messages, roomKey]);

  // 5. Lazily fetch & decrypt media blobs referenced by visible messages
  useEffect(() => {
    let cancelled = false;
    const missingMediaIds = messages
      .filter((m) => m.mediaId && !mediaCache[m.mediaId])
      .map((m) => m.mediaId);

    if (missingMediaIds.length === 0) return;

    (async () => {
      for (const mediaId of missingMediaIds) {
        const res = await fetchAndDecryptMedia(chat.chatId, mediaId, roomKey);
        if (!cancelled && res) {
          setMediaCache((prev) => ({ ...prev, [mediaId]: res }));
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [messages, chat.chatId, roomKey, mediaCache]);

  // Auto-scroll to latest message
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const effectiveRole: RoleLabel = isOwner ? 'owner' : isAdmin ? 'admin' : 'member';

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || sending || !canPost) return;
    setErrorBanner('');
    setSending(true);
    try {
      await sendChatMessage({
        chat,
        sender: me,
        senderEffectiveRole: effectiveRole,
        roomKey,
        type: 'text',
        text: draft,
      });
      setDraft('');
      setShowEmojiPicker(false);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleImagePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canPost) return;
    setErrorBanner('');
    setShowAttachMenu(false);
    setSending(true);
    try {
      const compressed = await compressChatImage(file);
      await sendChatMessage({
        chat,
        sender: me,
        senderEffectiveRole: effectiveRole,
        roomKey,
        type: 'image',
        text: draft.trim() || '',
        media: compressed,
      });
      setDraft('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send photo.');
    } finally {
      setSending(false);
    }
  };

  const handleVideoPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canPost) return;
    setErrorBanner('');
    setShowAttachMenu(false);
    setSending(true);
    try {
      const prepared = await prepareChatVideo(file);
      await sendChatMessage({
        chat,
        sender: me,
        senderEffectiveRole: effectiveRole,
        roomKey,
        type: 'video',
        text: draft.trim() || '',
        media: prepared,
      });
      setDraft('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send video.');
    } finally {
      setSending(false);
    }
  };

  const handleRecordedVideo = async (blob: Blob) => {
    setShowVideoRecorder(false);
    if (!canPost) return;
    setErrorBanner('');
    setSending(true);
    try {
      const prepared = await prepareChatVideo(blob, `video-note-${Date.now()}.webm`);
      await sendChatMessage({
        chat,
        sender: me,
        senderEffectiveRole: effectiveRole,
        roomKey,
        type: 'video',
        text: draft.trim() || '',
        media: prepared,
      });
      setDraft('');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not send video note.');
    } finally {
      setSending(false);
    }
  };

  const handleJoinGroup = async () => {
    setJoining(true);
    setErrorBanner('');
    try {
      await joinPublicGroup(me, chat);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not join group.');
    } finally {
      setJoining(false);
    }
  };

  const onlineMembers = useMemo(() => {
    const memberProfiles = members
      .map((m) => profilesMap[m.uid])
      .filter((p): p is PublicProfile => Boolean(p));
    if (memberProfiles.length > 0) return memberProfiles;
    return Object.values(profilesMap).slice(0, 10);
  }, [members, profilesMap]);

  const onlineCount = onlineMembers.filter((m) => m.isOnline).length;
  const headerTitle =
    chat.type === 'private' && peerProfile ? peerProfile.displayName : chat.title;

  return (
    <div className="flex flex-col h-full bg-[#FAF8F7]">
      {/* Chat Header */}
      <div className="bg-white border-b border-[#ECE5E2] px-4 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to chats"
            className="lg:hidden w-10 h-10 -ml-1 rounded-xl hover:bg-[#FAF8F7] flex items-center justify-center text-[#1D1719] cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <Avatar
            name={headerTitle}
            photoDataUrl={
              chat.type === 'private' && peerProfile
                ? peerProfile.photoDataUrl
                : chat.photoDataUrl
            }
            avatarColor={
              chat.type === 'private' && peerProfile
                ? peerProfile.avatarColor
                : chat.avatarColor
            }
            size="sm"
            isOnline={chat.type === 'private' ? peerProfile?.isOnline : undefined}
          />

          <div className="min-w-0">
            <h2 className="font-display font-bold text-[#1D1719] text-base leading-tight truncate">
              {headerTitle}
            </h2>
            <div className="text-xs text-[#6E6267] flex items-center gap-1.5 truncate">
              {chat.type === 'channel' ? (
                <>
                  <span>Official Channel</span>
                  <span aria-hidden="true">·</span>
                  <span>Admin Broadcast</span>
                </>
              ) : chat.type === 'private' ? (
                <>
                  <span>End-to-End Encrypted</span>
                  <span aria-hidden="true">·</span>
                  <span>{peerProfile?.isOnline ? 'Online' : 'Private DM'}</span>
                </>
              ) : (
                <>
                  <span>{chat.isPublic ? 'Community Group' : 'Private Group'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{Math.max(members.length, chat.memberCount || 1)} members</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{onlineCount} online</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowSafetyInfo((v) => !v)}
            title="Encryption & Safety Info"
            className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
              showSafetyInfo
                ? 'bg-[#FFF0F3] text-[#F4376D]'
                : 'text-[#6E6267] hover:bg-[#FAF8F7] hover:text-[#1D1719]'
            }`}
          >
            {chat.type === 'channel' ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
          </button>

          {isAdmin && chat.chatId !== 'zoviyo_admin_channel' && (
            <button
              type="button"
              onClick={() => onOwnerDeleteChat(chat)}
              title="Owner Delete Entire Chat"
              className="w-10 h-10 rounded-xl flex items-center justify-center text-[#C8233F] hover:bg-red-50 cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Expandable E2EE Verification & Safety Drawer */}
      {showSafetyInfo && (
        <div className="bg-white border-b border-[#ECE5E2] px-4 py-3.5 text-xs space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#1D1719] flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#F4376D]" />
              {chat.type === 'channel'
                ? 'Official Verified Broadcast Channel'
                : 'End-to-End Encryption Active (AES-256-GCM)'}
            </span>
            <button
              type="button"
              onClick={() => setShowSafetyInfo(false)}
              className="text-[#6E6267] hover:text-[#1D1719] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {safetyNumber && (
            <div className="rounded-xl bg-[#FAF8F7] border border-[#ECE5E2] px-3 py-2 flex items-center justify-between gap-2">
              <span className="text-[#6E6267]">Safety Number</span>
              <span className="font-mono-code text-[11px] font-semibold text-[#1D1719]">
                {safetyNumber}
              </span>
            </div>
          )}
          <p className="text-[#6E6267] leading-relaxed">
            {chat.type === 'channel'
              ? 'Only the Zoviyo Owner and verified Admins can post announcements here.'
              : 'Messages, photos, and videos are encrypted on your device before sync. If someone engages in illegal activity, tap the flag icon on their message to send a verified report to the Owner for immediate deletion and account suspension.'}
          </p>
        </div>
      )}

      {/* Members Online Strip (matching Zoviyo mockup for Groups & Channels) */}
      {chat.type !== 'private' && onlineMembers.length > 0 && (
        <div className="bg-[#FAF8F7] border-b border-[#EFEAE7] px-4 py-3 shrink-0">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[#1D1719]">Members Online</span>
            <span className="text-[11px] text-[#6E6267] tabular-nums">
              Tap a member to start private E2EE chat
            </span>
          </div>
          <div className="flex items-center gap-4 overflow-x-auto no-scrollbar pb-0.5">
            {onlineMembers.slice(0, 12).map((member) => (
              <button
                key={member.uid}
                type="button"
                onClick={() => {
                  if (member.uid !== me.uid) onStartPrivateChat(member);
                }}
                className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer"
              >
                <Avatar
                  name={member.displayName}
                  photoDataUrl={member.photoDataUrl}
                  avatarColor={member.avatarColor}
                  size="md"
                  isOnline={member.isOnline}
                  className="group-hover:scale-105 transition-transform"
                />
                <div className="text-[11px] leading-tight text-center max-w-[74px] truncate">
                  <span className="font-semibold text-[#1D1719]">
                    {member.displayName.split(' ')[0]}
                  </span>
                  <span className="text-[#85787D]">
                    {' '}
                    ·{' '}
                    {member.roleLabel === 'owner'
                      ? 'Owner'
                      : member.roleLabel === 'admin'
                        ? 'Admin'
                        : member.isOnline
                          ? 'Online'
                          : 'Offline'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Messages Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
        {chat.type === 'channel' && (
          <div className="rounded-2xl bg-[#FFF4F2] border border-[#FFD6CE] px-4 py-3 flex items-start gap-2.5 text-xs text-[#7D2B36]">
            <ShieldAlert className="w-4 h-4 text-[#C8233F] shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="font-semibold text-[#C8233F]">Warning — No Illegal Activity:</strong>{' '}
              Zoviyo enforces zero tolerance against illegal content, scams, and harassment. Violating chats are deleted by the Owner immediately.
            </p>
          </div>
        )}

        {messages.length === 0 && (
          <div className="py-16 text-center space-y-2 max-w-xs mx-auto">
            <div className="w-12 h-12 rounded-2xl zoviyo-gradient text-white flex items-center justify-center mx-auto">
              <Lock className="w-5 h-5" />
            </div>
            <h3 className="font-display font-bold text-[#1D1719] text-base">
              {chat.type === 'channel' ? 'No announcements yet' : 'Encrypted conversation ready'}
            </h3>
            <p className="text-xs text-[#6E6267] leading-relaxed">
              {chat.type === 'channel'
                ? 'Official updates from the Zoviyo Owner and Admins will appear here.'
                : 'Send a text, compressed photo, or quick video note. Everything is encrypted end-to-end.'}
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isMine = msg.senderId === me.uid;
          const senderProfile = profilesMap[msg.senderId];
          const textBody = decryptedTexts[msg.id] ?? (msg.isEncrypted ? 'Decrypting...' : msg.ciphertext);
          const media = msg.mediaId ? mediaCache[msg.mediaId] : null;

          return (
            <div
              key={msg.id}
              className={`flex items-end gap-2.5 group ${isMine ? 'justify-end' : 'justify-start'}`}
            >
              {!isMine && (
                <button
                  type="button"
                  onClick={() => {
                    if (senderProfile && senderProfile.uid !== me.uid) {
                      onStartPrivateChat(senderProfile);
                    }
                  }}
                  className="self-start mt-1 cursor-pointer shrink-0"
                  title={`Chat privately with ${msg.senderName}`}
                >
                  <Avatar
                    name={senderProfile?.displayName || msg.senderName}
                    photoDataUrl={senderProfile?.photoDataUrl}
                    avatarColor={senderProfile?.avatarColor}
                    size="xs"
                  />
                </button>
              )}

              <div className={`max-w-[82%] sm:max-w-[70%] flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                {!isMine && (
                  <div className="flex items-center gap-1.5 ml-1 mb-1 text-xs">
                    <span className="font-semibold text-[#D9534F]">{msg.senderName}</span>
                    {msg.senderRole !== 'member' && (
                      <span className="text-[#85787D] font-medium">
                        · {msg.senderRole === 'owner' ? 'Owner' : 'Admin'}
                      </span>
                    )}
                  </div>
                )}

                <div
                  className={`rounded-2xl px-3.5 py-2.5 shadow-[0_1px_2px_rgba(29,23,25,0.04)] ${
                    isMine
                      ? 'zoviyo-bubble-out text-white rounded-br-md'
                      : 'bg-[#EFEAE7] text-[#1D1719] rounded-bl-md'
                  }`}
                >
                  {/* Media Attachment */}
                  {msg.mediaId && (
                    <div className="mb-2">
                      {!media ? (
                        <div
                          className={`rounded-xl px-3 py-6 text-xs text-center ${
                            isMine ? 'bg-white/15 text-white/90' : 'bg-white/70 text-[#6E6267]'
                          }`}
                        >
                          Decrypting {msg.type === 'video' ? 'video' : 'photo'}...
                        </div>
                      ) : msg.type === 'video' || media.mimeType.startsWith('video/') ? (
                        <video
                          src={media.dataUrl}
                          controls
                          playsInline
                          className="rounded-xl max-h-64 w-full bg-black object-contain"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLightboxMedia(media)}
                          className="block rounded-xl overflow-hidden cursor-pointer focus:outline-none"
                        >
                          <img
                            src={media.dataUrl}
                            alt={media.fileName}
                            referrerPolicy="no-referrer"
                            className="max-h-64 w-auto rounded-xl object-cover"
                          />
                        </button>
                      )}
                    </div>
                  )}

                  {textBody && (
                    <p className="text-[14.5px] leading-relaxed whitespace-pre-wrap break-words">
                      {textBody}
                    </p>
                  )}

                  <div
                    className={`mt-1 flex items-center justify-end gap-1.5 text-[10.5px] font-mono-code ${
                      isMine ? 'text-white/80' : 'text-[#85787D]'
                    }`}
                  >
                    {msg.isEncrypted && <Lock className="w-2.5 h-2.5 opacity-80" />}
                    <span>{formatTime(msg.createdAt)}</span>
                    {isMine && <CheckCheck className="w-3.5 h-3.5" />}
                  </div>
                </div>

                {/* Subtle message actions (Report illegal activity / Owner or Sender delete) */}
                <div
                  className={`flex items-center gap-2 mt-1 px-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity ${
                    isMine ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {!isMine && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReport({
                          reportedUserId: msg.senderId,
                          reportedUserName: msg.senderName,
                          chatId: chat.chatId,
                          messageId: msg.id,
                          evidenceText: textBody,
                        })
                      }
                      className="text-[11px] font-medium text-[#85787D] hover:text-[#C8233F] flex items-center gap-1 cursor-pointer"
                    >
                      <Flag className="w-3 h-3" /> Report
                    </button>
                  )}
                  {(isMine || isAdmin) && (
                    <button
                      type="button"
                      onClick={() =>
                        deleteSingleMessage({
                          actor: me,
                          isAdminAction: isAdmin && !isMine,
                          chatId: chat.chatId,
                          message: msg,
                        })
                      }
                      className="text-[11px] font-medium text-[#85787D] hover:text-[#C8233F] flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      {isAdmin && !isMine ? 'Owner Delete' : 'Delete'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Error Toast */}
      {errorBanner && (
        <div className="mx-4 mb-2 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Composer / Join Bar / Channel Read-Only Notice */}
      <div className="bg-white border-t border-[#ECE5E2] px-3 py-2.5 shrink-0 relative">
        {!isMember && chat.isPublic && chat.type === 'group' ? (
          <button
            type="button"
            onClick={handleJoinGroup}
            disabled={joining}
            className="w-full h-11 rounded-2xl zoviyo-gradient text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            {joining ? 'Joining encrypted group...' : 'Join Encrypted Group to Chat'}
          </button>
        ) : !canPost ? (
          <div className="h-11 rounded-2xl bg-[#FAF8F7] border border-[#ECE5E2] px-4 flex items-center justify-center gap-2 text-xs text-[#6E6267]">
            <ShieldCheck className="w-4 h-4 text-[#F4376D]" />
            {me.status === 'suspended'
              ? 'Your account is suspended from sending messages.'
              : 'Official Admin Channel · Only the Owner and Admins can post broadcasts.'}
          </div>
        ) : (
          <>
            {/* Attachment Popover */}
            {showAttachMenu && (
              <div className="absolute bottom-16 left-3 bg-white rounded-2xl shadow-lg border border-[#ECE5E2] p-2 w-56 space-y-1 z-20">
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-[#FAF8F7] text-left text-sm font-medium text-[#1D1719] flex items-center gap-2.5 cursor-pointer"
                >
                  <ImageIcon className="w-4 h-4 text-[#FF7849]" />
                  Send Encrypted Photo
                </button>
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-[#FAF8F7] text-left text-sm font-medium text-[#1D1719] flex items-center gap-2.5 cursor-pointer"
                >
                  <Film className="w-4 h-4 text-[#F4376D]" />
                  Upload Short Video
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAttachMenu(false);
                    setShowVideoRecorder(true);
                  }}
                  className="w-full px-3 py-2.5 rounded-xl hover:bg-[#FAF8F7] text-left text-sm font-medium text-[#1D1719] flex items-center gap-2.5 cursor-pointer"
                >
                  <Video className="w-4 h-4 text-[#EC4899]" />
                  Record Video Note
                </button>
              </div>
            )}

            {/* Emoji Picker Popover */}
            {showEmojiPicker && (
              <div className="absolute bottom-16 right-14 bg-white rounded-2xl shadow-lg border border-[#ECE5E2] p-2.5 grid grid-cols-6 gap-1.5 z-20">
                {QUICK_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setDraft((prev) => `${prev}${em}`)}
                    className="w-9 h-9 rounded-xl hover:bg-[#FAF8F7] text-lg flex items-center justify-center cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              onChange={handleImagePicked}
              className="hidden"
            />
            <input
              ref={videoInputRef}
              type="file"
              accept="video/*"
              onChange={handleVideoPicked}
              className="hidden"
            />

            <form onSubmit={handleSendText} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAttachMenu((v) => !v);
                  setShowEmojiPicker(false);
                }}
                aria-label="Attach image or video"
                className={`w-11 h-11 rounded-full border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                  showAttachMenu
                    ? 'border-[#F4376D] bg-[#FFF0F3] text-[#F4376D]'
                    : 'border-[#E6DFDC] text-[#6E6267] hover:text-[#1D1719] hover:bg-[#FAF8F7]'
                }`}
              >
                <Plus className="w-5 h-5" />
              </button>

              <div className="flex-1 flex items-center bg-[#F3EFED] rounded-full px-4 h-11 gap-2">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={
                    chat.type === 'channel'
                      ? 'Broadcast official announcement...'
                      : 'Type an encrypted message...'
                  }
                  disabled={sending}
                  className="flex-1 bg-transparent text-sm text-[#1D1719] placeholder:text-[#8B7E83] focus:outline-none min-w-0"
                />
                <button
                  type="button"
                  onClick={() => {
                    setShowEmojiPicker((v) => !v);
                    setShowAttachMenu(false);
                  }}
                  aria-label="Insert emoji"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#6E6267] hover:text-[#1D1719] cursor-pointer shrink-0"
                >
                  <Smile className="w-5 h-5" />
                </button>
              </div>

              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label="Send message"
                className="w-11 h-11 rounded-full zoviyo-gradient text-white flex items-center justify-center shrink-0 shadow-sm hover:opacity-95 active:scale-95 transition-all cursor-pointer disabled:opacity-45"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        )}
      </div>

      {/* Quick Video Note Recorder */}
      {showVideoRecorder && (
        <VideoRecorderModal
          onClose={() => setShowVideoRecorder(false)}
          onRecorded={handleRecordedVideo}
        />
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxMedia(null)}
            className="absolute top-4 right-4 w-11 h-11 rounded-full bg-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxMedia.dataUrl}
            alt={lightboxMedia.fileName}
            referrerPolicy="no-referrer"
            className="max-w-full max-h-[85vh] rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};
