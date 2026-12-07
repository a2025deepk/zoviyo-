import React, { useRef, useState } from 'react';
import { Camera, Check, Globe, Lock, Megaphone, Users, X } from 'lucide-react';
import { AVATAR_PRESETS, ChatRoom, PublicProfile } from '../types/zoviyo';
import { compressProfilePhoto } from '../lib/media';
import { createAdminChannel, createGroupChat } from '../lib/chatService';
import { Avatar } from './Avatar';

interface CreateRoomModalProps {
  me: PublicProfile;
  myPrivateKey: CryptoKey;
  isAdmin: boolean;
  allProfiles: PublicProfile[];
  defaultMode?: 'group' | 'channel';
  onClose: () => void;
  onCreated: (room: ChatRoom) => void;
}

export const CreateRoomModal: React.FC<CreateRoomModalProps> = ({
  me,
  myPrivateKey,
  isAdmin,
  allProfiles,
  defaultMode = 'group',
  onClose,
  onCreated,
}) => {
  const [mode, setMode] = useState<'group' | 'channel'>(isAdmin ? defaultMode : 'group');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [avatarColor, setAvatarColor] = useState('coral');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);
  const otherUsers = allProfiles.filter((p) => p.uid !== me.uid && p.status !== 'suspended');

  const toggleMember = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressProfilePhoto(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid image.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Please enter a name.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (mode === 'channel' && isAdmin) {
        const room = await createAdminChannel({
          me,
          title,
          description,
          avatarColor,
        });
        onCreated(room);
      } else {
        const chosenMembers = otherUsers.filter((u) => selectedUids.includes(u.uid));
        const room = await createGroupChat({
          me,
          myPrivateKey,
          title,
          description,
          isPublic,
          avatarColor,
          photoDataUrl,
          members: chosenMembers,
        });
        onCreated(room);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create room.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="zoviyo-gradient px-6 py-4 text-white flex items-center justify-between">
          <h3 className="font-display font-bold text-lg">
            {mode === 'channel' ? 'New Admin Channel' : 'New Encrypted Group'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {isAdmin && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-[#FAF8F7] border border-[#ECE5E2]">
              <button
                type="button"
                onClick={() => setMode('group')}
                className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  mode === 'group' ? 'zoviyo-gradient text-white shadow-sm' : 'text-[#6E6267]'
                }`}
              >
                <Users className="w-4 h-4" /> Group Chat
              </button>
              <button
                type="button"
                onClick={() => setMode('channel')}
                className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                  mode === 'channel' ? 'zoviyo-gradient text-white shadow-sm' : 'text-[#6E6267]'
                }`}
              >
                <Megaphone className="w-4 h-4" /> Admin Channel
              </button>
            </div>
          )}

          {/* Group Avatar & Colors */}
          <div className="flex items-center gap-4">
            <div className="relative">
              <Avatar
                name={title || (mode === 'channel' ? 'AC' : 'GC')}
                photoDataUrl={photoDataUrl}
                avatarColor={avatarColor}
                size="lg"
              />
              {mode === 'group' && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full zoviyo-gradient text-white flex items-center justify-center shadow cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              )}
              <input ref={fileRef} type="file" accept="image/*" onChange={handlePhoto} className="hidden" />
            </div>

            <div className="flex-1 space-y-1.5">
              <div className="text-xs font-semibold text-[#1D1719]">Theme Accent</div>
              <div className="flex items-center gap-2">
                {AVATAR_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setAvatarColor(p.id);
                      setPhotoDataUrl('');
                    }}
                    className={`w-6 h-6 rounded-full bg-gradient-to-br ${p.gradient} cursor-pointer ${
                      avatarColor === p.id && !photoDataUrl ? 'ring-2 ring-offset-2 ring-[#F4376D]' : ''
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-[#1D1719]">
              {mode === 'channel' ? 'Channel Name' : 'Group Name'}
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              required
              placeholder={mode === 'channel' ? 'e.g. Official Safety Notices' : 'e.g. Design Sprint'}
              className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
            />
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-[#1D1719]">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={240}
              placeholder="What is this conversation about?"
              className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
            />
          </div>

          {mode === 'group' && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsPublic(true)}
                  className={`p-3 rounded-2xl border text-left cursor-pointer transition-colors ${
                    isPublic
                      ? 'border-[#F4376D] bg-[#FFF4F6]'
                      : 'border-[#ECE5E2] bg-[#FAF8F7]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#1D1719] flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-[#F4376D]" /> Public Group
                  </div>
                  <p className="text-[11px] text-[#6E6267] mt-0.5">
                    Visible in Zoviyo directory for verified members to join.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setIsPublic(false)}
                  className={`p-3 rounded-2xl border text-left cursor-pointer transition-colors ${
                    !isPublic
                      ? 'border-[#F4376D] bg-[#FFF4F6]'
                      : 'border-[#ECE5E2] bg-[#FAF8F7]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#1D1719] flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-[#F4376D]" /> Invite-Only E2EE
                  </div>
                  <p className="text-[11px] text-[#6E6267] mt-0.5">
                    Hidden room with per-member ECDH wrapped encryption key.
                  </p>
                </button>
              </div>

              {otherUsers.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#1D1719]">
                    Add Members ({selectedUids.length} selected)
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-[#F0EAE8] rounded-2xl border border-[#ECE5E2]">
                    {otherUsers.map((u) => {
                      const picked = selectedUids.includes(u.uid);
                      return (
                        <button
                          key={u.uid}
                          type="button"
                          onClick={() => toggleMember(u.uid)}
                          className="w-full px-3 py-2.5 flex items-center justify-between hover:bg-[#FAF8F7] cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar
                              name={u.displayName}
                              photoDataUrl={u.photoDataUrl}
                              avatarColor={u.avatarColor}
                              size="xs"
                              isOnline={u.isOnline}
                            />
                            <div className="text-left min-w-0">
                              <div className="text-xs font-semibold text-[#1D1719] truncate">
                                {u.displayName}
                              </div>
                              <div className="text-[11px] text-[#6E6267] truncate">@{u.username}</div>
                            </div>
                          </div>
                          <div
                            className={`w-6 h-6 rounded-full flex items-center justify-center ${
                              picked ? 'zoviyo-gradient text-white' : 'border border-[#D5CCC9]'
                            }`}
                          >
                            {picked && <Check className="w-3.5 h-3.5" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {error && <div className="text-xs text-red-600 font-medium">{error}</div>}

          <button
            type="submit"
            disabled={saving}
            className="w-full h-12 rounded-2xl zoviyo-gradient text-white font-semibold text-sm shadow-md shadow-[#F4376D]/20 cursor-pointer disabled:opacity-50"
          >
            {saving
              ? 'Creating securely...'
              : mode === 'channel'
                ? 'Create Admin Channel'
                : 'Create Encrypted Group'}
          </button>
        </form>
      </div>
    </div>
  );
};
