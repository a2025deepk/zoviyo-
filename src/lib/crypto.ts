/**
 * Zoviyo End-to-End Encryption (E2EE) & Secret Passcode Vault Engine
 * Built natively on Web Crypto API:
 * - Secret Code Verification & Key Derivation: PBKDF2 (SHA-256, 100k iterations)
 * - Identity & 1-on-1 Key Exchange: ECDH P-256
 * - Message & Media Encryption: AES-256-GCM (12-byte random IV per payload)
 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSaltBase64(length = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return bytesToBase64(bytes);
}

/**
 * Derives a verifiable secret-code hash (never stores the raw secret code)
 */
export async function hashSecretCode(secretCode: string, saltBase64: string): Promise<string> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secretCode.trim()),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64) as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

/**
 * Derives an AES-256-GCM key from the user's Secret Access Code to encrypt/decrypt their private E2EE identity key
 */
async function deriveVaultWrappingKey(secretCode: string, saltBase64: string): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(`zoviyo-vault::${secretCode.trim()}`),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64) as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export interface GeneratedIdentityKeys {
  publicKeyX: string;
  publicKeyY: string;
  privateKey: CryptoKey;
  privateKeyJwk: JsonWebKey;
  safetyFingerprint: string;
}

export async function generateIdentityKeyPair(): Promise<GeneratedIdentityKeys> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicKeyX = pubJwk.x || '';
  const publicKeyY = pubJwk.y || '';
  const safetyFingerprint = await computePublicFingerprint(publicKeyX, publicKeyY);

  return {
    publicKeyX,
    publicKeyY,
    privateKey: pair.privateKey,
    privateKeyJwk: privJwk,
    safetyFingerprint,
  };
}

export async function computePublicFingerprint(x: string, y: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(`${x}.${y}`));
  const hex = bytesToHex(new Uint8Array(digest)).toUpperCase().slice(0, 16);
  return `${hex.slice(0, 4)} · ${hex.slice(4, 8)} · ${hex.slice(8, 12)} · ${hex.slice(12, 16)}`;
}

export async function computePairSafetyNumber(
  x1: string,
  y1: string,
  x2: string,
  y2: string
): Promise<string> {
  const pair = [`${x1}.${y1}`, `${x2}.${y2}`].sort().join('::');
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(pair));
  const hex = bytesToHex(new Uint8Array(digest)).toUpperCase().slice(0, 20);
  return `${hex.slice(0, 5)} ${hex.slice(5, 10)} ${hex.slice(10, 15)} ${hex.slice(15, 20)}`;
}

export async function encryptPrivateKeyForVault(
  privateKeyJwk: JsonWebKey,
  secretCode: string,
  saltBase64: string
): Promise<{ encryptedPrivateKey: string; privateKeyIv: string }> {
  const wrapKey = await deriveVaultWrappingKey(secretCode, saltBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = textEncoder.encode(JSON.stringify(privateKeyJwk));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    wrapKey,
    encoded
  );
  return {
    encryptedPrivateKey: bytesToBase64(new Uint8Array(encrypted)),
    privateKeyIv: bytesToBase64(iv),
  };
}

export async function decryptPrivateKeyFromVault(
  encryptedPrivateKey: string,
  privateKeyIv: string,
  secretCode: string,
  saltBase64: string
): Promise<{ privateKey: CryptoKey; privateKeyJwk: JsonWebKey }> {
  const wrapKey = await deriveVaultWrappingKey(secretCode, saltBase64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(privateKeyIv) as BufferSource },
    wrapKey,
    base64ToBytes(encryptedPrivateKey) as BufferSource
  );
  const jwk = JSON.parse(textDecoder.decode(decrypted)) as JsonWebKey;
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  return { privateKey, privateKeyJwk: jwk };
}

export async function importPeerPublicKey(publicKeyX: string, publicKeyY: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: publicKeyX,
      y: publicKeyY,
      ext: true,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
}

/**
 * Derives a shared AES-256-GCM key between two users via ECDH P-256
 */
export async function deriveSharedEcdhKey(
  myPrivateKey: CryptoKey,
  peerPublicX: string,
  peerPublicY: string
): Promise<CryptoKey> {
  const peerPub = await importPeerPublicKey(peerPublicX, peerPublicY);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    256
  );
  const hash = await crypto.subtle.digest('SHA-256', sharedBits);
  return crypto.subtle.importKey(
    'raw',
    hash,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Generates a fresh 256-bit random AES-GCM key for a private encrypted Group Chat
 */
export async function generateGroupAesKey(): Promise<{ key: CryptoKey; rawBase64: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey(
    'raw',
    raw as BufferSource,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  return { key, rawBase64: bytesToBase64(raw) };
}

export async function importGroupAesKeyFromBase64(rawBase64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(rawBase64);
  return crypto.subtle.importKey(
    'raw',
    raw as BufferSource,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

/**
 * Wraps a Group Chat's AES-256 key specifically for one member using ECDH(senderPriv, memberPub)
 */
export async function wrapGroupKeyForMember(
  groupRawBase64: string,
  myPrivateKey: CryptoKey,
  memberPublicX: string,
  memberPublicY: string
): Promise<{ wrappedRoomKey: string; wrappedKeyIv: string }> {
  const sharedKey = await deriveSharedEcdhKey(myPrivateKey, memberPublicX, memberPublicY);
  const { ciphertext, iv } = await encryptString(sharedKey, groupRawBase64);
  return { wrappedRoomKey: ciphertext, wrappedKeyIv: iv };
}

export async function unwrapGroupKeyForSelf(
  wrappedRoomKey: string,
  wrappedKeyIv: string,
  myPrivateKey: CryptoKey,
  keySenderPublicX: string,
  keySenderPublicY: string
): Promise<CryptoKey> {
  const sharedKey = await deriveSharedEcdhKey(myPrivateKey, keySenderPublicX, keySenderPublicY);
  const rawBase64 = await decryptString(sharedKey, wrappedRoomKey, wrappedKeyIv);
  return importGroupAesKeyFromBase64(rawBase64);
}

/**
 * Derives an AES-256-GCM room key for open public community groups so any member who joins can decrypt messages cleanly
 */
export async function derivePublicGroupKey(chatId: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    textEncoder.encode(`zoviyo-open-group-e2ee-v1::${chatId}`)
  );
  return crypto.subtle.importKey(
    'raw',
    digest,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptString(
  aesKey: CryptoKey,
  plaintext: string
): Promise<{ ciphertext: string; iv: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    aesKey,
    textEncoder.encode(plaintext)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptString(
  aesKey: CryptoKey,
  ciphertextBase64: string,
  ivBase64: string
): Promise<string> {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(ivBase64) as BufferSource },
    aesKey,
    base64ToBytes(ciphertextBase64) as BufferSource
  );
  return textDecoder.decode(decrypted);
}
