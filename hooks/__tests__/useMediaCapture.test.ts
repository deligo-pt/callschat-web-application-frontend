import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { classifyMicrophoneError, useMediaCapture } from "../useMediaCapture";

describe("classifyMicrophoneError (P1-07 / P2-05)", () => {
  it("classifies NotAllowedError as PERMISSION_DENIED with browser unlock steps", () => {
    const err = new DOMException("Permission denied", "NotAllowedError");
    const classified = classifyMicrophoneError(err);
    expect(classified.code).toBe("PERMISSION_DENIED");
    expect(classified.title).toMatch(/blocked/i);
    expect(classified.steps.length).toBeGreaterThanOrEqual(2);
  });

  it("classifies NotFoundError as NO_DEVICE", () => {
    const err = new DOMException("Requested device not found", "NotFoundError");
    expect(classifyMicrophoneError(err).code).toBe("NO_DEVICE");
  });

  it("classifies NotReadableError as IN_USE", () => {
    const err = new DOMException("Could not start audio source", "NotReadableError");
    expect(classifyMicrophoneError(err).code).toBe("IN_USE");
  });
});

describe("useMediaCapture (P1-07 / P2-05)", () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: originalMediaDevices,
      configurable: true,
    });
    globalThis.MediaRecorder = originalMediaRecorder;
  });

  it("sets UNSUPPORTED micError when mediaDevices is unavailable", async () => {
    Object.defineProperty(navigator, "mediaDevices", {
      value: undefined,
      configurable: true,
    });

    const { result } = renderHook(() => useMediaCapture());

    await act(async () => {
      await expect(result.current.startRecording()).rejects.toMatchObject({
        code: "UNSUPPORTED",
      });
    });

    expect(result.current.micError?.code).toBe("UNSUPPORTED");
    expect(result.current.isRecording).toBe(false);
    expect(result.current.isRequestingMic).toBe(false);
  });

  it("sets PERMISSION_DENIED micError when getUserMedia rejects with NotAllowedError", async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValue(new DOMException("Permission denied", "NotAllowedError"));
    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia },
      configurable: true,
    });
    class MockRecorder {
      static isTypeSupported = () => true;
    }
    globalThis.MediaRecorder = MockRecorder as unknown as typeof MediaRecorder;

    const { result } = renderHook(() => useMediaCapture());

    await act(async () => {
      await expect(result.current.startRecording()).rejects.toMatchObject({
        code: "PERMISSION_DENIED",
      });
    });

    expect(result.current.micError?.code).toBe("PERMISSION_DENIED");
    expect(result.current.isRecording).toBe(false);
  });

  it("records audio and returns a non-empty File while stopping all mic tracks on stopRecording", async () => {
    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    Object.defineProperty(navigator, "mediaDevices", {
      value: { getUserMedia: vi.fn().mockResolvedValue(fakeStream) },
      configurable: true,
    });

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      stream: MediaStream;
      mimeType = "audio/webm;codecs=opus";
      state: RecordingState = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      constructor(stream: MediaStream) {
        this.stream = stream;
      }

      start() {
        this.state = "recording";
        this.ondataavailable?.({ data: new Blob(["voice-bytes"], { type: this.mimeType }) });
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    globalThis.MediaRecorder = FakeMediaRecorder as unknown as typeof MediaRecorder;

    const { result } = renderHook(() => useMediaCapture());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(result.current.isRecording).toBe(true);
    expect(result.current.micError).toBeNull();

    let file: File | null = null;
    await act(async () => {
      file = await result.current.stopRecording();
    });

    expect(file).not.toBeNull();
    expect(file!.size).toBeGreaterThan(0);
    expect(file!.name).toMatch(/^audio_\d+\.webm$/);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(result.current.isRecording).toBe(false);
  });
});
