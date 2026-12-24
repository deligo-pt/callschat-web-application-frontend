import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MessageBubble } from "../MessageBubble";

vi.mock("@/context/ContactsContext", () => ({
  useContacts: () => ({
    getContact: () => undefined,
  }),
}));

vi.mock("@/components/providers/CallContext", () => ({
  useCallContext: () => ({
    initiateCall: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

const baseMsg = {
  id: "msg-1",
  senderId: "user-me",
  text: "QA test 1 — Hello from Personal account",
  createdAt: "2026-12-23T10:32:00.000Z",
  isEdited: true,
};

describe("MessageBubble reaction-chip clearance (P1-02)", () => {
  it("adds extra top margin (mt-3.5) on the timestamp row when reactions are present", () => {
    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          reactions: [{ id: "r1", emoji: "👍", userId: "user-me" }],
        }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
      />
    );

    const editedLabel = screen.getByText("(edited)");
    const timestampRow = editedLabel.parentElement?.parentElement;
    expect(timestampRow?.className).toContain("mt-3.5");
    expect(timestampRow?.className).not.toContain("mt-1");

    const reactionChip = screen.getByText("👍").closest("div");
    expect(reactionChip?.className).toContain("right-2.5");
  });

  it("preserves compact mt-1 spacing when no reactions exist", () => {
    render(
      <MessageBubble
        msg={{ ...baseMsg, reactions: [] }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
      />
    );

    const editedLabel = screen.getByText("(edited)");
    const timestampRow = editedLabel.parentElement?.parentElement;
    expect(timestampRow?.className).toContain("mt-1");
    expect(timestampRow?.className).not.toContain("mt-3.5");
  });
});

describe("MessageBubble long-message Read more toggle (P1-03)", () => {
  it("collapses very long messages with a Read more button and expands on click", () => {
    const tailMarker = "END_MARKER_VISIBLE_AFTER_EXPAND";
    const longText = `${"Long QA test sentence to verify wrapping and expansion. ".repeat(16)}${tailMarker}`;

    render(
      <MessageBubble
        msg={{ ...baseMsg, text: longText }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
      />
    );

    expect(screen.queryByText(new RegExp(tailMarker))).toBeNull();
    const readMoreBtn = screen.getByRole("button", { name: "Read more" });
    fireEvent.click(readMoreBtn);

    expect(screen.getByText(new RegExp(tailMarker))).toBeTruthy();
    const showLessBtn = screen.getByRole("button", { name: "Show less" });
    fireEvent.click(showLessBtn);

    expect(screen.queryByText(new RegExp(tailMarker))).toBeNull();
    expect(screen.getByRole("button", { name: "Read more" })).toBeTruthy();
  });

  it("does not show Read more for normal-length messages", () => {
    render(
      <MessageBubble
        msg={{ ...baseMsg, text: "Normal message under 700 characters." }}
        isMe={false}
        showTail={true}
        currentUserId="user-me"
      />
    );

    expect(screen.queryByRole("button", { name: "Read more" })).toBeNull();
  });
});

describe("MessageBubble image upload progress & retry (P1-05)", () => {
  it("displays live upload percentage on an optimistic uploading image", () => {
    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          id: "optimistic-img-1",
          text: "QA image test",
          mediaType: "image",
          mediaUrl: "blob:https://callschat.com/test-image-uuid",
          status: "SENDING",
          uploadProgress: 42,
        }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
      />
    );

    expect(screen.getByText("42%")).toBeTruthy();
  });

  it("shows error message and clickable Retry button when image upload fails", () => {
    const onRetry = vi.fn();

    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          id: "optimistic-img-2",
          text: "QA image test",
          mediaType: "image",
          mediaUrl: "blob:https://callschat.com/test-image-uuid",
          status: "FAILED",
          uploadError: "Upload timed out. Please try again.",
        }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
        onRetry={onRetry}
      />
    );

    expect(screen.getByText("Upload timed out. Please try again.")).toBeTruthy();
    const retryBtn = screen.getByRole("button", { name: "Retry" });
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledWith("optimistic-img-2");
  });
});

describe("MessageBubble document filename, size, progress & retry (P1-06)", () => {
  it("displays real filename, formatted size, and progress % instead of blob UUID while uploading", () => {
    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          id: "optimistic-doc-1",
          text: "QA document test",
          mediaType: "document",
          mediaUrl: "blob:https://callschat.com/cdf770ae-3d96-4a14-8921-7a80592bacb6",
          fileName: "QA-Test-File.txt",
          fileSize: 2048,
          status: "SENDING",
          uploadProgress: 65,
        }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
      />
    );

    expect(screen.getByText("QA-Test-File.txt")).toBeTruthy();
    expect(screen.queryByText(/cdf770ae-3d96/)).toBeNull();
    expect(screen.getByText("2.0 KB · Uploading 65%")).toBeTruthy();
  });

  it("shows error message and clickable Retry button when document upload fails", () => {
    const onRetry = vi.fn();

    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          id: "optimistic-doc-2",
          text: "",
          mediaType: "document",
          mediaUrl: "blob:https://callschat.com/43409b6b-00ec-4f32-b962-30834027d382",
          fileName: "Invoice-2026.pdf",
          fileSize: 512000,
          status: "FAILED",
          uploadError: "Upload timed out. Please try again.",
        }}
        isMe={true}
        showTail={true}
        currentUserId="user-me"
        onRetry={onRetry}
      />
    );

    expect(screen.getByText("Invoice-2026.pdf")).toBeTruthy();
    expect(screen.getByText("500.0 KB · Upload timed out. Please try again.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith("optimistic-doc-2");
  });

  it("strips backend timestamp_userId storage prefix from uploaded server document URLs", () => {
    render(
      <MessageBubble
        msg={{
          ...baseMsg,
          id: "server-doc-1",
          text: "",
          mediaType: "document",
          mediaUrl: "chats/conv1/1797316257682_cmxfj7t7_QA-Test-File.txt",
        }}
        isMe={false}
        showTail={true}
        currentUserId="user-me"
      />
    );

    expect(screen.getByText("QA-Test-File.txt")).toBeTruthy();
    const link = screen.getByRole("link");
    expect(link.getAttribute("download")).toBe("QA-Test-File.txt");
  });
});
