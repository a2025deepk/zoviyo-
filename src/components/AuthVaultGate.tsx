import React, { useRef, useState } from 'react';
import { User, signInWithPopup, signOut } from 'firebase/auth';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  MessageCircle,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { auth, BOOTSTRAPPED_OWNER_EMAIL, googleProvider } from '../lib/firebase';
import { compressProfilePhoto } from '../lib/media';
import { decryptPrivateKeyFromVault, hashSecretCode } from '../lib/crypto';
import { completeAccountSetup } from '../lib/chatService';
import { AVATAR_PRESETS, PublicProfile, sanitizeUsername } from '../types/zoviyo';
import { Avatar } from './Avatar';

interface AuthVaultGateProps {
  firebaseUser: User | null;
  vaultData: {
    secretCodeHash: string;
    secretCodeSalt: string;
    encryptedPrivateKey: string;
    privateKeyIv: string;
    email: string;
  } | null;
  existingProfile: PublicProfile | null;
  onUnlocked: (result: {
    profile: PublicProfile;
    privateKey: CryptoKey;
    privateKeyJwk: JsonWebKey;
    isOwner: boolean;
    isAdmin: boolean;
  }) => void;
  existingIsAdmin: boolean;
  existingIsOwner: boolean;
}

export const AuthVaultGate: React.FC<AuthVaultGateProps> = ({
  firebaseUser,
  vaultData,
  existingProfile,
  onUnlocked,
  existingIsAdmin,
  existingIsOwner,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');

  // Setup state (new user signup)
  const [displayName, setDisplayName] = useState(firebaseUser?.displayName || '');
  const [username, setUsername] = useState(
    sanitizeUsername(firebaseUser?.email?.split('@')[0] || firebaseUser?.displayName || 'zoviyo_user')
  );
  const [bio, setBio] = useState('Protected by Zoviyo E2EE');
  const [avatarColor, setAvatarColor] = useState('coral');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [secretCode, setSecretCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [showCode, setShowCode] = useState(false);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Unlock state (returning user)
  const [unlockCode, setUnlockCode] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleGoogleSignIn = async () => {
    setError('');
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.');
    } finally {
      setSigningIn(false);
    }
  };

  const handlePickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    try {
      const compressed = await compressProfilePhoto(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process profile photo.');
    }
  };

  const handleCompleteSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !firebaseUser.email) return;
    setError('');

    if (displayName.trim().length < 2) {
      setError('Please enter your display name (at least 2 characters).');
      return;
    }
    if (secretCode.trim().length < 4) {
      setError('Your Secret Access Code must be at least 4 characters or digits.');
      return;
    }
    if (secretCode.trim() !== confirmCode.trim()) {
      setError('Secret Access Codes do not match. Please re-enter.');
      return;
    }
    if (!acceptedPolicy) {
      setError('You must accept the Zero-Tolerance No Illegal Activity warning to join Zoviyo.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await completeAccountSetup({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName,
        username,
        photoDataUrl,
        avatarColor,
        bio,
        secretCode,
      });
      onUnlocked(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete account setup.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultData || !existingProfile) return;
    setError('');
    setSubmitting(true);
    try {
      const computedHash = await hashSecretCode(unlockCode, vaultData.secretCodeSalt);
      if (computedHash !== vaultData.secretCodeHash) {
        setError('Incorrect Secret Access Code. Only you can unlock your encrypted chats.');
        setSubmitting(false);
        return;
      }
      const { privateKey, privateKeyJwk } = await decryptPrivateKeyFromVault(
        vaultData.encryptedPrivateKey,
        vaultData.privateKeyIv,
        unlockCode,
        vaultData.secretCodeSalt
      );
      const isOwner =
        existingIsOwner ||
        firebaseUser?.email?.toLowerCase() === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase();
      onUnlocked({
        profile: existingProfile,
        privateKey,
        privateKeyJwk,
        isOwner,
        isAdmin: isOwner || existingIsAdmin,
      });
    } catch {
      setError('Could not decrypt your private key. Check your Secret Access Code and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  // 1. Not signed in yet: Vibrant Zoviyo Welcome & Login/Signup Screen
  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#FAF8F7] flex flex-col lg:flex-row">
        {/* Left Hero Brand Column */}
        <div className="lg:w-1/2 zoviyo-gradient text-white p-8 lg:p-14 flex flex-col justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center">
              <MessageCircle className="w-6 h-6 text-white fill-white/20" />
            </div>
            <span className="font-display text-3xl font-bold tracking-tight">Zoviyo</span>
          </div>

          <div className="my-10 lg:my-0 max-w-lg space-y-6">
            <h1 className="font-display text-4xl lg:text-5xl font-bold leading-[1.1] text-balance">
              Private chats, vibrant groups, zero-knowledge security.
            </h1>
            <p className="text-white/90 text-base lg:text-lg leading-relaxed">
              100% free online messaging built with real End-to-End Encryption, personal Secret Access Code vault protection, photo & video sharing, and active Owner safety moderation.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 text-sm text-white/95">
              <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4 space-y-1">
                <div className="font-semibold flex items-center gap-2">
                  <Lock className="w-4 h-4" /> End-to-End Encrypted
                </div>
                <p className="text-white/80 text-xs leading-relaxed">
                  ECDH P-256 + AES-256-GCM encryption for private & group messages.
                </p>
              </div>
              <div className="bg-white/15 backdrop-blur-sm rounded-2xl p-4 space-y-1">
                <div className="font-semibold flex items-center gap-2">
                  <KeyRound className="w-4 h-4" /> Secret Access Code
                </div>
                <p className="text-white/80 text-xs leading-relaxed">
                  Your private keys stay locked behind a personal secret code nobody else knows.
                </p>
              </div>
            </div>
          </div>

          <p className="text-xs text-white/80">
            Free forever · No investment required · Strictly moderated against illegal activity
          </p>
        </div>

        {/* Right Sign-In & Safety Warning Column */}
        <div className="lg:w-1/2 flex items-center justify-center p-6 lg:p-14">
          <div className="w-full max-w-md bg-white rounded-3xl p-7 sm:p-9 shadow-sm border border-[#ECE5E2] space-y-6">
            <div className="space-y-2">
              <h2 className="font-display text-2xl font-bold text-[#1D1719]">
                Sign in or create account
              </h2>
              <p className="text-sm text-[#6E6267]">
                Continue with your verified Google account, then set your private Secret Access Code.
              </p>
            </div>

            {/* Zero Tolerance Warning Notice */}
            <div className="rounded-2xl bg-[#FFF4F2] border border-[#FFD6CE] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#C8233F]">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                Zero-Tolerance Safety Warning
              </div>
              <p className="text-xs text-[#7D2B36] leading-relaxed">
                No illegal activity, scams, harassment, or harmful media is permitted on Zoviyo. The Owner reviews reported incidents and immediately deletes violating chats and bans accounts.
              </p>
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="w-full h-13 rounded-2xl zoviyo-gradient text-white font-semibold text-sm shadow-md shadow-[#F4376D]/20 hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-5 h-5" />
              {signingIn ? 'Connecting securely...' : 'Continue with Google'}
            </button>

            <div className="pt-2 border-t border-[#F0EAE8] text-xs text-[#6E6267] flex items-center justify-between">
              <span>Verified Email Required</span>
              <span>AES-256-GCM Protected</span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. Returning user with existing vault: Unlock with Personal Secret Access Code
  if (vaultData && existingProfile) {
    return (
      <div className="min-h-screen bg-[#FAF8F7] flex items-center justify-center p-5">
        <div className="w-full max-w-md bg-white rounded-3xl overflow-hidden shadow-sm border border-[#ECE5E2]">
          <div className="zoviyo-gradient p-7 text-white text-center space-y-3">
            <div className="flex justify-center">
              <Avatar
                name={existingProfile.displayName}
                photoDataUrl={existingProfile.photoDataUrl}
                avatarColor={existingProfile.avatarColor}
                size="xl"
                className="ring-4 ring-white/30 rounded-full"
              />
            </div>
            <div>
              <h2 className="font-display text-2xl font-bold">{existingProfile.displayName}</h2>
              <p className="text-xs text-white/85">
                @{existingProfile.username} · Encrypted Vault Locked
              </p>
            </div>
          </div>

          <form onSubmit={handleUnlockVault} className="p-7 space-y-5">
            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-[#1D1719]">
                Enter your Secret Access Code
              </label>
              <p className="text-xs text-[#6E6267]">
                Your secret code decrypts your E2EE private key locally on this device. Nobody else knows it.
              </p>
              <div className="relative pt-1">
                <input
                  type={showCode ? 'text' : 'password'}
                  value={unlockCode}
                  onChange={(e) => setUnlockCode(e.target.value)}
                  placeholder="Enter secret code..."
                  required
                  autoFocus
                  className="w-full h-12 rounded-2xl bg-[#FAF8F7] border border-[#E6DFDC] px-4 pr-12 text-sm text-[#1D1719] focus:outline-none focus:border-[#F4376D] focus:ring-2 focus:ring-[#F4376D]/15"
                />
                <button
                  type="button"
                  onClick={() => setShowCode((s) => !s)}
                  aria-label="Toggle secret code visibility"
                  className="absolute right-2 top-2 w-10 h-10 flex items-center justify-center text-[#6E6267] hover:text-[#1D1719] cursor-pointer"
                >
                  {showCode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || unlockCode.trim().length < 4}
              className="w-full h-12 rounded-2xl zoviyo-gradient text-white font-semibold text-sm shadow-md shadow-[#F4376D]/20 hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              {submitting ? 'Decrypting keys...' : 'Unlock Zoviyo Chats'}
            </button>

            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full h-11 rounded-xl text-xs font-medium text-[#6E6267] hover:text-[#1D1719] hover:bg-[#FAF8F7] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Switch account
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 3. New User Onboarding: Profile Photo + Secret Access Code + Illegal Activity Warning Agreement
  return (
    <div className="min-h-screen bg-[#FAF8F7] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg bg-white rounded-3xl overflow-hidden shadow-sm border border-[#ECE5E2]">
        <div className="zoviyo-gradient px-7 py-6 text-white flex items-center justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold">Complete Zoviyo Setup</h2>
            <p className="text-xs text-white/90 mt-0.5">
              Set your profile photo, personal Secret Code, and E2EE identity
            </p>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCompleteSignup} className="p-6 sm:p-7 space-y-5">
          {/* Profile Photo Picker */}
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <div className="relative">
              <Avatar
                name={displayName || 'Z'}
                photoDataUrl={photoDataUrl}
                avatarColor={avatarColor}
                size="xl"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full zoviyo-gradient text-white shadow-md flex items-center justify-center cursor-pointer"
                title="Upload profile photo"
              >
                <Camera className="w-4 h-4" />
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handlePickPhoto}
                className="hidden"
              />
            </div>

            <div className="flex-1 w-full space-y-2 text-center sm:text-left">
              <div className="text-sm font-semibold text-[#1D1719]">Profile Photo & Color</div>
              <p className="text-xs text-[#6E6267]">
                Upload a photo or pick a vibrant avatar color.
              </p>
              <div className="flex items-center justify-center sm:justify-start gap-2 pt-1">
                {AVATAR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setAvatarColor(preset.id);
                      setPhotoDataUrl('');
                    }}
                    title={preset.label}
                    className={`w-7 h-7 rounded-full bg-gradient-to-br ${preset.gradient} cursor-pointer transition-transform ${
                      avatarColor === preset.id && !photoDataUrl
                        ? 'ring-2 ring-offset-2 ring-[#F4376D] scale-110'
                        : 'hover:scale-105'
                    }`}
                  />
                ))}
              </div>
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
                placeholder="e.g. Aarav Sharma"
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
                placeholder="aarav_01"
                className="w-full h-11 rounded-xl bg-[#FAF8F7] border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
              />
            </div>
          </div>

          {/* Personal Secret Code */}
          <div className="rounded-2xl bg-[#FAF8F7] border border-[#ECE5E2] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1D1719]">
                <KeyRound className="w-4 h-4 text-[#F4376D]" />
                Personal Secret Access Code
              </div>
              <button
                type="button"
                onClick={() => setShowCode((s) => !s)}
                className="text-xs font-medium text-[#F4376D] cursor-pointer"
              >
                {showCode ? 'Hide' : 'Show'}
              </button>
            </div>
            <p className="text-xs text-[#6E6267] leading-relaxed">
              Choose a secret PIN or passphrase (min 4 characters) that nobody else knows. It encrypts your E2EE private key and locks your chats every session.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type={showCode ? 'text' : 'password'}
                value={secretCode}
                onChange={(e) => setSecretCode(e.target.value)}
                placeholder="Create Secret Code"
                required
                minLength={4}
                className="w-full h-11 rounded-xl bg-white border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
              />
              <input
                type={showCode ? 'text' : 'password'}
                value={confirmCode}
                onChange={(e) => setConfirmCode(e.target.value)}
                placeholder="Confirm Secret Code"
                required
                minLength={4}
                className="w-full h-11 rounded-xl bg-white border border-[#E6DFDC] px-3.5 text-sm focus:outline-none focus:border-[#F4376D]"
              />
            </div>
          </div>

          {/* Mandatory Anti-Illegal Activity Warning Agreement */}
          <label className="flex items-start gap-3 p-4 rounded-2xl bg-[#FFF4F2] border border-[#FFD6CE] cursor-pointer">
            <input
              type="checkbox"
              checked={acceptedPolicy}
              onChange={(e) => setAcceptedPolicy(e.target.checked)}
              className="mt-0.5 w-5 h-5 rounded accent-[#F4376D] shrink-0"
            />
            <span className="text-xs text-[#7D2B36] leading-relaxed">
              <strong className="font-semibold text-[#C8233F]">Warning — No Illegal Activity:</strong> I agree not to use Zoviyo for any illegal activity, fraud, harassment, or harmful media. I understand that the Owner can delete violating chats/messages and permanently ban offending accounts.
            </span>
          </label>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-2xl zoviyo-gradient text-white font-semibold text-sm shadow-md shadow-[#F4376D]/20 hover:opacity-95 active:scale-[0.99] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            {submitting ? 'Generating E2EE keys...' : 'Create Encrypted Zoviyo Account'}
          </button>
        </form>
      </div>
    </div>
  );
};
