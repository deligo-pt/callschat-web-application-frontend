export const SIBLING_THREADS_UPDATED_EVENT = "callschat:sibling_threads_updated";

const MAX_PEERS = 200;
const MAX_THREADS_PER_PEER = 5;

const getStorageKey = (myUserId: string): string =>
  `callschat_peer_threads_${myUserId}`;

export interface RawMergeableMessage {
  id: string;
  createdAt: string;
  mediaType?: string | null;
  mediaUrl?: string | null;
  receipts?: unknown[];
  reactions?: unknown[];
}

export interface SiblingThreadsUpdatedDetail {
  myUserId: string;
  peerId: string;
  conversationId: string;
  conversationIds: string[];
}

const isValidIdentifier = (value: string | null | undefined): value is string =>
  Boolean(
    value &&
      typeof value === "string" &&
      value !== "null" &&
      value !== "undefined" &&
      value.trim().length > 0
  );

const readRegistry = (myUserId: string): Record<string, string[]> => {
  if (typeof window === "undefined" || !isValidIdentifier(myUserId)) {
    return {};
  }

  try {
    const raw = window.localStorage.getItem(getStorageKey(myUserId));
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    const sanitized: Record<string, string[]> = {};
    for (const [peerId, ids] of Object.entries(parsed)) {
      if (!isValidIdentifier(peerId) || !Array.isArray(ids)) continue;
      const validIds = ids.filter((id): id is string => isValidIdentifier(id));
      if (validIds.length > 0) {
        sanitized[peerId] = validIds.slice(-MAX_THREADS_PER_PEER);
      }
    }
    return sanitized;
  } catch {
    return {};
  }
};

const writeRegistry = (
  myUserId: string,
  registry: Record<string, string[]>
): void => {
  if (typeof window === "undefined" || !isValidIdentifier(myUserId)) {
    return;
  }

  try {
    const entries = Object.entries(registry);
    const bounded =
      entries.length > MAX_PEERS
        ? Object.fromEntries(entries.slice(-MAX_PEERS))
        : registry;
    window.localStorage.setItem(getStorageKey(myUserId), JSON.stringify(bounded));
  } catch {
    // Ignore localStorage quota/security errors
  }
};

const isKnownGroupConversation = (conversationId: string): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(`is_group_${conversationId}`) === "true";
  } catch {
    return false;
  }
};

/**
 * Registers a 1:1 conversation ID under a given peerId for the current user.
 * Enforces per-peer and total-peer bounds, ignores group IDs, and dispatches
 * `SIBLING_THREADS_UPDATED_EVENT` only when a new conversation ID is added.
 */
export const registerPeerConversation = (
  myUserId: string,
  peerId: string,
  conversationId: string
): string[] => {
  if (
    typeof window === "undefined" ||
    !isValidIdentifier(myUserId) ||
    !isValidIdentifier(peerId) ||
    !isValidIdentifier(conversationId) ||
    peerId === myUserId
  ) {
    return [];
  }

  if (isKnownGroupConversation(conversationId)) {
    return getPeerConversations(myUserId, peerId);
  }

  const registry = readRegistry(myUserId);
  const existing = registry[peerId] ?? [];

  if (existing.includes(conversationId)) {
    return existing;
  }

  const nextIds = [...existing, conversationId].slice(-MAX_THREADS_PER_PEER);
  // Delete and re-insert so recently updated peers stay at the end (LRU-like cap)
  if (peerId in registry) {
    delete registry[peerId];
  }
  registry[peerId] = nextIds;

  writeRegistry(myUserId, registry);

  const detail: SiblingThreadsUpdatedDetail = {
    myUserId,
    peerId,
    conversationId,
    conversationIds: nextIds,
  };
  try {
    window.dispatchEvent(
      new CustomEvent<SiblingThreadsUpdatedDetail>(SIBLING_THREADS_UPDATED_EVENT, {
        detail,
      })
    );
  } catch {
    // Ignore event dispatch failures in restricted environments
  }

  return nextIds;
};

/**
 * Returns all registered 1:1 conversation IDs for a given peer.
 */
export const getPeerConversations = (
  myUserId: string,
  peerId: string
): string[] => {
  if (!isValidIdentifier(myUserId) || !isValidIdentifier(peerId)) {
    return [];
  }
  const registry = readRegistry(myUserId);
  return registry[peerId] ?? [];
};

/**
 * Returns registered 1:1 conversation IDs for a peer excluding the primary conversation ID.
 */
export const getSiblingConversationIds = (
  myUserId: string,
  peerId: string,
  primaryConversationId: string
): string[] => {
  if (
    !isValidIdentifier(myUserId) ||
    !isValidIdentifier(peerId) ||
    !isValidIdentifier(primaryConversationId)
  ) {
    return [];
  }
  return getPeerConversations(myUserId, peerId).filter(
    (id) => id !== primaryConversationId
  );
};

/**
 * Reverse lookup returning the peer user ID associated with a registered 1:1 conversation ID.
 */
export const getPeerIdForConversation = (
  myUserId: string,
  conversationId: string
): string | null => {
  if (!isValidIdentifier(myUserId) || !isValidIdentifier(conversationId)) {
    return null;
  }
  const registry = readRegistry(myUserId);
  for (const [peerId, ids] of Object.entries(registry)) {
    if (ids.includes(conversationId)) {
      return peerId;
    }
  }
  return null;
};

/**
 * Safely parses `callId` from a call-log message's JSON `mediaUrl`.
 * Returns `null` for non-call messages or malformed/non-JSON payloads.
 */
export const extractCallLogId = (msg: {
  mediaType?: string | null;
  mediaUrl?: string | null;
}): string | null => {
  if (msg.mediaType !== "call" || typeof msg.mediaUrl !== "string") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(msg.mediaUrl);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const callId = (parsed as { callId?: unknown }).callId;
      if (isValidIdentifier(typeof callId === "string" ? callId : null)) {
        return callId as string;
      }
    }
  } catch {
    return null;
  }
  return null;
};

const getMetadataRichness = (msg: RawMergeableMessage): number =>
  (Array.isArray(msg.receipts) ? msg.receipts.length : 0) +
  (Array.isArray(msg.reactions) ? msg.reactions.length : 0);

/**
 * Merges message batches across a primary thread and its sibling 1:1 threads.
 * - Deduplicates by `msg.id`, preferring the entry with richer receipts/reactions.
 * - Deduplicates cross-thread `mediaType === "call"` entries sharing the same `callId`.
 * - Sorts chronologically ascending with deterministic `id` tie-breaking.
 */
export const mergeAndDedupeRawMessages = <T extends RawMergeableMessage>(
  batches: T[][]
): T[] => {
  const byId = new Map<string, T>();
  const byCallId = new Map<string, T>();

  for (const batch of batches) {
    if (!Array.isArray(batch) || batch.length === 0) continue;

    for (const msg of batch) {
      if (!msg || !isValidIdentifier(msg.id)) continue;

      const existingById = byId.get(msg.id);
      if (existingById) {
        if (getMetadataRichness(msg) > getMetadataRichness(existingById)) {
          byId.set(msg.id, msg);
          const callId = extractCallLogId(msg);
          if (callId) {
            byCallId.set(callId, msg);
          }
        }
        continue;
      }

      const callId = extractCallLogId(msg);
      if (callId) {
        const existingCall = byCallId.get(callId);
        if (existingCall) {
          if (getMetadataRichness(msg) > getMetadataRichness(existingCall)) {
            byId.delete(existingCall.id);
            byId.set(msg.id, msg);
            byCallId.set(callId, msg);
          }
          continue;
        }
        byCallId.set(callId, msg);
        byId.set(msg.id, msg);
        continue;
      }

      byId.set(msg.id, msg);
    }
  }

  // Build final array strictly from the winning entries in `byId`
  const merged = Array.from(byId.values());

  merged.sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    const safeA = Number.isNaN(timeA) ? 0 : timeA;
    const safeB = Number.isNaN(timeB) ? 0 : timeB;
    if (safeA !== safeB) {
      return safeA - safeB;
    }
    return a.id.localeCompare(b.id);
  });

  return merged;
};
