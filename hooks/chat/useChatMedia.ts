import { useState, useCallback, useRef } from "react";
import { chatService } from "@/services/chat.service";
import { compressImage } from "@/utils/image";
import { toast } from "sonner";

export interface MediaUploadResult {
  success: boolean;
  mediaUrl?: string;
  mediaType?: string;
  error?: string;
}

export interface MediaUploadOptions {
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface AxiosLikeError {
  code?: string;
  message?: string;
  response?: {
    status?: number;
    data?: {
      error?: { message?: string } | string;
      message?: string;
    };
  };
}

function normalizeUploadError(err: unknown): string {
  const axiosErr = err as AxiosLikeError | null;
  if (axiosErr?.code === "ERR_CANCELED") {
    return "Upload canceled.";
  }
  if (axiosErr?.code === "ECONNABORTED") {
    return "Upload timed out. Please try again.";
  }
  if (axiosErr?.response?.status === 413) {
    return "File size exceeds server upload limit.";
  }
  const serverErr = axiosErr?.response?.data?.error;
  if (typeof serverErr === "string" && serverErr.trim()) {
    return serverErr;
  }
  if (serverErr && typeof serverErr === "object" && serverErr.message) {
    return serverErr.message;
  }
  if (axiosErr?.response?.data?.message) {
    return axiosErr.response.data.message;
  }
  if (axiosErr?.code === "ERR_NETWORK" || (err instanceof Error && err.message === "Network Error")) {
    return "Network error during upload. Check your connection and retry.";
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return "Failed to upload file.";
}

export function useChatMedia() {
  const [activeUploadsCount, setActiveUploadsCount] = useState(0);
  const activeUploadsRef = useRef(0);

  const uploadMedia = useCallback(
    async (
      conversationId: string,
      file: File,
      options?: MediaUploadOptions
    ): Promise<MediaUploadResult> => {
      activeUploadsRef.current += 1;
      setActiveUploadsCount(activeUploadsRef.current);
      options?.onProgress?.(0);

      try {
        let finalFile = file;
        if (file.type.startsWith("image/") && !file.type.includes("svg")) {
          try {
            finalFile = await compressImage(file, 1920, 0.8);
          } catch (compressErr) {
            console.warn("[useChatMedia] Image compression fallback to raw file:", compressErr);
          }
        }

        const uploadRes = await chatService.uploadMedia(conversationId, finalFile, {
          onProgress: options?.onProgress,
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
        });

        if (uploadRes?.success && uploadRes?.data?.mediaUrl) {
          const mediaUrl = uploadRes.data.mediaUrl;
          const mediaType =
            uploadRes.data.mediaType ||
            (file.type.startsWith("image/")
              ? "image"
              : file.type.startsWith("video/")
              ? "video"
              : file.type.startsWith("audio/")
              ? "audio"
              : "document");

          return { success: true, mediaUrl, mediaType };
        }

        const errMsg =
          (typeof uploadRes?.error === "string" && uploadRes.error) ||
          uploadRes?.error?.message ||
          uploadRes?.message ||
          "Failed to upload file.";
        toast.error(errMsg);
        return { success: false, error: errMsg };
      } catch (err: unknown) {
        const errMsg = normalizeUploadError(err);
        toast.error(errMsg);
        return { success: false, error: errMsg };
      } finally {
        activeUploadsRef.current = Math.max(0, activeUploadsRef.current - 1);
        setActiveUploadsCount(activeUploadsRef.current);
      }
    },
    []
  );

  return {
    isUploading: activeUploadsCount > 0,
    activeUploadsCount,
    uploadMedia,
  };
}
