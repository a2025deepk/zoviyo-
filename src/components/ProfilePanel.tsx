import React, { useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { compressProfilePhoto } from '../lib/media';
import { updateMyProfile, updateSecretCode } from '../lib/chatService';
import { AVATAR_PRESETS, PublicProfile } from '../types/zoviyo';
import { Avatar } from './Avatar';

interface ProfilePanelProps {
  me: PublicProfile;
  privateKeyJwk: JsonWebKey;
  onLockVault: () => void;
  onSignOut: () => void;
}

export const ProfilePanel: React.FC<ProfilePanelProps> = ({
  me,
  privateKeyJwk,
  onLockVault,
  onSignOut,
}) => {
  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username);
  const [bio, setBio] = useState(me.bio);
  const [avatarColor, setAvatarColor] = useState(me.avatarColor);
  const [photoDataUrl, setPhotoDataUrl] = useState(me.photoDataUrl);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState('');

  const [newCode, setNewCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [savingCode, setSavingCode] = useState(false);
  const [codeNotice, setCodeNotice] = useState('');

  const fileRef = useRef<HTMLInputElement>(null);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressProfilePhoto(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Could not load image.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileNotice('');
    try {
      await updateMyProfile(me.uid, {
        displayName,
        username,
        bio,
        photoDataUrl,
        avatarColor,
      });
      setProfileNotice('Profile updated successfully.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangeSecretCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeNotice('');
    if (newCode.trim().length < 4) {
      setCodeNotice('New Secret Code must be at least 4 characters.');
      return;
    }
    if (newCode.trim() !== confirmCode.trim()) {
      setCodeNotice('Secret Codes do not match.');
      return;
    }
    setSavingCode(true);
    try {
      await updateSecretCode({
        uid: me.uid,
        privateKeyJwk,
        newSecretCode: newCode,
      });
      setNewCode('');
      setConfirmCode('');
      setCodeNotice('Secret Access Code updated & E2EE key re-encrypted.');
    } catch (err) {
      setCodeNotice(err instanceof Error ? err.message : 'Could not update Secret Code.');
    } finally {
      setSavingCode(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAF8F7] p-5 pb-24 lg:pb-8">
      <div className="max-w-2xl mx-auto space-y-5">
        {/* Profile Header Card */}
        <div className="bg-white rounded-3xl border border-[#ECE5E2] overflow-hidden">
          <div className="zoviyo-gradient px-6 py-6 text-white flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="relative">
                <Avatar
                  name={displayName}
                  photoDataUrl={photoDataUrl}
                  avatarColor={avatarColor}
                  size="xl"
                  className="ring-4 ring-white/30 rounded-full"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  title="Change profile photo"
                  className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full bg-white text-[#F4376D] shadow-md flex items-center justify-center cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoPick}
                  className="hidden"
                />
              </div>
              <div>
                <h2 className="font-display text-2xl font-bold">{me.displayName}</h2>
                <p className="text-xs text-white/90">
                  @{me.username} · {me.roleLabel === 'owner' ? 'App Owner' : me.roleLabel === 'admin' ? 'Admin' : 'Verified Member'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onLockVault}
                className="h-10 px-3.5 rounded-xl bg-white/20 hover:bg-white/30 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" /> Lock App
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="h-10 px-3.5 rounded-xl bg-black/20 hover:bg-black/30 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out
              </button>
            </div>
          </div>

          {me.status === 'warned' && (
            <div className="mx-6 mt-5 rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">
                  Official Owner Warning ({me.warningCount} on record)
                </div>
                <p className="mt-0.5">{me.warningNote}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="p-6 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-semibold text-[#1D1719]">
                Profile Photo & Avatar Theme
              </span>
              <div className="flex items-center gap-2">
                {AVATAR_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setAvatarColor(p.id);
                      setPhotoDataUrl('');
                    }}
                    title={p.label}
                    className={`w-6 h-6 rounded-full bg-gradient-to-br ${p.gradient} cursor-pointer ${
                      avatarColor === p.id && !photoDataUrl ? 'ring-2 ring-offset-2 ring-[#F4376D]' : ''
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#1D1719]">Display Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={60}
                  required
                  className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#1D1719]">Username</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, ''))}
                  maxLength={32}
                  required
                  className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-[#1D1719]">Bio</label>
              <input
                type="text"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                maxLength={160}
                className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
              />
            </div>

            {profileNotice && (
              <div className="text-xs font-medium text-[#10B981] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> {profileNotice}
              </div>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="h-11 px-6 rounded-xl zoviyo-gradient text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
            >
              {savingProfile ? 'Saving...' : 'Save Profile Changes'}
            </button>
          </form>
        </div>

        {/* E2EE Key Fingerprint Card */}
        <div className="bg-white rounded-3xl border border-[#ECE5E2] p-6 space-y-3">
          <div className="flex items-center gap-2 font-display font-bold text-base text-[#1D1719]">
            <ShieldCheck className="w-5 h-5 text-[#F4376D]" />
            End-to-End Encryption Identity
          </div>
          <p className="text-xs text-[#6E6267] leading-relaxed">
            Your ECDH P-256 public key fingerprint verifies your encrypted private chats. Your private key never leaves your device in plaintext.
          </p>
          <div className="rounded-2xl bg-[#FAF8F7] border border-[#ECE5E2] px-4 py-3 font-mono-code text-xs font-semibold text-[#1D1719] tracking-wider">
            {me.safetyFingerprint || 'Verified ECDH P-256 Key'}
          </div>
        </div>

        {/* Change Secret Access Code Card */}
        <form
          onSubmit={handleChangeSecretCode}
          className="bg-white rounded-3xl border border-[#ECE5E2] p-6 space-y-4"
        >
          <div className="flex items-center gap-2 font-display font-bold text-base text-[#1D1719]">
            <KeyRound className="w-5 h-5 text-[#F4376D]" />
            Change Personal Secret Access Code
          </div>
          <p className="text-xs text-[#6E6267]">
            Update the secret passcode that protects your Zoviyo vault and re-encrypts your private E2EE key.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="password"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
              placeholder="New Secret Code (min 4 chars)"
              minLength={4}
              required
              className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
            />
            <input
              type="password"
              value={confirmCode}
              onChange={(e) => setConfirmCode(e.target.value)}
              placeholder="Confirm New Secret Code"
              minLength={4}
              required
              className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
            />
          </div>
          {codeNotice && <div className="text-xs font-medium text-[#F4376D]">{codeNotice}</div>}
          <button
            type="submit"
            disabled={savingCode}
            className="h-11 px-6 rounded-xl bg-[#1D1719] text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
          >
            {savingCode ? 'Re-encrypting Vault...' : 'Update Secret Code'}
          </button>
        </form>
      </div>
    </div>
  );
};
