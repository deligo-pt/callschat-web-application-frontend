import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { ChatInput } from "../ChatInput";

vi.mock("@/context/UserContext", () => ({
  useUser: () => ({
    quickReplies: [
      { id: "qr-1", shortcut: "/hello", content: "Hello there!" },
    ],
  }),
}));

vi.mock("@/hooks/useMediaCapture", () => ({
  useMediaCapture: () => ({
    isRecording: false,
    recordingDuration: 0,
    startRecording: vi.fn(),
    stopRecording: vi.fn(),
    cancelRecording: vi.fn(),
    isCameraOpen: false,
    videoRef: { current: null },
    startCamera: vi.fn(),
    stopCamera: vi.fn(),
    capturePhoto: vi.fn(),
  }),
}));

vi.mock("next/dynamic", () => ({
  default: () => () => null,
}));

describe("ChatInput rapid typing regression (Defect 04)", () => {
  it("preserves all 300 rapidly typed characters without throwing React error #185", () => {
    const onSend = vi.fn();
    const onTyping = vi.fn();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { getByPlaceholderText } = render(
      <ChatInput
        onSend={onSend}
        isReady={true}
        isUploading={false}
        onTyping={onTyping}
      />
    );

    const textarea = getByPlaceholderText("Type a message") as HTMLTextAreaElement;
    const payload = Array.from({ length: 15 }, (_, idx) => `Segment-${idx} 0123456789 `).join("");
    expect(payload.length).toBeGreaterThanOrEqual(300);

    let accumulated = "";
    for (let i = 0; i < payload.length; i++) {
      accumulated += payload[i];
      fireEvent.change(textarea, { target: { value: accumulated } });
    }

    expect(textarea.value).toBe(payload);
    expect(textarea.value.length).toBe(payload.length);
    expect(errorSpy).not.toHaveBeenCalled();

    errorSpy.mockRestore();
  });
});
