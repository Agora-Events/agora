/**
 * coverImageUpload.ts — Issue #2030
 *
 * Validation and upload utilities for event cover images in the mobile
 * creation wizard. Validates image dimensions, file size, and MIME type,
 * uploads via `POST /api/v1/upload/image` with progress tracking, and
 * validates the returned public URL so a failed upload can never publish
 * a broken image URL.
 */
import { apiUrl } from '@/constants/api';

export const COVER_IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB
export const COVER_IMAGE_MIN_WIDTH = 640;
export const COVER_IMAGE_MIN_HEIGHT = 360;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export interface CoverImageCandidate {
  uri: string;
  width?: number | null;
  height?: number | null;
  fileSize?: number | null;
  mimeType?: string | null;
}

export type CoverImageValidationResult =
  | { valid: true; mimeType: string }
  | { valid: false; message: string };

export function inferImageMimeType(uri: string, explicitMimeType?: string | null): string {
  if (explicitMimeType && explicitMimeType.trim()) {
    const normalized = explicitMimeType.trim().toLowerCase();
    return normalized === 'image/jpg' ? 'image/jpeg' : normalized;
  }
  const lower = uri.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

/**
 * Validates selected cover image format, file size, and pixel dimensions with
 * actionable error messages.
 */
export function validateCoverImage(
  candidate: CoverImageCandidate
): CoverImageValidationResult {
  if (!candidate.uri || !candidate.uri.trim()) {
    return { valid: false, message: 'No image file was selected.' };
  }

  const mimeType = inferImageMimeType(candidate.uri, candidate.mimeType);
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
    return {
      valid: false,
      message: 'Unsupported image format. Please choose a JPEG, PNG, or WebP image.',
    };
  }

  if (
    typeof candidate.fileSize === 'number' &&
    Number.isFinite(candidate.fileSize) &&
    candidate.fileSize > COVER_IMAGE_MAX_BYTES
  ) {
    const sizeMb = (candidate.fileSize / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      message: `Image is too large (${sizeMb} MB). Maximum allowed file size is 5 MB.`,
    };
  }

  if (
    typeof candidate.width === 'number' &&
    typeof candidate.height === 'number' &&
    (candidate.width < COVER_IMAGE_MIN_WIDTH || candidate.height < COVER_IMAGE_MIN_HEIGHT)
  ) {
    return {
      valid: false,
      message: `Image dimensions (${candidate.width} × ${candidate.height} px) are too small. Please select an image at least ${COVER_IMAGE_MIN_WIDTH} × ${COVER_IMAGE_MIN_HEIGHT} px.`,
    };
  }

  return { valid: true, mimeType };
}

/**
 * Ensures only a valid remote http(s) URL returned by the upload API can be
 * published with an event.
 */
export function isValidUploadedImageUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Uploads a validated cover image file to `POST /api/v1/upload/image`
 * (multipart/form-data), reporting progress (0–100) and verifying that the
 * server returns a valid remote URL.
 */
export async function uploadCoverImage(
  fileUri: string,
  mimeType: string,
  token: string,
  onProgress: (pct: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', apiUrl('/upload/image'));
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        onProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const body = JSON.parse(xhr.responseText);
          const url = body?.data?.url ?? body?.url;
          if (!isValidUploadedImageUrl(url)) {
            reject(new Error('Image upload did not return a valid image URL.'));
            return;
          }
          resolve(url.trim());
        } catch {
          reject(new Error('Invalid response from image upload endpoint.'));
        }
      } else {
        reject(new Error(`Image upload failed (${xhr.status}). Please retry.`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading cover image.'));
    xhr.ontimeout = () => reject(new Error('Cover image upload timed out.'));
    xhr.timeout = 60_000;

    const ext =
      mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
    const formData = new FormData();
    formData.append('file', {
      uri: fileUri,
      type: mimeType,
      name: `cover.${ext}`,
    } as unknown as Blob);

    xhr.send(formData);
  });
}
