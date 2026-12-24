import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useChatMedia } from "../useChatMedia";
import { chatService } from "@/services/chat.service";

vi.mock("@/services/chat.service", () => ({
  chatService: {
    uploadMedia: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe("useChatMedia (P1-05)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards upload progress callbacks and returns uploaded media metadata", async () => {
    const mockUpload = vi.mocked(chatService.uploadMedia);
    mockUpload.mockImplementation(async (_convId, _file, options) => {
      options?.onProgress?.(45);
      options?.onProgress?.(100);
      return {
        success: true,
        data: { mediaUrl: "chats/conv-1/photo.webp", mediaType: "image" },
      };
    });

    const { result } = renderHook(() => useChatMedia());
    const file = new File(["tiny-image-bytes"], "photo.png", { type: "image/png" });
    const progressValues: number[] = [];

    let res;
    await act(async () => {
      res = await result.current.uploadMedia("conv-1", file, {
        onProgress: (pct) => progressValues.push(pct),
      });
    });

    expect(res).toEqual({
      success: true,
      mediaUrl: "chats/conv-1/photo.webp",
      mediaType: "image",
    });
    expect(progressValues).toEqual([0, 45, 100]);
    expect(result.current.isUploading).toBe(false);
  });

  it("returns a clear timeout message on ECONNABORTED and resets isUploading", async () => {
    const mockUpload = vi.mocked(chatService.uploadMedia);
    mockUpload.mockRejectedValue({ code: "ECONNABORTED", message: "timeout of 60000ms exceeded" });

    const { result } = renderHook(() => useChatMedia());
    const file = new File(["img"], "photo.jpg", { type: "image/jpeg" });

    let res;
    await act(async () => {
      res = await result.current.uploadMedia("conv-1", file);
    });

    expect(res).toEqual({
      success: false,
      error: "Upload timed out. Please try again.",
    });
    expect(result.current.isUploading).toBe(false);
  });

  it("returns a clear size-limit message on HTTP 413", async () => {
    const mockUpload = vi.mocked(chatService.uploadMedia);
    mockUpload.mockRejectedValue({ response: { status: 413 } });

    const { result } = renderHook(() => useChatMedia());
    const file = new File(["big"], "large.png", { type: "image/png" });

    let res;
    await act(async () => {
      res = await result.current.uploadMedia("conv-1", file);
    });

    expect(res).toEqual({
      success: false,
      error: "File size exceeds server upload limit.",
    });
    expect(result.current.isUploading).toBe(false);
  });
});
