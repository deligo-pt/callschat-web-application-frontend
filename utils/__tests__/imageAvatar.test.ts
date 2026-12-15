import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getBackendBaseUrl,
  getDefaultAvatarFallbackUrl,
  getOptimizedImageUrl,
  getRawMediaUrl,
} from "../../utils/image";

describe("Image & Default Avatar URL Resolution", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;
  const originalUseImgproxy = process.env.NEXT_PUBLIC_USE_IMGPROXY;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = "https://api.callschat.test/api/v1/";
    process.env.NEXT_PUBLIC_API_URL = "";
    process.env.NEXT_PUBLIC_USE_IMGPROXY = "false";
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalBaseUrl;
    process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    process.env.NEXT_PUBLIC_USE_IMGPROXY = originalUseImgproxy;
  });

  it("strips trailing slashes in getBackendBaseUrl and resolves default fallback URL", () => {
    expect(getBackendBaseUrl()).toBe("https://api.callschat.test/api/v1");
    expect(getDefaultAvatarFallbackUrl()).toBe(
      "https://api.callschat.test/api/v1/media/default-avatar"
    );
  });

  it("returns the backend default avatar URL when key is null, undefined, or blank", () => {
    expect(getOptimizedImageUrl(null)).toBe(
      "https://api.callschat.test/api/v1/media/default-avatar"
    );
    expect(getOptimizedImageUrl(undefined)).toBe(
      "https://api.callschat.test/api/v1/media/default-avatar"
    );
    expect(getOptimizedImageUrl("   ")).toBe(
      "https://api.callschat.test/api/v1/media/default-avatar"
    );
  });

  it("resolves relative /api/v1/ preset avatar URLs cleanly without double-wrapping", () => {
    expect(getOptimizedImageUrl("/api/v1/media/default-avatars/default-03")).toBe(
      "https://api.callschat.test/api/v1/media/default-avatars/default-03"
    );
    expect(getRawMediaUrl("/api/v1/media/default-avatars/default-07")).toBe(
      "https://api.callschat.test/api/v1/media/default-avatars/default-07"
    );
  });

  it("routes preset object storage keys through /media/download without auth token", () => {
    expect(getOptimizedImageUrl("avatars/presets/default-avatar-05.jpeg")).toBe(
      "https://api.callschat.test/api/v1/media/download/avatars/presets/default-avatar-05.jpeg"
    );
  });

  it("preserves blob:, data:, and external https:// URLs unchanged", () => {
    expect(getOptimizedImageUrl("blob:http://localhost:3000/abc")).toBe(
      "blob:http://localhost:3000/abc"
    );
    expect(getOptimizedImageUrl("data:image/jpeg;base64,abc")).toBe(
      "data:image/jpeg;base64,abc"
    );
    expect(getOptimizedImageUrl("https://cdn.example.com/photo.jpg")).toBe(
      "https://cdn.example.com/photo.jpg"
    );
  });
});
