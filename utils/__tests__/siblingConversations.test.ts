import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SIBLING_THREADS_UPDATED_EVENT,
  extractCallLogId,
  getPeerConversations,
  getPeerIdForConversation,
  getSiblingConversationIds,
  mergeAndDedupeRawMessages,
  registerPeerConversation,
  type RawMergeableMessage,
} from "../siblingConversations";

interface TestMessage extends RawMergeableMessage {
  text?: string;
}

describe("siblingConversations registry", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers and retrieves peer and sibling conversations with deduplication", () => {
    registerPeerConversation("user-a", "user-b", "conv-1");
    registerPeerConversation("user-a", "user-b", "conv-2");
    registerPeerConversation("user-a", "user-b", "conv-1");

    expect(getPeerConversations("user-a", "user-b")).toEqual(["conv-1", "conv-2"]);
    expect(getSiblingConversationIds("user-a", "user-b", "conv-1")).toEqual(["conv-2"]);
    expect(getSiblingConversationIds("user-a", "user-b", "conv-2")).toEqual(["conv-1"]);
  });

  it("caps registered conversations per peer at 5 (keeping most recent)", () => {
    for (let i = 1; i <= 7; i += 1) {
      registerPeerConversation("user-a", "user-b", `conv-${i}`);
    }

    expect(getPeerConversations("user-a", "user-b")).toEqual([
      "conv-3",
      "conv-4",
      "conv-5",
      "conv-6",
      "conv-7",
    ]);
  });

  it("isolates registries across different current user IDs", () => {
    registerPeerConversation("user-a", "peer-x", "conv-a1");
    registerPeerConversation("user-b", "peer-x", "conv-b1");

    expect(getPeerConversations("user-a", "peer-x")).toEqual(["conv-a1"]);
    expect(getPeerConversations("user-b", "peer-x")).toEqual(["conv-b1"]);
  });

  it("ignores invalid IDs, self peerIds, and group conversations", () => {
    window.localStorage.setItem("is_group_group-1", "true");

    expect(registerPeerConversation("user-a", "user-a", "conv-self")).toEqual([]);
    expect(registerPeerConversation("user-a", "null", "conv-null")).toEqual([]);
    expect(registerPeerConversation("user-a", "undefined", "conv-undef")).toEqual([]);
    expect(registerPeerConversation("user-a", "", "conv-empty")).toEqual([]);
    expect(registerPeerConversation("user-a", "peer-1", "group-1")).toEqual([]);

    expect(getPeerConversations("user-a", "peer-1")).toEqual([]);
  });

  it("performs reverse lookup via getPeerIdForConversation", () => {
    registerPeerConversation("user-a", "peer-1", "conv-10");
    registerPeerConversation("user-a", "peer-2", "conv-20");

    expect(getPeerIdForConversation("user-a", "conv-10")).toBe("peer-1");
    expect(getPeerIdForConversation("user-a", "conv-20")).toBe("peer-2");
    expect(getPeerIdForConversation("user-a", "conv-missing")).toBeNull();
  });

  it("dispatches SIBLING_THREADS_UPDATED_EVENT only when a new thread is added", () => {
    const listener = vi.fn();
    window.addEventListener(SIBLING_THREADS_UPDATED_EVENT, listener);

    registerPeerConversation("user-a", "peer-1", "conv-1");
    registerPeerConversation("user-a", "peer-1", "conv-1");
    registerPeerConversation("user-a", "peer-1", "conv-2");

    expect(listener).toHaveBeenCalledTimes(2);
    const secondEvent = listener.mock.calls[1][0] as CustomEvent;
    expect(secondEvent.detail).toEqual({
      myUserId: "user-a",
      peerId: "peer-1",
      conversationId: "conv-2",
      conversationIds: ["conv-1", "conv-2"],
    });

    window.removeEventListener(SIBLING_THREADS_UPDATED_EVENT, listener);
  });
});

describe("extractCallLogId", () => {
  it("extracts callId from valid call messages and ignores non-call/malformed payloads", () => {
    expect(
      extractCallLogId({
        mediaType: "call",
        mediaUrl: JSON.stringify({ callId: "call-123", status: "ENDED" }),
      })
    ).toBe("call-123");

    expect(
      extractCallLogId({
        mediaType: "image",
        mediaUrl: JSON.stringify({ callId: "call-123" }),
      })
    ).toBeNull();

    expect(
      extractCallLogId({
        mediaType: "call",
        mediaUrl: "{not-valid-json",
      })
    ).toBeNull();
  });
});

describe("mergeAndDedupeRawMessages", () => {
  it("interleaves messages chronologically across sibling threads and ties deterministically", () => {
    const threadA: TestMessage[] = [
      { id: "m3", createdAt: "2026-12-23T10:02:00.000Z", text: "from A 2" },
      { id: "m1", createdAt: "2026-12-23T10:00:00.000Z", text: "from A 1" },
    ];
    const threadB: TestMessage[] = [
      { id: "m2b", createdAt: "2026-12-23T10:01:00.000Z", text: "from B tie b" },
      { id: "m2a", createdAt: "2026-12-23T10:01:00.000Z", text: "from B tie a" },
    ];

    const merged = mergeAndDedupeRawMessages([threadA, threadB]);
    expect(merged.map((m) => m.id)).toEqual(["m1", "m2a", "m2b", "m3"]);
  });

  it("deduplicates by id and keeps the entry with richer receipts/reactions", () => {
    const sparse: TestMessage = {
      id: "dup-1",
      createdAt: "2026-12-23T10:00:00.000Z",
      receipts: [],
      reactions: [],
      text: "sparse",
    };
    const rich: TestMessage = {
      id: "dup-1",
      createdAt: "2026-12-23T10:00:00.000Z",
      receipts: [{ id: "r1" }],
      reactions: [{ id: "rx1" }],
      text: "rich",
    };

    const merged = mergeAndDedupeRawMessages([[sparse], [rich]]);
    expect(merged).toHaveLength(1);
    expect(merged[0].text).toBe("rich");
  });

  it("deduplicates cross-thread call-log bubbles sharing the same callId while preserving distinct and malformed call entries", () => {
    const batchA: TestMessage[] = [
      {
        id: "call-msg-a",
        createdAt: "2026-12-23T11:02:00.000Z",
        mediaType: "call",
        mediaUrl: JSON.stringify({ callId: "call-shared", durationSeconds: 28 }),
        receipts: [],
      },
      {
        id: "call-msg-unique",
        createdAt: "2026-12-23T11:04:00.000Z",
        mediaType: "call",
        mediaUrl: JSON.stringify({ callId: "call-video", durationSeconds: 25 }),
      },
      {
        id: "call-msg-bad-json-1",
        createdAt: "2026-12-23T11:05:00.000Z",
        mediaType: "call",
        mediaUrl: "not-json",
      },
    ];

    const batchB: TestMessage[] = [
      {
        id: "call-msg-b",
        createdAt: "2026-12-23T11:02:00.000Z",
        mediaType: "call",
        mediaUrl: JSON.stringify({ callId: "call-shared", durationSeconds: 28 }),
        receipts: [{ id: "rc-1" }],
      },
      {
        id: "call-msg-bad-json-2",
        createdAt: "2026-12-23T11:06:00.000Z",
        mediaType: "call",
        mediaUrl: "also-not-json",
      },
    ];

    const merged = mergeAndDedupeRawMessages([batchA, batchB]);
    expect(merged.map((m) => m.id)).toEqual([
      "call-msg-b",
      "call-msg-unique",
      "call-msg-bad-json-1",
      "call-msg-bad-json-2",
    ]);
  });
});
