import React, { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import {
  Ban,
  Hash,
  Lock,
  LogOut,
  MessageCircle,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAPPED_OWNER_EMAIL,
  db,
  handleFirestoreError,
  OFFICIAL_ADMIN_CHANNEL_ID,
  OperationType,
} from './lib/firebase';
import {
  ensureOfficialChannelsExist,
  loadUserVaultAndProfile,
  ownerDeleteChatRoom,
  startOrOpenPrivateChat,
  updateMyProfile,
} from './lib/chatService';
import { ChatRoom, PublicProfile, UserChatRef } from './types/zoviyo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthVaultGate } from './components/AuthVaultGate';
import { Avatar } from './components/Avatar';
import { ChatView } from './components/ChatView';
import { CreateRoomModal } from './components/CreateRoomModal';
import { ReportModal } from './components/ReportModal';
import { AdminPanel } from './components/AdminPanel';
import { ProfilePanel } from './components/ProfilePanel';

type TopSection = 'chats' | 'channels' | 'members' | 'admin' | 'profile';

function formatShortTime(ts: ChatRoom['lastMessageAt']): string {
  if (!ts || typeof ts.toDate !== 'function') return '';
  const d = ts.toDate();
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function ZoviyoAppInner() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [loadingVault, setLoadingVault] = useState(false);

  const [vaultData, setVaultData] = useState<{
    secretCodeHash: string;
    secretCodeSalt: string;
    encryptedPrivateKey: string;
    privateKeyIv: string;
    email: string;
  } | null>(null);
  const [existingProfile, setExistingProfile] = useState<PublicProfile | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  // Unlocked session state
  const [unlocked, setUnlocked] = useState(false);
  const [myProfile, setMyProfile] = useState<PublicProfile | null>(null);
  const [myPrivateKey, setMyPrivateKey] = useState<CryptoKey | null>(null);
  const [myPrivateKeyJwk, setMyPrivateKeyJwk] = useState<JsonWebKey | null>(null);

  // Live Firestore collections
  const [allProfiles, setAllProfiles] = useState<PublicProfile[]>([]);
  const [publicChats, setPublicChats] = useState<ChatRoom[]>([]);
  const [myChatRefs, setMyChatRefs] = useState<UserChatRef[]>([]);
  const [privateChatsMap, setPrivateChatsMap] = useState<Record<string, ChatRoom>>({});
  const [adminAllChats, setAdminAllChats] = useState<ChatRoom[]>([]);

  // UI Navigation
  const [activeSection, setActiveSection] = useState<TopSection>('chats');
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createDefaultMode, setCreateDefaultMode] = useState<'group' | 'channel'>('group');
  const [reportTarget, setReportTarget] = useState<{
    reportedUserId: string;
    reportedUserName: string;
    chatId: string;
    messageId: string;
    evidenceText: string;
  } | null>(null);
  const [toast, setToast] = useState('');

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3800);
  };

  // 1. Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setUnlocked(false);
        setMyProfile(null);
        setMyPrivateKey(null);
        setMyPrivateKeyJwk(null);
        setVaultData(null);
        setExistingProfile(null);
        setIsAdmin(false);
        setIsOwner(false);
        return;
      }

      setLoadingVault(true);
      try {
        const res = await loadUserVaultAndProfile(user.uid);
        setExistingProfile(res.profile);
        setVaultData(res.vaultData);
        const ownerMatch =
          res.isOwner || user.email?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase();
        setIsOwner(ownerMatch);
        setIsAdmin(ownerMatch || res.isAdmin);
      } catch (err) {
        console.error('Error loading user vault:', err);
      } finally {
        setLoadingVault(false);
      }
    });
    return unsub;
  }, []);

  // 2. Live listener on my own profile once unlocked + online presence
  const uid = firebaseUser?.uid;
  useEffect(() => {
    if (!unlocked || !uid) return;

    void updateMyProfile(uid, { isOnline: true }).catch(() => undefined);

    const unsubMe = onSnapshot(
      doc(db, 'publicProfiles', uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as PublicProfile;
          setMyProfile(data);
          setExistingProfile(data);
          if (data.roleLabel === 'admin') setIsAdmin(true);
          if (data.roleLabel === 'owner') {
            setIsOwner(true);
            setIsAdmin(true);
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `publicProfiles/${uid}`)
    );

    const handleBeforeUnload = () => {
      void updateMyProfile(uid, { isOnline: false }).catch(() => undefined);
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      unsubMe();
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [unlocked, uid]);

  // 3. Subscribe to verified Zoviyo directory, public chats/channels, and user inbox refs
  useEffect(() => {
    if (!unlocked || !uid) return;

    const qProfiles = isAdmin
      ? query(collection(db, 'publicProfiles'), limit(80))
      : query(
          collection(db, 'publicProfiles'),
          where('acceptedSafetyPolicy', '==', true),
          limit(80)
        );

    const unsubProfiles = onSnapshot(
      qProfiles,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as PublicProfile)
          .sort((a, b) => {
            if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
            return a.displayName.localeCompare(b.displayName);
          });
        setAllProfiles(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'publicProfiles')
    );

    const qPublicChats = query(
      collection(db, 'chats'),
      where('isPublic', '==', true),
      limit(50)
    );
    const unsubPublicChats = onSnapshot(
      qPublicChats,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as ChatRoom)
          .sort(
            (a, b) =>
              (b.lastMessageAt?.toMillis?.() || 0) - (a.lastMessageAt?.toMillis?.() || 0)
          );
        setPublicChats(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'chats')
    );

    const qMyRooms = query(
      collection(db, 'userChats', uid, 'rooms'),
      orderBy('lastMessageAt', 'desc'),
      limit(50)
    );
    const unsubMyRooms = onSnapshot(
      qMyRooms,
      (snap) => {
        setMyChatRefs(snap.docs.map((d) => d.data() as UserChatRef));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `userChats/${uid}/rooms`)
    );

    // For private chats where user is participantA or participantB, listen cleanly
    const qPartA = query(collection(db, 'chats'), where('participantA', '==', uid), limit(40));
    const qPartB = query(collection(db, 'chats'), where('participantB', '==', uid), limit(40));

    const unsubPartA = onSnapshot(
      qPartA,
      (snap) => {
        setPrivateChatsMap((prev) => {
          const next = { ...prev };
          for (const d of snap.docs) {
            next[d.id] = d.data() as ChatRoom;
          }
          return next;
        });
      },
      (err) => console.warn('participantA listener:', err)
    );

    const unsubPartB = onSnapshot(
      qPartB,
      (snap) => {
        setPrivateChatsMap((prev) => {
          const next = { ...prev };
          for (const d of snap.docs) {
            next[d.id] = d.data() as ChatRoom;
          }
          return next;
        });
      },
      (err) => console.warn('participantB listener:', err)
    );

    let unsubAdminChats: (() => void) | undefined;
    if (isAdmin) {
      const qAll = query(collection(db, 'chats'), limit(80));
      unsubAdminChats = onSnapshot(
        qAll,
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as ChatRoom)
            .sort(
              (a, b) =>
                (b.lastMessageAt?.toMillis?.() || 0) - (a.lastMessageAt?.toMillis?.() || 0)
            );
          setAdminAllChats(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'chats')
      );
    }

    return () => {
      unsubProfiles();
      unsubPublicChats();
      unsubMyRooms();
      unsubPartA();
      unsubPartB();
      unsubAdminChats?.();
    };
  }, [unlocked, uid, isAdmin]);

  // Also subscribe to any invite-only group rooms referenced in myChatRefs
  const privateGroupIds = useMemo(() => {
    const publicSet = new Set(publicChats.map((c) => c.chatId));
    return myChatRefs
      .filter((r) => r.type === 'group' && !publicSet.has(r.chatId))
      .map((r) => r.chatId);
  }, [myChatRefs, publicChats]);

  useEffect(() => {
    if (!unlocked || privateGroupIds.length === 0) return;
    const unsubs = privateGroupIds.slice(0, 15).map((cid) =>
      onSnapshot(
        doc(db, 'chats', cid),
        (snap) => {
          if (snap.exists()) {
            setPrivateChatsMap((prev) => ({ ...prev, [cid]: snap.data() as ChatRoom }));
          }
        },
        () => undefined
      )
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [unlocked, privateGroupIds.join(',')]);

  const profilesMap = useMemo(() => {
    const map: Record<string, PublicProfile> = {};
    for (const p of allProfiles) {
      map[p.uid] = p;
    }
    if (myProfile) map[myProfile.uid] = myProfile;
    return map;
  }, [allProfiles, myProfile]);

  // Merge all accessible chats
  const allAccessibleChats = useMemo(() => {
    const byId = new Map<string, ChatRoom>();
    for (const c of publicChats) byId.set(c.chatId, c);
    for (const c of Object.values(privateChatsMap)) byId.set(c.chatId, c);
    if (isAdmin) {
      for (const c of adminAllChats) byId.set(c.chatId, c);
    }
    return Array.from(byId.values()).sort(
      (a, b) => (b.lastMessageAt?.toMillis?.() || 0) - (a.lastMessageAt?.toMillis?.() || 0)
    );
  }, [publicChats, privateChatsMap, adminAllChats, isAdmin]);

  const chatList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allAccessibleChats
      .filter((c) => c.type !== 'channel')
      .filter((c) => {
        if (!q) return true;
        const peerUid = c.participantA === uid ? c.participantB : c.participantA;
        const peerName = peerUid ? profilesMap[peerUid]?.displayName || '' : '';
        return (
          c.title.toLowerCase().includes(q) ||
          peerName.toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q)
        );
      });
  }, [allAccessibleChats, searchQuery, uid, profilesMap]);

  const channelList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allAccessibleChats
      .filter((c) => c.type === 'channel')
      .filter((c) => !q || c.title.toLowerCase().includes(q));
  }, [allAccessibleChats, searchQuery]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allProfiles.filter(
      (p) =>
        !q ||
        p.displayName.toLowerCase().includes(q) ||
        p.username.toLowerCase().includes(q)
    );
  }, [allProfiles, searchQuery]);

  const selectedChat = useMemo(
    () => allAccessibleChats.find((c) => c.chatId === selectedChatId) || null,
    [allAccessibleChats, selectedChatId]
  );

  // Auto-select first chat on desktop when nothing selected
  useEffect(() => {
    if (!unlocked || selectedChatId) return;
    if (window.innerWidth >= 1024 && allAccessibleChats.length > 0) {
      setSelectedChatId(allAccessibleChats[0].chatId);
    }
  }, [unlocked, selectedChatId, allAccessibleChats]);

  const handleStartPrivateChat = async (peer: PublicProfile) => {
    if (!myProfile || peer.uid === myProfile.uid) return;
    try {
      const room = await startOrOpenPrivateChat(myProfile, peer);
      setPrivateChatsMap((prev) => ({ ...prev, [room.chatId]: room }));
      setSelectedChatId(room.chatId);
      setActiveSection('chats');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not open private chat.');
    }
  };

  const handleOwnerDeleteChatFromHeader = async (chat: ChatRoom) => {
    if (!myProfile || !isAdmin) return;
    try {
      await ownerDeleteChatRoom({ actor: myProfile, chat });
      if (selectedChatId === chat.chatId) {
        setSelectedChatId(null);
      }
      showToast(`Deleted "${chat.title}" permanently.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete chat.');
    }
  };

  const handleSignOut = async () => {
    if (uid) {
      await updateMyProfile(uid, { isOnline: false }).catch(() => undefined);
    }
    await signOut(auth);
  };

  const handleLockVault = () => {
    setUnlocked(false);
    setMyPrivateKey(null);
    setMyPrivateKeyJwk(null);
  };

  // Loading state
  if (!authReady || loadingVault) {
    return (
      <div className="min-h-screen bg-[#FAF8F7] flex flex-col items-center justify-center gap-4">
        <div className="w-14 h-14 rounded-2xl zoviyo-gradient text-white flex items-center justify-center shadow-lg">
          <MessageCircle className="w-7 h-7" />
        </div>
        <div className="font-display font-bold text-lg text-[#1D1719]">Loading Zoviyo...</div>
      </div>
    );
  }

  // Login / Signup / Secret Passcode Vault Gate
  if (!firebaseUser || !unlocked || !myProfile || !myPrivateKey || !myPrivateKeyJwk) {
    return (
      <AuthVaultGate
        firebaseUser={firebaseUser}
        vaultData={vaultData}
        existingProfile={existingProfile}
        existingIsAdmin={isAdmin}
        existingIsOwner={isOwner}
        onUnlocked={(res) => {
          setMyProfile(res.profile);
          setExistingProfile(res.profile);
          setMyPrivateKey(res.privateKey);
          setMyPrivateKeyJwk(res.privateKeyJwk);
          setIsOwner(res.isOwner);
          setIsAdmin(res.isAdmin);
          setUnlocked(true);
          if (res.isOwner) {
            void ensureOfficialChannelsExist({
              uid: res.profile.uid,
              displayName: res.profile.displayName,
            });
          }
        }}
      />
    );
  }

  // Suspended Account Lockout Screen (for non-owners banned for illegal activity)
  if (myProfile.status === 'suspended' && !isOwner) {
    return (
      <div className="min-h-screen bg-[#FAF8F7] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-red-200 p-8 text-center space-y-4 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-[#C8233F] text-white flex items-center justify-center mx-auto">
            <Ban className="w-7 h-7" />
          </div>
          <h2 className="font-display text-2xl font-bold text-[#1D1719]">Account Suspended</h2>
          <p className="text-sm text-[#6E6267] leading-relaxed">
            Your Zoviyo account has been suspended by the Owner under our Zero-Tolerance Illegal Activity Policy.
          </p>
          {myProfile.warningNote && (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs text-[#C8233F]">
              {myProfile.warningNote}
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full h-12 rounded-2xl bg-[#1D1719] text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </div>
    );
  }

  const getChatDisplayTitle = (chat: ChatRoom) => {
    if (chat.type === 'private') {
      const peerUid = chat.participantA === myProfile.uid ? chat.participantB : chat.participantA;
      return profilesMap[peerUid]?.displayName || chat.title;
    }
    return chat.title;
  };

  const getChatAvatarProps = (chat: ChatRoom) => {
    if (chat.type === 'private') {
      const peerUid = chat.participantA === myProfile.uid ? chat.participantB : chat.participantA;
      const peer = profilesMap[peerUid];
      return {
        name: peer?.displayName || chat.title,
        photoDataUrl: peer?.photoDataUrl,
        avatarColor: peer?.avatarColor || chat.avatarColor,
        isOnline: peer?.isOnline,
      };
    }
    return {
      name: chat.title,
      photoDataUrl: chat.photoDataUrl,
      avatarColor: chat.avatarColor,
      isOnline: undefined,
    };
  };

  const showMobileMainPanel =
    activeSection === 'admin' ||
    activeSection === 'profile' ||
    Boolean(selectedChat && (activeSection === 'chats' || activeSection === 'channels'));

  return (
    <div className="h-screen w-full flex flex-col lg:flex-row bg-[#FAF8F7] overflow-hidden">
      {/* LEFT NAVIGATION & LIST COLUMN (Full screen on mobile when no chat open; 380px sidebar on desktop) */}
      <aside
        className={`w-full lg:w-[390px] xl:w-[410px] shrink-0 flex flex-col bg-[#FAF8F7] lg:border-r lg:border-[#ECE5E2] h-full ${
          showMobileMainPanel ? 'hidden lg:flex' : 'flex'
        }`}
      >
        {/* Vibrant Coral-Rose Zoviyo Header (faithful to attached Zoviyo design) */}
        <div className="zoviyo-gradient text-white px-5 pt-4 pb-8 relative shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center">
                <MessageCircle className="w-5 h-5 text-white" />
              </div>
              <span className="font-display text-2xl font-bold tracking-tight whitespace-nowrap">
                Zoviyo
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSearchOpen((v) => !v);
                  if (searchOpen) setSearchQuery('');
                }}
                aria-label="Search chats and members"
                className="w-10 h-10 rounded-xl hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Search className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateDefaultMode(activeSection === 'channels' && isAdmin ? 'channel' : 'group');
                  setShowCreateModal(true);
                }}
                aria-label="New group or channel"
                title="Create Group / Channel"
                className="w-10 h-10 rounded-xl hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Plus className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={handleLockVault}
                aria-label="Lock app with Secret Code"
                title="Lock Vault with Secret Code"
                className="w-10 h-10 rounded-xl hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
              >
                <Lock className="w-4 h-4" />
              </button>
            </div>
          </div>

          {searchOpen && (
            <div className="mt-3 relative">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search chats, channels, or @members..."
                autoFocus
                className="w-full h-10 rounded-xl bg-white/20 backdrop-blur-sm placeholder:text-white/75 text-white text-sm px-3.5 pr-9 focus:outline-none focus:bg-white/25"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-white/80 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Floating Frosted Mode Switcher Bar (overlapping header bottom, matching Zoviyo mockup) */}
        <div className="px-4 -mt-5 z-10 shrink-0">
          <div className="bg-white/95 backdrop-blur-md rounded-2xl p-1.5 shadow-sm border border-[#ECE5E2] flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveSection('chats')}
              className={`flex-1 min-w-[92px] h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                activeSection === 'chats'
                  ? 'zoviyo-gradient text-white shadow-sm'
                  : 'bg-[#F3EFED] text-[#3B3235] hover:bg-[#EAE3E0]'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" />
              Chats
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSection('channels');
                const official = channelList.find((c) => c.chatId === OFFICIAL_ADMIN_CHANNEL_ID) || channelList[0];
                if (official && window.innerWidth >= 1024) {
                  setSelectedChatId(official.chatId);
                }
              }}
              className={`flex-1 min-w-[110px] h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                activeSection === 'channels'
                  ? 'zoviyo-gradient text-white shadow-sm'
                  : 'bg-[#F3EFED] text-[#3B3235] hover:bg-[#EAE3E0]'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              Admin Channel
            </button>

            <button
              type="button"
              onClick={() => setActiveSection('members')}
              className={`flex-1 min-w-[92px] h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all ${
                activeSection === 'members'
                  ? 'zoviyo-gradient text-white shadow-sm'
                  : 'bg-[#F3EFED] text-[#3B3235] hover:bg-[#EAE3E0]'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              Members
            </button>

            {isAdmin && (
              <button
                type="button"
                onClick={() => setActiveSection('admin')}
                className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  activeSection === 'admin'
                    ? 'bg-[#1D1719] text-white shadow-sm'
                    : 'bg-[#FFF0F3] text-[#C8233F] hover:bg-[#FFE2E8]'
                }`}
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                Owner
              </button>
            )}
          </div>
        </div>

        {/* Warning Banner if User Was Warned */}
        {myProfile.status === 'warned' && (
          <div className="mx-4 mt-3 rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span className="leading-snug">
              <strong>Owner Warning:</strong> {myProfile.warningNote || 'Follow Zoviyo no-illegal-activity rules.'}
            </span>
          </div>
        )}

        {/* Members Online Strip inside Sidebar (matching Zoviyo mockup) */}
        {activeSection === 'chats' && allProfiles.length > 0 && (
          <div className="px-4 pt-4 pb-2 shrink-0">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-[#1D1719]">Members Online</span>
              <span className="text-[11px] text-[#85787D] tabular-nums">
                {allProfiles.filter((p) => p.isOnline).length} online
              </span>
            </div>
            <div className="flex items-center gap-3.5 overflow-x-auto no-scrollbar pb-1">
              {allProfiles.slice(0, 12).map((member) => (
                <button
                  key={member.uid}
                  type="button"
                  onClick={() => {
                    if (member.uid === myProfile.uid) {
                      setActiveSection('profile');
                    } else {
                      void handleStartPrivateChat(member);
                    }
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
                  <span className="text-[11px] max-w-[66px] truncate text-[#1D1719] font-medium">
                    {member.displayName.split(' ')[0]}
                    {member.roleLabel !== 'member' && (
                      <span className="text-[#85787D] font-normal">
                        {' '}
                        · {member.roleLabel === 'owner' ? 'Owner' : 'Admin'}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Scrollable List Content */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 pb-20 lg:pb-4">
          {activeSection === 'chats' && (
            <>
              <div className="px-2 py-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#6E6267]">
                  Private & Group Chats
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCreateDefaultMode('group');
                    setShowCreateModal(true);
                  }}
                  className="text-xs font-semibold text-[#F4376D] hover:underline cursor-pointer"
                >
                  + New Group
                </button>
              </div>

              {chatList.length === 0 ? (
                <div className="mx-1 mt-2 bg-white rounded-2xl border border-[#ECE5E2] p-6 text-center space-y-2.5">
                  <Lock className="w-6 h-6 text-[#F4376D] mx-auto" />
                  <div className="text-sm font-bold text-[#1D1719]">Start an encrypted chat</div>
                  <p className="text-xs text-[#6E6267] leading-relaxed">
                    Tap any member above for a private E2EE DM, or create a vibrant group chat.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateDefaultMode('group');
                      setShowCreateModal(true);
                    }}
                    className="h-10 px-4 rounded-xl zoviyo-gradient text-white text-xs font-semibold cursor-pointer"
                  >
                    Create Group Chat
                  </button>
                </div>
              ) : (
                chatList.map((chat) => {
                  const active = selectedChatId === chat.chatId;
                  const av = getChatAvatarProps(chat);
                  return (
                    <button
                      key={chat.chatId}
                      type="button"
                      onClick={() => setSelectedChatId(chat.chatId)}
                      className={`w-full px-3 py-3 rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-white shadow-sm ring-1 ring-[#F4376D]/25'
                          : 'hover:bg-white/75'
                      }`}
                    >
                      <Avatar
                        name={av.name}
                        photoDataUrl={av.photoDataUrl}
                        avatarColor={av.avatarColor}
                        size="md"
                        isOnline={av.isOnline}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-[#1D1719] truncate">
                            {getChatDisplayTitle(chat)}
                          </span>
                          <span className="text-[11px] font-mono-code text-[#85787D] shrink-0">
                            {formatShortTime(chat.lastMessageAt)}
                          </span>
                        </div>
                        <div className="text-xs text-[#6E6267] truncate mt-0.5 flex items-center gap-1">
                          <span>{chat.type === 'private' ? 'Private' : 'Group'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{chat.lastMessagePreview}</span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </>
          )}

          {activeSection === 'channels' && (
            <>
              <div className="px-2 py-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#6E6267]">Official Channels</span>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setCreateDefaultMode('channel');
                      setShowCreateModal(true);
                    }}
                    className="text-xs font-semibold text-[#F4376D] hover:underline cursor-pointer"
                  >
                    + New Channel
                  </button>
                )}
              </div>

              {channelList.length === 0 ? (
                <div className="mx-1 mt-2 bg-white rounded-2xl border border-[#ECE5E2] p-6 text-center space-y-2">
                  <ShieldCheck className="w-6 h-6 text-[#F4376D] mx-auto" />
                  <div className="text-sm font-bold text-[#1D1719]">No Admin Channels yet</div>
                  <p className="text-xs text-[#6E6267]">
                    Official Owner broadcast channels will appear here.
                  </p>
                </div>
              ) : (
                channelList.map((ch) => {
                  const active = selectedChatId === ch.chatId;
                  return (
                    <button
                      key={ch.chatId}
                      type="button"
                      onClick={() => setSelectedChatId(ch.chatId)}
                      className={`w-full px-3 py-3 rounded-2xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-white shadow-sm ring-1 ring-[#F4376D]/25'
                          : 'hover:bg-white/75'
                      }`}
                    >
                      <div className="w-12 h-12 rounded-full zoviyo-gradient text-white flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-[#1D1719] truncate">
                            {ch.title}
                          </span>
                          <span className="text-[11px] font-mono-code text-[#85787D] shrink-0">
                            {formatShortTime(ch.lastMessageAt)}
                          </span>
                        </div>
                        <div className="text-xs text-[#6E6267] truncate mt-0.5">
                          {ch.lastMessagePreview || ch.description}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </>
          )}

          {activeSection === 'members' && (
            <>
              <div className="px-2 py-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-[#6E6267]">
                  Verified Zoviyo Directory ({filteredMembers.length})
                </span>
              </div>
              {filteredMembers.map((member) => {
                const isSelf = member.uid === myProfile.uid;
                return (
                  <div
                    key={member.uid}
                    className="px-3 py-3 rounded-2xl bg-white/80 hover:bg-white border border-transparent hover:border-[#ECE5E2] flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={member.displayName}
                        photoDataUrl={member.photoDataUrl}
                        avatarColor={member.avatarColor}
                        size="md"
                        isOnline={member.isOnline}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#1D1719] truncate">
                          {member.displayName} {isSelf && '(You)'}
                        </div>
                        <div className="text-xs text-[#6E6267] truncate">
                          @{member.username} ·{' '}
                          {member.roleLabel === 'owner'
                            ? 'Owner'
                            : member.roleLabel === 'admin'
                              ? 'Admin'
                              : member.isOnline
                                ? 'Online'
                                : 'Member'}
                        </div>
                      </div>
                    </div>
                    {!isSelf && member.status !== 'suspended' && (
                      <button
                        type="button"
                        onClick={() => handleStartPrivateChat(member)}
                        className="h-9 px-3.5 rounded-xl zoviyo-gradient text-white text-xs font-semibold shrink-0 cursor-pointer"
                      >
                        Message
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Desktop Sidebar Footer Quick Profile Strip */}
        <div className="hidden lg:flex items-center justify-between px-4 py-3 bg-white border-t border-[#ECE5E2] shrink-0">
          <button
            type="button"
            onClick={() => setActiveSection('profile')}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
          >
            <Avatar
              name={myProfile.displayName}
              photoDataUrl={myProfile.photoDataUrl}
              avatarColor={myProfile.avatarColor}
              size="sm"
              isOnline
            />
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#1D1719] truncate">
                {myProfile.displayName}
              </div>
              <div className="text-[11px] text-[#6E6267] truncate">
                @{myProfile.username} · Profile & Secret Code
              </div>
            </div>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveSection(activeSection === 'admin' ? 'chats' : 'admin')}
              className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                activeSection === 'admin'
                  ? 'bg-[#1D1719] text-white'
                  : 'bg-[#FFF0F3] text-[#C8233F]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              Panel
            </button>
          )}
        </div>
      </aside>

      {/* RIGHT MAIN WORKSPACE (ChatView, AdminPanel, or ProfilePanel) */}
      <main
        className={`flex-1 flex flex-col h-full min-w-0 bg-[#FAF8F7] ${
          showMobileMainPanel ? 'flex' : 'hidden lg:flex'
        }`}
      >
        {/* Mobile Back Bar for Admin & Profile views */}
        {(activeSection === 'admin' || activeSection === 'profile') && (
          <div className="lg:hidden zoviyo-gradient px-4 py-3 text-white flex items-center justify-between shrink-0">
            <span className="font-display font-bold text-lg">
              {activeSection === 'admin' ? 'Owner Control Panel' : 'My Profile & Vault'}
            </span>
            <button
              type="button"
              onClick={() => {
                setSelectedChatId(null);
                setActiveSection('chats');
              }}
              className="h-9 px-3 rounded-xl bg-white/20 text-xs font-semibold cursor-pointer"
            >
              Back to Chats
            </button>
          </div>
        )}

        {activeSection === 'admin' && isAdmin ? (
          <AdminPanel
            me={myProfile}
            isOwner={isOwner}
            allProfiles={allProfiles}
            allChats={adminAllChats.length > 0 ? adminAllChats : allAccessibleChats}
            onInspectChat={(chat) => {
              setSelectedChatId(chat.chatId);
              setActiveSection(chat.type === 'channel' ? 'channels' : 'chats');
            }}
          />
        ) : activeSection === 'profile' ? (
          <ProfilePanel
            me={myProfile}
            privateKeyJwk={myPrivateKeyJwk}
            onLockVault={handleLockVault}
            onSignOut={handleSignOut}
          />
        ) : selectedChat ? (
          <ChatView
            chat={selectedChat}
            me={myProfile}
            myPrivateKey={myPrivateKey}
            isOwner={isOwner}
            isAdmin={isAdmin}
            profilesMap={profilesMap}
            onBackMobile={() => setSelectedChatId(null)}
            onStartPrivateChat={handleStartPrivateChat}
            onOpenReport={(t) => setReportTarget(t)}
            onOwnerDeleteChat={handleOwnerDeleteChatFromHeader}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center p-8 text-center">
            <div className="max-w-md space-y-4">
              <div className="w-16 h-16 rounded-3xl zoviyo-gradient text-white flex items-center justify-center mx-auto shadow-md shadow-[#F4376D]/20">
                <MessageCircle className="w-8 h-8" />
              </div>
              <h2 className="font-display text-2xl font-bold text-[#1D1719]">
                Welcome to Zoviyo
              </h2>
              <p className="text-sm text-[#6E6267] leading-relaxed">
                Select a conversation on the left, tap any member to open an end-to-end encrypted private chat, or create a new group chat.
              </p>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateDefaultMode('group');
                    setShowCreateModal(true);
                  }}
                  className="h-11 px-5 rounded-2xl zoviyo-gradient text-white font-semibold text-sm cursor-pointer shadow-sm"
                >
                  Create Group Chat
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSection('members')}
                  className="h-11 px-5 rounded-2xl bg-white border border-[#E6DFDC] text-[#1D1719] font-semibold text-sm cursor-pointer"
                >
                  Browse Members
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* MOBILE FIXED BOTTOM TAB BAR (Matching Zoviyo Mockup: Chats · Channels · Members · Profile) */}
      {!selectedChat && (
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#ECE5E2] grid grid-cols-4 items-center h-16 pb-safe">
          {[
            { id: 'chats' as const, label: 'Chats', icon: MessageCircle },
            { id: 'channels' as const, label: 'Channels', icon: Hash },
            { id: 'members' as const, label: 'Members', icon: Users },
            { id: 'profile' as const, label: 'Profile', icon: UserIcon },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedChatId(null);
                  setActiveSection(item.id);
                }}
                className={`flex flex-col items-center justify-center h-full gap-1 cursor-pointer ${
                  active ? 'text-[#F4376D]' : 'text-[#85787D]'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10.5px] font-semibold leading-none">{item.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Global Toast */}
      {toast && (
        <div className="fixed bottom-20 lg:bottom-6 right-5 z-50 bg-[#1D1719] text-white text-xs font-medium px-4 py-3 rounded-2xl shadow-lg">
          {toast}
        </div>
      )}

      {/* Create Group / Channel Modal */}
      {showCreateModal && (
        <CreateRoomModal
          me={myProfile}
          myPrivateKey={myPrivateKey}
          isAdmin={isAdmin}
          allProfiles={allProfiles}
          defaultMode={createDefaultMode}
          onClose={() => setShowCreateModal(false)}
          onCreated={(room) => {
            if (!room.isPublic) {
              setPrivateChatsMap((prev) => ({ ...prev, [room.chatId]: room }));
            }
            setSelectedChatId(room.chatId);
            setActiveSection(room.type === 'channel' ? 'channels' : 'chats');
            showToast(`Created "${room.title}"`);
          }}
        />
      )}

      {/* Report Illegal Activity Modal */}
      {reportTarget && (
        <ReportModal
          reporter={myProfile}
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmitted={() =>
            showToast('Report submitted to the Zoviyo Owner for immediate review.')
          }
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ZoviyoAppInner />
    </ErrorBoundary>
  );
}
