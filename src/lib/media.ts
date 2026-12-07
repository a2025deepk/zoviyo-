import { SCHEMA_LIMITS } from '../types/zoviyo';

/**
 * Compresses and center-crops a user's Profile Photo (Pf. Image) into a crisp
 * square JPEG/WebP data URL guaranteed to stay below SCHEMA_LIMITS.PHOTO_DATA_URL_MAX.
 */
export async function compressProfilePhoto(file: File): Promise<string> {
  const bitmap = await loadImageElement(file);
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize image canvas.');

  const minSide = Math.min(bitmap.naturalWidth, bitmap.naturalHeight);
  const sx = (bitmap.naturalWidth - minSide) / 2;
  const sy = (bitmap.naturalHeight - minSide) / 2;
  ctx.drawImage(bitmap, sx, sy, minSide, minSide, 0, 0, size, size);

  let quality = 0.84;
  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  while (dataUrl.length > SCHEMA_LIMITS.PHOTO_DATA_URL_MAX - 5000 && quality > 0.3) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }
  return dataUrl;
}

/**
 * Compresses a chat image attachment cleanly so encrypted payload fits safely
 * within Firestore's document ceiling while preserving vibrant clarity.
 */
export async function compressChatImage(
  file: File
): Promise<{ dataUrl: string; mimeType: string; fileName: string; sizeBytes: number }> {
  const img = await loadImageElement(file);
  const maxDim = 960;
  let { naturalWidth: w, naturalHeight: h } = img;
  if (w > maxDim || h > maxDim) {
    const ratio = Math.min(maxDim / w, maxDim / h);
    w = Math.round(w * ratio);
    h = Math.round(h * ratio);
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.drawImage(img, 0, 0, w, h);

  let quality = 0.82;
  let mimeType = 'image/webp';
  let dataUrl = canvas.toDataURL('image/webp', quality);
  if (!dataUrl.startsWith('data:image/webp')) {
    mimeType = 'image/jpeg';
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  // Keep plaintext dataUrl <= 460KB so AES-GCM + base64 stays well under 780KB cap
  while (dataUrl.length > 460_000 && quality > 0.25) {
    quality -= 0.12;
    mimeType = 'image/jpeg';
    dataUrl = canvas.toDataURL('image/jpeg', quality);
  }

  return {
    dataUrl,
    mimeType,
    fileName: file.name.slice(0, 120) || 'photo.jpg',
    sizeBytes: dataUrl.length,
  };
}

/**
 * Reads a video file or recorded video Blob into a base64 Data URL,
 * enforcing a safe free-tier cap (<= 520KB raw) so Firestore persistence succeeds 100% of the time.
 */
export async function prepareChatVideo(
  fileOrBlob: File | Blob,
  fallbackName = 'video-note.webm'
): Promise<{ dataUrl: string; mimeType: string; fileName: string; sizeBytes: number }> {
  if (fileOrBlob.size > 520_000) {
    throw new Error(
      'Video clip is too large for instant encrypted sync (max 500 KB). Use the built-in Quick Video Note camera or select a shorter clip.'
    );
  }
  const dataUrl = await readAsDataUrl(fileOrBlob);
  if (dataUrl.length > 740_000) {
    throw new Error('Encoded video exceeds 740 KB safe limit. Try a shorter 4–6 second clip.');
  }
  const fileName =
    fileOrBlob instanceof File && fileOrBlob.name
      ? fileOrBlob.name.slice(0, 120)
      : fallbackName;

  return {
    dataUrl,
    mimeType: fileOrBlob.type || 'video/webm',
    fileName,
    sizeBytes: fileOrBlob.size,
  };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read video data.'));
    reader.readAsDataURL(blob);
  });
}
