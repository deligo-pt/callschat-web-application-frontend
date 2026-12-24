// utils/image.ts

export function getBackendBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:8000/api/v1';
  return raw.replace(/\/+$/, '');
}

export function getDefaultAvatarFallbackUrl(): string {
  return `${getBackendBaseUrl()}/media/default-avatar`;
}

function resolveRelativeApiPath(key: string): string | null {
  if (key.startsWith('/api/v1/')) {
    return `${getBackendBaseUrl()}${key.slice('/api/v1'.length)}`;
  }
  if (key.startsWith('/media/')) {
    return `${getBackendBaseUrl()}${key}`;
  }
  return null;
}

export function getOptimizedImageUrl(key?: string | null, width = 0, height = 0): string {
  // If no key is provided, return the backend's primary default avatar endpoint
  if (!key || !key.trim()) return getDefaultAvatarFallbackUrl();

  const trimmedKey = key.trim();

  // Optimistic upload previews and base64 strings
  if (trimmedKey.startsWith('blob:') || trimmedKey.startsWith('data:')) {
    return trimmedKey;
  }

  // Relative backend API paths (e.g. /api/v1/media/default-avatars/default-03)
  const resolvedApiUrl = resolveRelativeApiPath(trimmedKey);
  if (resolvedApiUrl) {
    return resolvedApiUrl;
  }

  const rustFsUrl = process.env.NEXT_PUBLIC_RUSTFS_URL || 'http://localhost:9100';
  const bucket = process.env.NEXT_PUBLIC_S3_BUCKET || 'calls-chat-media';
  const imgproxyUrl = process.env.NEXT_PUBLIC_IMGPROXY_URL;
  const useImgproxy = process.env.NEXT_PUBLIC_USE_IMGPROXY === 'true';

  let rawKey = trimmedKey;

  // Intercept RustFs full URLs and extract the key
  if (trimmedKey.startsWith(rustFsUrl)) {
    const prefix = `${rustFsUrl}/${bucket}/`;
    if (trimmedKey.startsWith(prefix)) {
      rawKey = trimmedKey.slice(prefix.length);
    }
  } else if (trimmedKey.startsWith('http://') || trimmedKey.startsWith('https://')) {
    // Already an absolute HTTP/HTTPS URL (e.g. Google OAuth photo or UI avatars)
    return trimmedKey;
  }

  // Strip leading slash if any
  rawKey = rawKey.replace(/^\/+/, '');

  // If imgproxy is explicitly enabled and configured, and rawKey is valid
  if (useImgproxy && imgproxyUrl && !imgproxyUrl.includes('test-img.callschat.com')) {
    if (width === 0 && height === 0) {
      return `${imgproxyUrl}/insecure/plain/s3://${bucket}/${rawKey}`;
    }
    return `${imgproxyUrl}/insecure/rs:fill:${width}:${height}/plain/s3://${bucket}/${rawKey}`;
  }

  // Production-grade resilient resolution: route via the backend streaming proxy endpoint
  // (/api/v1/media/download/*). This guarantees CORS, Range support, and token authentication.
  return getRawMediaUrl(rawKey);
}

export function getRawMediaUrl(key?: string | null): string {
  if (!key || !key.trim()) return '';

  const trimmedKey = key.trim();

  if (trimmedKey.startsWith('blob:') || trimmedKey.startsWith('data:')) {
    return trimmedKey;
  }

  const resolvedApiUrl = resolveRelativeApiPath(trimmedKey);
  if (resolvedApiUrl) {
    return resolvedApiUrl;
  }

  const rustFsUrl = process.env.NEXT_PUBLIC_RUSTFS_URL || 'http://localhost:9100';
  const bucket = process.env.NEXT_PUBLIC_S3_BUCKET || 'calls-chat-media';

  let rawKey = trimmedKey;

  // Intercept RustFs full URLs and extract the key for backend proxy
  if (trimmedKey.startsWith(rustFsUrl)) {
    const prefix = `${rustFsUrl}/${bucket}/`;
    if (trimmedKey.startsWith(prefix)) {
      rawKey = trimmedKey.slice(prefix.length);
    }
  } else if (trimmedKey.startsWith('http://') || trimmedKey.startsWith('https://')) {
    return trimmedKey;
  }

  // Strip leading slash if any
  rawKey = rawKey.replace(/^\/+/, '');

  // Use the backend proxy endpoint for media streaming
  const backendUrl = getBackendBaseUrl();
  let url = `${backendUrl}/media/download/${rawKey}`;

  // Public catalog assets and avatars do not require an authorization token.
  // Private assets (e.g. chats/...) receive ?token= for browser img/audio/video elements.
  if (
    typeof window !== 'undefined' &&
    !rawKey.startsWith('avatars/') &&
    !rawKey.startsWith('catalog/')
  ) {
    const token = localStorage.getItem('accessToken');
    if (token) {
      url += `?token=${encodeURIComponent(token)}`;
    }
  }

  return url;
}

/**
 * Compresses an image file on the client side using the Canvas API.
 * This prevents massive file uploads from crashing against Nginx 1MB limits
 * and saves user bandwidth, creating a production-grade experience.
 * 
 * @param file The original image file
 * @param maxDim Maximum width or height (preserves aspect ratio)
 * @param quality JPEG compression quality (0 to 1)
 */
export async function compressImage(
  file: File,
  maxDim = 800,
  quality = 0.7,
  timeoutMs = 8000
): Promise<File> {
  return new Promise((resolve) => {
    // Skip non-images, animated/vector images, and already-small images (< 350 KB)
    if (
      !file.type.startsWith('image/') ||
      file.type === 'image/svg+xml' ||
      file.type === 'image/gif' ||
      file.size < 350 * 1024
    ) {
      return resolve(file);
    }

    let settled = false;
    const finish = (result: File) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish(file);
    }, timeoutMs);

    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        // Calculate aspect ratio and new dimensions if the image is too large
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) return finish(file); // Fallback if canvas is not supported

        ctx.drawImage(img, 0, 0, width, height);

        // Convert the canvas drawing back to a Blob, forcing JPEG for best compression
        canvas.toBlob(
          (blob) => {
            if (blob) {
              const newFileName = file.name.replace(/\.[^/.]+$/, "") + ".jpg";
              const compressedFile = new File([blob], newFileName, {
                type: 'image/jpeg',
                lastModified: Date.now(),
              });
              finish(compressedFile);
            } else {
              finish(file); // Fallback
            }
          },
          'image/jpeg',
          quality
        );
      };

      img.onerror = () => finish(file); // Fallback on image load error
      img.src = e.target?.result as string;
    };

    reader.onerror = () => finish(file); // Fallback on read error
    reader.readAsDataURL(file);
  });
}

