import React, { useEffect, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Eye,
  FileText,
  MessageSquare,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { db, handleFirestoreError, OFFICIAL_ADMIN_CHANNEL_ID, OperationType } from '../lib/firebase';
import {
  ownerDeleteChatRoom,
  ownerModerateUser,
  ownerResolveReport,
  ownerSetAdminRole,
} from '../lib/chatService';
import {
  ChatRoom,
  ModerationLog,
  PublicProfile,
  SafetyReport,
} from '../types/zoviyo';
import { Avatar } from './Avatar';

interface AdminPanelProps {
  me: PublicProfile;
  isOwner: boolean;
  allProfiles: PublicProfile[];
  allChats: ChatRoom[];
  onInspectChat: (chat: ChatRoom) => void;
}

type AdminTab = 'reports' | 'chats' | 'users' | 'logs';

function formatDate(ts: ModerationLog['createdAt']): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  me,
  isOwner,
  allProfiles,
  allChats,
  onInspectChat,
}) => {
  const [tab, setTab] = useState<AdminTab>('reports');
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [logs, setLogs] = useState<ModerationLog[]>([]);
  const [busyId, setBusyId] = useState('');
  const [feedback, setFeedback] = useState('');
  const [confirmDeleteChat, setConfirmDeleteChat] = useState<ChatRoom | null>(null);
  const [warnTarget, setWarnTarget] = useState<PublicProfile | null>(null);
  const [warnNote, setWarnNote] = useState(
    'Warning: Illegal activity or policy violation detected. Repeat offense will result in permanent suspension.'
  );

  useEffect(() => {
    const qRep = query(collection(db, 'reports'), orderBy('createdAt', 'desc'), limit(50));
    const unsubRep = onSnapshot(
      qRep,
      (snap) => {
        setReports(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SafetyReport, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'reports')
    );

    const qLog = query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(50));
    const unsubLog = onSnapshot(
      qLog,
      (snap) => {
        setLogs(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ModerationLog, 'id'>) }))
        );
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'auditLogs')
    );

    return () => {
      unsubRep();
      unsubLog();
    };
  }, []);

  const openReportsCount = reports.filter((r) => r.status === 'open').length;
  const suspendedCount = allProfiles.filter((p) => p.status === 'suspended').length;

  const showToast = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback(''), 4000);
  };

  const handleConfirmDeleteChat = async () => {
    if (!confirmDeleteChat) return;
    setBusyId(confirmDeleteChat.chatId);
    try {
      await ownerDeleteChatRoom({ actor: me, chat: confirmDeleteChat });
      showToast(`Deleted "${confirmDeleteChat.title}" and wiped its messages.`);
      setConfirmDeleteChat(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete chat.');
    } finally {
      setBusyId('');
    }
  };

  const handleWarnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warnTarget) return;
    setBusyId(warnTarget.uid);
    try {
      await ownerModerateUser({
        actor: me,
        target: warnTarget,
        action: 'warn_user',
        note: warnNote,
      });
      showToast(`Official warning sent to ${warnTarget.displayName}.`);
      setWarnTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to warn user.');
    } finally {
      setBusyId('');
    }
  };

  const handleSuspendOrRestore = async (target: PublicProfile) => {
    setBusyId(target.uid);
    const isSuspending = target.status !== 'suspended';
    try {
      await ownerModerateUser({
        actor: me,
        target,
        action: isSuspending ? 'suspend_user' : 'restore_user',
        note: isSuspending
          ? 'Account suspended by Zoviyo Owner for illegal activity / policy violation.'
          : 'Account restored by Zoviyo Owner.',
      });
      showToast(
        isSuspending
          ? `Suspended ${target.displayName}.`
          : `Restored ${target.displayName} to active status.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyId('');
    }
  };

  const handleToggleAdmin = async (target: PublicProfile) => {
    if (!isOwner) return;
    setBusyId(target.uid);
    const makeAdmin = target.roleLabel !== 'admin';
    try {
      await ownerSetAdminRole({ actor: me, target, makeAdmin });
      showToast(
        makeAdmin
          ? `Promoted ${target.displayName} to Admin.`
          : `Removed Admin role from ${target.displayName}.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update role.');
    } finally {
      setBusyId('');
    }
  };

  const handleReportAction = async (
    report: SafetyReport,
    action: 'warned' | 'banned' | 'deleted' | 'dismissed'
  ) => {
    setBusyId(report.id);
    try {
      const reportedProfile = allProfiles.find((p) => p.uid === report.reportedUserId);
      const chatRoom = allChats.find((c) => c.chatId === report.chatId);

      if (action === 'warned' && reportedProfile) {
        await ownerModerateUser({
          actor: me,
          target: reportedProfile,
          action: 'warn_user',
          note: `Warning for ${report.category.replace('_', ' ')}: ${report.reason}`,
        });
      } else if (action === 'banned' && reportedProfile) {
        await ownerModerateUser({
          actor: me,
          target: reportedProfile,
          action: 'suspend_user',
          note: `Banned for ${report.category.replace('_', ' ')}: ${report.reason}`,
        });
      } else if (action === 'deleted' && chatRoom && chatRoom.chatId !== OFFICIAL_ADMIN_CHANNEL_ID) {
        await ownerDeleteChatRoom({ actor: me, chat: chatRoom });
      }

      await ownerResolveReport({
        actor: me,
        report,
        status: action,
        resolutionNote: `Resolved as ${action} by ${me.displayName}`,
      });
      showToast(`Report updated to "${action}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not resolve report.');
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="h-full flex flex-col bg-[#FAF8F7] overflow-hidden">
      {/* Header */}
      <div className="bg-white border-b border-[#ECE5E2] px-5 py-4 space-y-4 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#1D1719] flex items-center gap-2">
              <Shield className="w-5 h-5 text-[#F4376D]" />
              {isOwner ? 'Owner Control & Safety Panel' : 'Admin Moderation Panel'}
            </h2>
            <p className="text-xs text-[#6E6267] mt-0.5">
              Zero-tolerance enforcement against illegal activity · Inspect & delete violating chats · Manage users
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#6E6267] font-mono-code">
            <span>
              <strong className="text-[#C8233F]">{openReportsCount}</strong> open reports
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#1D1719]">{allChats.length}</strong> chats
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#1D1719]">{allProfiles.length}</strong> users
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#C8233F]">{suspendedCount}</strong> banned
            </span>
          </div>
        </div>

        {/* Segmented Navigation Tabs */}
        <div className="flex items-center gap-1.5 p-1 bg-[#FAF8F7] border border-[#ECE5E2] rounded-2xl overflow-x-auto no-scrollbar">
          {[
            { id: 'reports' as const, label: `Reports (${openReportsCount})`, icon: ShieldAlert },
            { id: 'chats' as const, label: `All Chats (${allChats.length})`, icon: MessageSquare },
            { id: 'users' as const, label: `Users (${allProfiles.length})`, icon: Users },
            { id: 'logs' as const, label: 'Audit Log', icon: FileText },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 h-10 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  active
                    ? 'zoviyo-gradient text-white shadow-sm'
                    : 'text-[#6E6267] hover:text-[#1D1719]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div className="mx-5 mt-4 rounded-2xl bg-[#1D1719] text-white px-4 py-2.5 text-xs font-medium flex items-center justify-between">
          <span>{feedback}</span>
        </div>
      )}

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {/* TAB 1: ILLEGAL ACTIVITY REPORTS */}
        {tab === 'reports' && (
          <div className="space-y-3">
            {reports.length === 0 ? (
              <div className="bg-white rounded-3xl border border-[#ECE5E2] p-10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-[#10B981] mx-auto" />
                <div className="font-display font-bold text-[#1D1719]">All clear</div>
                <p className="text-xs text-[#6E6267]">
                  No illegal activity or abuse reports have been filed.
                </p>
              </div>
            ) : (
              reports.map((rep) => {
                const room = allChats.find((c) => c.chatId === rep.chatId);
                return (
                  <div
                    key={rep.id}
                    className="bg-white rounded-2xl border border-[#ECE5E2] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-[#1D1719]">
                          Reported: {rep.reportedUserName}
                        </div>
                        <div className="text-xs text-[#6E6267] mt-0.5">
                          Category: <span className="font-semibold text-[#C8233F]">{rep.category.replace('_', ' ')}</span> · Filed by {rep.reporterName} · {formatDate(rep.createdAt)}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          rep.status === 'open' ? 'text-[#C8233F]' : 'text-[#6E6267]'
                        }`}
                      >
                        Status: {rep.status.toUpperCase()}
                      </span>
                    </div>

                    <p className="text-xs text-[#1D1719] leading-relaxed">{rep.reason}</p>

                    {rep.evidenceText && (
                      <div className="rounded-xl bg-[#FAF8F7] border border-[#ECE5E2] px-3 py-2 text-xs text-[#6E6267]">
                        <span className="font-semibold text-[#1D1719]">Decrypted Evidence: </span>
                        {rep.evidenceText}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {room && (
                        <button
                          type="button"
                          onClick={() => onInspectChat(room)}
                          className="h-9 px-3 rounded-xl border border-[#E6DFDC] text-xs font-semibold text-[#1D1719] hover:bg-[#FAF8F7] flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" /> Open Chat
                        </button>
                      )}
                      {rep.status === 'open' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === rep.id}
                            onClick={() => handleReportAction(rep, 'warned')}
                            className="h-9 px-3 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" /> Warn User
                          </button>
                          {room && room.chatId !== OFFICIAL_ADMIN_CHANNEL_ID && (
                            <button
                              type="button"
                              disabled={busyId === rep.id}
                              onClick={() => handleReportAction(rep, 'deleted')}
                              className="h-9 px-3 rounded-xl bg-red-50 text-[#C8233F] border border-red-200 text-xs font-semibold hover:bg-red-100 flex items-center gap-1.5 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete Chat
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyId === rep.id}
                            onClick={() => handleReportAction(rep, 'banned')}
                            className="h-9 px-3 rounded-xl bg-[#C8233F] text-white text-xs font-semibold hover:bg-[#AD1D36] flex items-center gap-1.5 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" /> Ban User
                          </button>
                          <button
                            type="button"
                            disabled={busyId === rep.id}
                            onClick={() => handleReportAction(rep, 'dismissed')}
                            className="h-9 px-3 rounded-xl text-xs font-medium text-[#6E6267] hover:bg-[#FAF8F7] cursor-pointer"
                          >
                            Dismiss
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: ALL CHATS OVERSIGHT & OWNER DELETE */}
        {tab === 'chats' && (
          <div className="space-y-2.5">
            {allChats.map((chat) => (
              <div
                key={chat.chatId}
                className="bg-white rounded-2xl border border-[#ECE5E2] p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={chat.title}
                    photoDataUrl={chat.photoDataUrl}
                    avatarColor={chat.avatarColor}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#1D1719] truncate">{chat.title}</div>
                    <div className="text-xs text-[#6E6267] truncate">
                      {chat.type === 'private'
                        ? 'Private E2EE DM'
                        : chat.type === 'channel'
                          ? 'Official Channel'
                          : chat.isPublic
                            ? 'Public Group'
                            : 'Private E2EE Group'}{' '}
                      · <span className="tabular-nums">{chat.memberCount} members</span> ·{' '}
                      {chat.lastMessagePreview}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onInspectChat(chat)}
                    className="h-9 px-3 rounded-xl border border-[#E6DFDC] text-xs font-semibold text-[#1D1719] hover:bg-[#FAF8F7] flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> Show Chat
                  </button>
                  {chat.chatId !== OFFICIAL_ADMIN_CHANNEL_ID && (
                    <button
                      type="button"
                      disabled={busyId === chat.chatId}
                      onClick={() => setConfirmDeleteChat(chat)}
                      className="h-9 px-3 rounded-xl bg-red-50 text-[#C8233F] border border-red-200 text-xs font-semibold hover:bg-red-100 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Owner Delete
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* TAB 3: USERS & ROLES */}
        {tab === 'users' && (
          <div className="space-y-2.5">
            {allProfiles.map((user) => {
              const isSelf = user.uid === me.uid;
              const isTargetOwner = user.roleLabel === 'owner';
              return (
                <div
                  key={user.uid}
                  className="bg-white rounded-2xl border border-[#ECE5E2] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      name={user.displayName}
                      photoDataUrl={user.photoDataUrl}
                      avatarColor={user.avatarColor}
                      size="sm"
                      isOnline={user.isOnline}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#1D1719] truncate">
                        {user.displayName}
                      </div>
                      <div className="text-xs text-[#6E6267] flex items-center gap-1.5 flex-wrap">
                        <span>@{user.username}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold capitalize text-[#F4376D]">
                          {user.roleLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            user.status === 'suspended'
                              ? 'text-[#C8233F] font-semibold'
                              : user.status === 'warned'
                                ? 'text-amber-700 font-semibold'
                                : 'text-[#10B981]'
                          }
                        >
                          {user.status}
                        </span>
                        {user.warningCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums text-amber-700">
                              {user.warningCount} warning{user.warningCount > 1 ? 's' : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {!isSelf && !isTargetOwner && (
                    <div className="flex flex-wrap items-center gap-2">
                      {isOwner && (
                        <button
                          type="button"
                          disabled={busyId === user.uid}
                          onClick={() => handleToggleAdmin(user)}
                          className="h-9 px-3 rounded-xl border border-[#E6DFDC] text-xs font-semibold text-[#1D1719] hover:bg-[#FAF8F7] flex items-center gap-1.5 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-[#F4376D]" />
                          {user.roleLabel === 'admin' ? 'Remove Admin' : 'Make Admin'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === user.uid}
                        onClick={() => setWarnTarget(user)}
                        className="h-9 px-3 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold hover:bg-amber-100 flex items-center gap-1.5 cursor-pointer"
                      >
                        <AlertTriangle className="w-3.5 h-3.5" /> Warn
                      </button>
                      <button
                        type="button"
                        disabled={busyId === user.uid}
                        onClick={() => handleSuspendOrRestore(user)}
                        className={`h-9 px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                          user.status === 'suspended'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                            : 'bg-[#C8233F] text-white hover:bg-[#AD1D36]'
                        }`}
                      >
                        {user.status === 'suspended' ? (
                          <>
                            <RotateCcw className="w-3.5 h-3.5" /> Restore
                          </>
                        ) : (
                          <>
                            <Ban className="w-3.5 h-3.5" /> Suspend
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* TAB 4: AUDIT LOG */}
        {tab === 'logs' && (
          <div className="bg-white rounded-2xl border border-[#ECE5E2] divide-y divide-[#F0EAE8]">
            {logs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6E6267]">
                No moderation actions logged yet.
              </div>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="p-4 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-[#1D1719]">{log.summary}</div>
                    <div className="text-[11px] text-[#6E6267] mt-0.5">
                      By {log.actorName} · Action: {log.action.replace('_', ' ')}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-code text-[#85787D] shrink-0">
                    {formatDate(log.createdAt)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Confirm Owner Delete Chat Dialog */}
      {confirmDeleteChat && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setConfirmDeleteChat(null)}
        >
          <div
            className="w-full max-w-sm bg-white rounded-3xl p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-12 h-12 rounded-2xl bg-red-50 text-[#C8233F] flex items-center justify-center">
              <Trash2 className="w-6 h-6" />
            </div>
            <h3 className="font-display font-bold text-lg text-[#1D1719]">
              Delete "{confirmDeleteChat.title}"?
            </h3>
            <p className="text-xs text-[#6E6267] leading-relaxed">
              This Owner action permanently deletes the chat room, all messages, media attachments, and member links. This cannot be undone.
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteChat(null)}
                className="h-11 rounded-xl border border-[#E6DFDC] text-xs font-semibold text-[#1D1719] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDeleteChat.chatId}
                onClick={handleConfirmDeleteChat}
                className="h-11 rounded-xl bg-[#C8233F] text-white text-xs font-semibold cursor-pointer"
              >
                {busyId ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Issue Warning Modal */}
      {warnTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setWarnTarget(null)}
        >
          <form
            onSubmit={handleWarnSubmit}
            className="w-full max-w-sm bg-white rounded-3xl p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display font-bold text-lg text-[#1D1719]">
              Issue Warning to {warnTarget.displayName}
            </h3>
            <textarea
              value={warnNote}
              onChange={(e) => setWarnNote(e.target.value)}
              rows={3}
              maxLength={300}
              required
              className="w-full rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] p-3 text-xs focus:outline-none focus:border-[#C8233F]"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="h-11 rounded-xl border border-[#E6DFDC] text-xs font-semibold text-[#1D1719] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === warnTarget.uid}
                className="h-11 rounded-xl bg-amber-600 text-white text-xs font-semibold cursor-pointer"
              >
                Send Warning
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
