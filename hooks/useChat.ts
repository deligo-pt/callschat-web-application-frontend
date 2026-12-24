import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useSocket } from "@/components/providers/SocketProvider";
import { useE2EE } from "@/context/E2EEContext";
import { chatService } from "@/services/chat.service";
import notificationService from "@/services/notification.service";
import {
  SIBLING_THREADS_UPDATED_EVENT,
  extractCallLogId,
  getSiblingConversationIds,
  mergeAndDedupeRawMessages,
  registerPeerConversation,
} from "@/utils/siblingConversations";
import {
  getUserPrivateKey,
  getUserPublicKey,
  migrateKeysFromLocalStorage,
  getPreKeyPrivate,
  getSignedPreKeyPrivate,
  storeDecryptedMessage,
  getDecryptedMessage,
  getUserPrivateKeyRing,
} from "@/utils/keyStore";
import {
  encryptMessage,
  decryptMessage,
  generateAndStoreKeyPair,
  performX3DHInitiator,
  performX3DHReceiver,
  encryptWithSessionKey,
  decryptWithSessionKey,
  bytesToBase64,
  base64ToBytes,
  encryptMultiDeviceMessage,
  decryptMultiDeviceMessage,
} from "@/utils/crypto";
import {
  encrypt1to1Message,
  decrypt1to1Message,
  hasActiveSignalSession,
  buildSessionFromBundle,
  getSignalProtocolStore,
  createSignalAddress,
  base64ToArrayBuffer,
} from "@/utils/signalCrypto";
import { compressImage } from "@/utils/image";
import { queueVaultSync } from "@/utils/vaultSync";
import { toast } from "sonner";
import { e2eeOutboxService, PendingOutboxMessage } from "@/services/e2eeOutbox.service";
import { useChatTyping } from "./chat/useChatTyping";
import { useChatPinned } from "./chat/useChatPinned";
import { useChatReactions } from "./chat/useChatReactions";
import { useChatMedia } from "./chat/useChatMedia";

export interface MessageReceipt {
  id: string;
  userId: string;
  deliveredAt: string | null;
  seenAt: string | null;
}

export interface MessageReactionItem {
  id: string;
  emoji: string;
  userId: string;
  createdAt?: string;
  user?: {
    profile?: {
      displayName?: string;
      avatarUrl?: string;
    };
  };
}

export interface QuotedMessage {
  id: string;
  senderId: string;
  senderName?: string;
  text: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  sender?: {
    id?: string;
    displayName?: string | null;
    username?: string | null;
    avatarUrl?: string | null;
    isVerified?: boolean;
    accountType?: string;
    profile?: {
      displayName?: string;
      avatarUrl?: string;
    };
  };
  text: string;
  createdAt: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document' | 'link' | string | null;
  isEdited?: boolean;
  isDeleted?: boolean;
  /** Per-message disappear timer in seconds, stamped at send time. */
  disappearAfterSeconds?: number | null;
  receipts?: MessageReceipt[];
  reactions?: MessageReactionItem[];
  replyToId?: string | null;
  replyTo?: QuotedMessage | null;
  isDecryptionPending?: boolean;
  rawCiphertext?: string | null;
  rawNonce?: string | null;
  rawMessageType?: number | null;
  rawEncryptedKeys?: any | null;
  recipientRegistrationId?: string | null;
  senderRegistrationId?: string | null;
  isSystem?: boolean;
  systemType?: string;
  isRetryExpired?: boolean;
  previewText?: string | null;
  status?: "SENDING" | "WAITING_FOR_PEER_KEY" | "SENT" | "DELIVERED" | "SEEN" | "FAILED" | string;
  uploadProgress?: number;
  uploadError?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
}

export interface PinnedMessage {
  messageId: string;
  pinnedAt: number;
  pinnedUntil: number | null;
  pinnerName: string;
  previewText?: string;
  previewMedia?: string;
  originalMessage?: ChatMessage;
}

const parseEditedText = (rawText: string) => {
  if (rawText && rawText.startsWith("__EDITED__:")) {
    return { text: rawText.substring("__EDITED__:".length), isEdited: true };
  }
  return { text: rawText, isEdited: false };
};

export const looksLikeCiphertext = (text: string | null | undefined): boolean => {
  if (!text || typeof text !== "string") return false;
  // A Base64 ciphertext is at least 40 characters of continuous Base64 without whitespace
  if (text.length >= 40 && !/\s/.test(text) && /^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return true;
  }
  return false;
};

export const isValidPlaintext = (text: string | null | undefined): boolean => {
  if (!text || typeof text !== "string") return false;
  if (text.includes("Waiting for this message")) return false;
  if (text.includes("Message sent before key update")) return false;
  if (text.includes("Message unavailable")) return false;
  if (text.includes("Decryption timed out")) return false;
  if (looksLikeCiphertext(text)) return false;
  return true;
};

const resolveQuotedMessage = async (
  replyToRaw: any,
  currentUid: string,
  privKey?: string | null,
  peerKeys?: string[],
  myPub?: string | null,
  isBiz: boolean = false,
  knownDecryptedMap?: Map<string, string>
): Promise<QuotedMessage | null> => {
  if (!replyToRaw || !replyToRaw.id) return null;
  const senderName =
    replyToRaw.senderId === currentUid || replyToRaw.senderName === "You"
      ? "You"
      : replyToRaw.sender?.profile?.displayName ||
        replyToRaw.sender?.profile?.username ||
        replyToRaw.senderName ||
        "Contact";

  if (replyToRaw.isDeleted) {
    return {
      id: replyToRaw.id,
      senderId: replyToRaw.senderId,
      senderName,
      text: "ðŸš« This message was deleted",
      mediaUrl: null,
      mediaType: null,
    };
  }

  let text = replyToRaw.text || "";

  // 1. Check known decrypted map first if available
  if (!text && knownDecryptedMap && knownDecryptedMap.has(replyToRaw.id)) {
    text = knownDecryptedMap.get(replyToRaw.id)!;
  }

  // 1b. Fast path: Check previewText (0ms instant recovery without crypto or network)
  let rawEncKeys = replyToRaw.encryptedKeys as any;
  if (typeof rawEncKeys === "string") {
    try { rawEncKeys = JSON.parse(rawEncKeys); } catch {}
  }
  const preview = replyToRaw.previewText || rawEncKeys?.previewText;
  if (!text && isValidPlaintext(preview)) {
    text = preview;
  }

  // 1c. Check durable IndexedDB plaintext cache
  if (!text && replyToRaw.id) {
    try {
      const cached = await getDecryptedMessage(currentUid, replyToRaw.id);
      if (cached && isValidPlaintext(cached)) {
        text = parseEditedText(cached).text;
      }
    } catch {}
  }

  // 2. Direct plaintext extraction if message is marked or formatted as plaintext
  const isPlaintext =
    rawEncKeys?.protocol === 'plaintext' ||
    replyToRaw.messageType === 0 ||
    (!replyToRaw.nonce && rawEncKeys?.protocol !== 'libsignal' && isValidPlaintext(replyToRaw.ciphertext));

  if (!text && replyToRaw.ciphertext && (isPlaintext || isBiz || !replyToRaw.nonce)) {
    text = parseEditedText(replyToRaw.ciphertext).text;
  }

  // 3. Libsignal decryption if message is an authentic Signal message (only for peer messages, skip self)
  const isSignalMsg =
    !isPlaintext &&
    !replyToRaw.nonce &&
    (
      rawEncKeys?.protocol === 'libsignal' ||
      replyToRaw.messageType === 3 ||
      (replyToRaw.messageType === 2 && Boolean(rawEncKeys?.recipientRegistrationId))
    );
  const isSelf = replyToRaw.senderId === currentUid;
  if (!text && replyToRaw.ciphertext && isSignalMsg && replyToRaw.senderId && !isSelf) {
    try {
      const dec = await decrypt1to1Message(
        currentUid,
        replyToRaw.senderId,
        replyToRaw.ciphertext,
        replyToRaw.messageType ?? 2,
        1
      );
      if (dec) text = parseEditedText(dec).text;
    } catch {}
  }

  // 4. If legacy E2EE ciphertext, decrypt with candidate keys
  if (!text && replyToRaw.ciphertext && replyToRaw.nonce && privKey) {
    let keysToTry = peerKeys && peerKeys.length > 0 ? [...peerKeys] : [];
    if (keysToTry.length === 0 && replyToRaw.senderId) {
      if (typeof window !== "undefined") {
        const cached = sessionStorage.getItem(`peer_key_${replyToRaw.senderId}`);
        if (cached) keysToTry.push(cached);
      }
    }
    for (const k of keysToTry) {
      try {
        const dec = await decryptMessage(replyToRaw.ciphertext, replyToRaw.nonce, k, privKey);
        text = parseEditedText(dec).text;
        break;
      } catch {}
    }
    if (!text && myPub) {
      try {
        const dec = await decryptMessage(replyToRaw.ciphertext, replyToRaw.nonce, myPub, privKey);
        text = parseEditedText(dec).text;
      } catch {}
    }
  }

  if (text && knownDecryptedMap && replyToRaw.id) {
    knownDecryptedMap.set(replyToRaw.id, text);
  }

  // 4. Media fallback text
  if (!text && replyToRaw.mediaType) {
    if (replyToRaw.mediaType === "image") text = "Photo";
    else if (replyToRaw.mediaType === "video") text = "Video";
    else if (replyToRaw.mediaType === "audio") text = "Voice message";
    else if (replyToRaw.mediaType === "document") text = "Document";
  }

  return {
    id: replyToRaw.id,
    senderId: replyToRaw.senderId,
    senderName,
    text,
    mediaUrl: replyToRaw.mediaUrl || null,
    mediaType: replyToRaw.mediaType || null,
  };
};

export const useChat = (conversationId: string, currentUserId: string, activePeerId: string, isBizChat: boolean = false) => {
  const { socket, isConnected } = useSocket();
  // E2EE readiness signal from E2EEProvider â€” true once initKeys() has fully completed.
  const { keysReady } = useE2EE();
  const [keysRestoredVersion, setKeysRestoredVersion] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(() => Boolean(conversationId));
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [siblingConvIds, setSiblingConvIds] = useState<string[]>([]);
  const siblingConvIdsKey = siblingConvIds.join(",");
  const allConvIds = useMemo(
    () => new Set([conversationId, ...siblingConvIds].filter(Boolean)),
    [conversationId, siblingConvIds]
  );
  const allConvIdsRef = useRef<Set<string>>(allConvIds);
  useEffect(() => {
    allConvIdsRef.current = allConvIds;
  }, [allConvIds]);
  const [recipientPublicKey, setRecipientPublicKey] = useState<string | null>(null);
  const [myPrivateKey, setMyPrivateKey] = useState<string | null>(null);
  const [myPublicKey, setMyPublicKey] = useState<string | null>(null);
  
  // Sub-hooks: typing indicators
  const { typingUsers, handleTyping } = useChatTyping({
    conversationId,
    currentUserId,
    socket,
    isConnected,
  });

  // Sub-hooks: encrypted media uploads
  const { isUploading, uploadMedia } = useChatMedia();

  // Sub-hooks: message reactions
  const { toggleReaction } = useChatReactions({
    conversationId,
    knownConversationIds: allConvIds,
    currentUserId,
    messages,
    setMessages,
    socket,
  });

  // Use refs so the receive handler always has the latest key values
  // without needing to re-register every time they change
  const myPrivateKeyRef = useRef<string | null>(null);
  const myPublicKeyRef = useRef<string | null>(null);
  const recipientPublicKeyRef = useRef<string | null>(null);
  const recipientRegistrationIdRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string>(currentUserId);
  const activePeerIdRef = useRef<string>(activePeerId);
  const isBizChatRef = useRef<boolean>(isBizChat);
  const pendingReceiptsRef = useRef<Map<string, MessageReceipt[]>>(new Map());

  // E2EE Resilient Retry Protocol State & Caches
  const messagesRef = useRef<ChatMessage[]>([]);
  const sentPlaintextCacheRef = useRef<Map<string, string>>(new Map());
  const recentSentPlaintextsRef = useRef<{ text: string; optimisticId?: string; nonce?: string | null; ciphertext?: string | null; timestamp: number }[]>([]);
  const pendingOptimisticByKeyRef = useRef<Map<string, string>>(new Map());
  const failedUploadFilesRef = useRef<
    Map<
      string,
      {
        file: File;
        text: string;
        replyTo: QuotedMessage | null;
        skipEncryption: boolean;
        currentUserId: string;
      }
    >
  >(new Map());
  const optimisticSeqRef = useRef<number>(0);
  const retryRequestedMessagesRef = useRef<Set<string>>(new Set());

  // Deterministic optimistic-to-server reconciliation (Exact nonce/ciphertext -> Text FIFO -> Sender FIFO).
  // Prevents LIFO collisions during rapid bursts and never hijacks optimistic rows with peer messages.
  const findMatchingOptimisticIndex = useCallback(
    (
      list: ChatMessage[],
      payload: { senderId?: string; sender?: { id?: string }; nonce?: string | null; ciphertext?: string | null },
      myUid: string,
      resolvedText?: string | null
    ): number => {
      const nonceKey = payload.nonce || null;
      const cipherKey = payload.ciphertext || null;
      const matchedOptId =
        (nonceKey ? pendingOptimisticByKeyRef.current.get(nonceKey) : undefined) ||
        (cipherKey ? pendingOptimisticByKeyRef.current.get(cipherKey) : undefined) ||
        null;

      const payloadSender = payload.senderId || payload.sender?.id || "";
      const isMine = Boolean(matchedOptId || (myUid && payloadSender === myUid));
      if (!isMine) return -1;

      if (matchedOptId) {
        const exactIdx = list.findIndex((m) => m.id === matchedOptId);
        if (exactIdx !== -1) {
          if (nonceKey) pendingOptimisticByKeyRef.current.delete(nonceKey);
          if (cipherKey) pendingOptimisticByKeyRef.current.delete(cipherKey);
          return exactIdx;
        }
      }

      if (resolvedText) {
        const textFifoIdx = list.findIndex(
          (m) =>
            m.id.startsWith("optimistic-") &&
            (!m.senderId || m.senderId === myUid) &&
            m.text === resolvedText
        );
        if (textFifoIdx !== -1) return textFifoIdx;
      }

      return list.findIndex(
        (m) => m.id.startsWith("optimistic-") && (!m.senderId || m.senderId === myUid)
      );
    },
    []
  );

  // Merge server receipts, optimistic receipts, and buffered early DELIVERED/SEEN receipts
  const mergeBufferedReceipts = useCallback(
    (
      messageId: string | undefined,
      base: MessageReceipt[] = [],
      opt?: MessageReceipt[]
    ): MessageReceipt[] => {
      const pendingForMsg = messageId ? pendingReceiptsRef.current.get(messageId) || [] : [];
      const res: MessageReceipt[] = [...base];
      const mergeList = (items?: MessageReceipt[]) => {
        if (!items) return;
        for (const r of items) {
          const idx = res.findIndex((x) => x.userId === r.userId);
          if (idx !== -1) {
            res[idx] = {
              ...res[idx],
              deliveredAt: r.deliveredAt ?? res[idx].deliveredAt,
              seenAt: r.seenAt ?? res[idx].seenAt,
            };
          } else {
            res.push(r);
          }
        }
      };
      mergeList(opt);
      mergeList(pendingForMsg);
      return res;
    },
    []
  );
  const executeEncryptAndSendRef = useRef<((optimisticId: string, text: string, mediaUrl?: string, mediaType?: string | null, replyToId?: string | null, customPeerId?: string) => Promise<void>) | null>(null);

  // â”€â”€ Pending Decrypt Queue â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // Messages that arrived via socket BEFORE the private key was ready are held
  // here and replayed automatically once myPrivateKey / keysReady is set.
  // Max size guard prevents unbounded growth if key never loads.
  const pendingDecryptQueueRef = useRef<any[]>([]);
  const MAX_PENDING_QUEUE_SIZE = 50;

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    isBizChatRef.current = isBizChat;
  }, [isBizChat]);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    if (activePeerId && activePeerId !== "null" && activePeerId !== "undefined") {
      activePeerIdRef.current = activePeerId;
      if (typeof window !== "undefined" && conversationId) {
        sessionStorage.setItem(`active_peer_${conversationId}`, activePeerId);
      }
    }
  }, [activePeerId, conversationId]);

  useEffect(() => {
    myPrivateKeyRef.current = myPrivateKey;
  }, [myPrivateKey]);

  useEffect(() => {
    myPublicKeyRef.current = myPublicKey;
  }, [myPublicKey]);

  useEffect(() => {
    recipientPublicKeyRef.current = recipientPublicKey;
  }, [recipientPublicKey]);

  // â”€â”€ Drain Pending Decrypt Queue â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // When myPrivateKey becomes available (E2EEProvider finished initKeys),
  // replay every socket message that arrived while the key was absent.
  // This eliminates the "â³ Waiting for this message" flash caused by the
  // session-clear / fresh-login timing race.
  useEffect(() => {
    if (!myPrivateKey || pendingDecryptQueueRef.current.length === 0) return;
    const queue = [...pendingDecryptQueueRef.current];
    pendingDecryptQueueRef.current = [];
    console.log(`[E2EE] Key ready â€” draining ${queue.length} queued message(s)`);
    // handleReceiveMessage is registered on the socket inside the socket useEffect.
    // We dispatch a synthetic socket event so the existing handler picks it up,
    // OR we call it directly since it closes over refs. We trigger re-delivery
    // by emitting the payloads through the socket's own listener map via a small
    // trick: push them back through the socket event system next tick so refs
    // are already updated.
    queue.forEach((payload) => {
      // Re-emit to the active socket so handleReceiveMessage processes them with
      // the now-available private key. setTimeout(0) ensures ref updates above
      // have propagated before handling.
      setTimeout(() => {
        if (socket) {
          socket.emit("__e2ee_internal_replay__", payload);
        }
      }, 0);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myPrivateKey]);

  // â”€â”€ Re-Decrypt Pending Messages â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // If any message already in state is marked isDecryptionPending (e.g. it
  // arrived before the queue mechanism was in place, or via the retry path),
  // attempt decryption now that we have the key.
  useEffect(() => {
    if (!myPrivateKey) return;
    const privKey = myPrivateKeyRef.current;
    if (!privKey) return;

    const pendingMsgs = messagesRef.current.filter(
      (m) => m.isDecryptionPending && m.rawCiphertext
    );
    if (pendingMsgs.length === 0) return;

    void (async () => {
      const decryptedMap = new Map<string, string>();
      for (const m of pendingMsgs) {
        // 1. Check persistent IndexedDB cache first (e.g. restored from vault by ID, nonce, or ciphertext)
        let locallyStored = await getDecryptedMessage(currentUserIdRef.current, m.id);
        if (!locallyStored && m.rawNonce) {
          locallyStored = await getDecryptedMessage(currentUserIdRef.current, `nonce_${m.rawNonce}`);
        }
        if (!locallyStored && m.rawCiphertext) {
          locallyStored =
            (await getDecryptedMessage(currentUserIdRef.current, m.rawCiphertext)) ||
            (await getDecryptedMessage(currentUserIdRef.current, `cipher_${m.rawCiphertext}`));
        }
        if (locallyStored && isValidPlaintext(locallyStored)) {
          decryptedMap.set(m.id, locallyStored);
          continue;
        } else {
          locallyStored = null;
        }

        // 1b. Fast-path: direct plaintext if marked or unencrypted
        const isPlaintext =
          m.rawEncryptedKeys?.protocol === 'plaintext' ||
          m.rawMessageType === 0 ||
          (!m.rawNonce && m.rawEncryptedKeys?.protocol !== 'libsignal' && isValidPlaintext(m.rawCiphertext));

        if (isPlaintext && m.rawCiphertext) {
          const t = parseEditedText(m.rawCiphertext).text;
          decryptedMap.set(m.id, t);
          void storeDecryptedMessage(currentUserIdRef.current, m.id, t);
          continue;
        }

        const isSignal =
          !isPlaintext &&
          !m.rawNonce &&
          (
            m.rawEncryptedKeys?.protocol === 'libsignal' ||
            m.rawMessageType === 3 ||
            m.rawMessageType === 2 ||
            looksLikeCiphertext(m.rawCiphertext)
          );

        // 2. If self-sent message with selfEncryptedSessionKey
        if (m.senderId === currentUserIdRef.current && m.rawEncryptedKeys?.selfEncryptedSessionKey) {
          try {
            const selfEnc = m.rawEncryptedKeys.selfEncryptedSessionKey;
            const myPub = myPublicKeyRef.current || myPublicKey;
            if (myPub && privKey) {
              const decSelf = await decryptMessage(selfEnc.ciphertext, selfEnc.nonce, myPub, privKey);
              if (decSelf) {
                const t = parseEditedText(decSelf).text;
                if (isValidPlaintext(t)) {
                  decryptedMap.set(m.id, t);
                  void storeDecryptedMessage(currentUserIdRef.current, m.id, t);
                  if (m.rawNonce) void storeDecryptedMessage(currentUserIdRef.current, `nonce_${m.rawNonce}`, t);
                  if (m.rawCiphertext) {
                    void storeDecryptedMessage(currentUserIdRef.current, m.rawCiphertext, t);
                    void storeDecryptedMessage(currentUserIdRef.current, `cipher_${m.rawCiphertext}`, t);
                  }
                  continue;
                }
              }
            }
          } catch {}
        }

        // 2b. Display-only previewText fallback for self-sent messages (never persist truncated 100-char preview)
        if (m.senderId === currentUserIdRef.current) {
          const preview = (m as any).previewText || m.rawEncryptedKeys?.previewText;
          if (preview && isValidPlaintext(preview)) {
            decryptedMap.set(m.id, preview);
            continue;
          }
        }

        // 3. Libsignal decryption if peer message
        if (isSignal && m.senderId && m.senderId !== currentUserIdRef.current) {
          try {
            const dec = await decrypt1to1Message(
              currentUserIdRef.current,
              m.senderId,
              m.rawCiphertext!,
              m.rawMessageType ?? 2,
              1
            );
            if (dec) {
              const t = parseEditedText(dec).text;
              decryptedMap.set(m.id, t);
              void storeDecryptedMessage(currentUserIdRef.current, m.id, t);
              if (m.rawNonce) void storeDecryptedMessage(currentUserIdRef.current, `nonce_${m.rawNonce}`, t);
              if (m.rawCiphertext) {
                void storeDecryptedMessage(currentUserIdRef.current, m.rawCiphertext, t);
                void storeDecryptedMessage(currentUserIdRef.current, `cipher_${m.rawCiphertext}`, t);
              }
              continue;
            }
          } catch { /* try next key candidate */ }
        }
      }

      if (decryptedMap.size > 0) {
        setMessages((prev) =>
          prev.map((m) => {
            const t = decryptedMap.get(m.id);
            return t ? { ...m, text: t, isDecryptionPending: false } : m;
          })
        );
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myPrivateKey]);

  // —— Auto-Retry Dispatcher (Receiver-Side) —————————————————————————————
  const requestRetryForMessage = useCallback(
    (messageId: string, convId: string) => {
      if (!socket || !isConnected) return;
      if (retryRequestedMessagesRef.current.has(messageId)) return;
      retryRequestedMessagesRef.current.add(messageId);

      const effectiveUid = currentUserId || currentUserIdRef.current;
      const myRegId =
        localStorage.getItem("registrationId") ||
        (effectiveUid ? localStorage.getItem(`calls_registration_id_${effectiveUid}`) : null) ||
        null;

      socket.emit("e2ee:retry_request", {
        conversationId: convId,
        messageId,
        recipientRegistrationId: myRegId,
      });
      console.log("[E2EE] Dispatched silent retry request for message:", messageId);
    },
    [socket, isConnected, currentUserId]
  );

  // —— Key Setup ——————————————————————————————————————————————————————————
  const loadKeys = useCallback(async () => {
    if (typeof window === "undefined" || !currentUserId) return;
    await migrateKeysFromLocalStorage(currentUserId);
    const privKey = await getUserPrivateKey(currentUserId);
    const pubKey = await getUserPublicKey(currentUserId);
    setMyPrivateKey(privKey);
    setMyPublicKey(pubKey);
    myPrivateKeyRef.current = privKey;
    myPublicKeyRef.current = pubKey;
  }, [currentUserId]);

  useEffect(() => {
    loadKeys();
  }, [loadKeys, keysReady, keysRestoredVersion]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleKeysRestored = () => {
      console.log("[useChat] Detected e2ee:keys_restored event, re-loading keys and triggering re-decryption...");
      loadKeys();
      setKeysRestoredVersion((v) => v + 1);
    };
    window.addEventListener("e2ee:keys_restored", handleKeysRestored);
    return () => window.removeEventListener("e2ee:keys_restored", handleKeysRestored);
  }, [loadKeys]);

  // —— Fetch Recipient Public Key —————————————————————————————————————————
  useEffect(() => {
    // If there is no peer (B2C thread or unresolved state) do NOT fetch a key.
    // Fetching with an empty string returns a dummy key which causes "incorrect
    // key pair" errors when the server echoes back the message.
    if (!activePeerId || isBizChat) return;

    const fetchRecipientKey = async () => {
      try {
        const res = await chatService.fetchRecipientKey(activePeerId);
        // Guard: if backend returns empty array (no key registered), do not set any key.
        // Keys are ordered descending by updatedAt — the FIRST entry (index 0) is the newest/active key.
        let latestPubKey: string | null = null;
        if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
          latestPubKey = res.data[0].publicKey;
        } else if (res?.success && res?.data?.publicKey) {
          latestPubKey = res.data.publicKey;
        }

        if (latestPubKey) {
          const previousKey = recipientPublicKeyRef.current;
          setRecipientPublicKey(latestPubKey);
          recipientPublicKeyRef.current = latestPubKey;
          if (typeof window !== "undefined" && activePeerId) {
            sessionStorage.setItem(`peer_key_${activePeerId}`, latestPubKey);
          }

          // Offline sync / Stale session check:
          // Check if Signal store's trusted identity matches the latest public key from server
          if (currentUserId) {
            try {
              const store = getSignalProtocolStore(currentUserId);
              const remoteAddress = createSignalAddress(activePeerId, 1);
              const latestKeyBuf = base64ToArrayBuffer(latestPubKey);
              const isTrusted = await store.isTrustedIdentity(
                remoteAddress.toString(),
                latestKeyBuf,
                1 // Direction.SENDING
              );

              if (!isTrusted) {
                console.log(`[useChat] Peer ${activePeerId} key rotated while offline. Re-establishing Signal session...`);
                await store.removeSession(remoteAddress.toString());
                await store.saveIdentity(remoteAddress.toString(), latestKeyBuf);

                try {
                  const bundleRes = await chatService.fetchPreKeyBundle(activePeerId);
                  if (bundleRes?.data?.identityKey && bundleRes?.data?.signedPreKey?.publicKey) {
                    await buildSessionFromBundle(currentUserId, activePeerId, bundleRes.data, 1);
                  }
                } catch (bundleErr) {
                  console.warn("[useChat] Could not pre-build session after offline key rotation:", bundleErr);
                }

                if (previousKey && previousKey !== latestPubKey) {
                  setMessages((prev) => {
                    const alreadyHasNotice = prev.some(
                      (m) => m.isSystem && m.systemType === "SAFETY_NUMBER_CHANGED"
                    );
                    if (alreadyHasNotice) return prev;
                    return [
                      ...prev,
                      {
                        id: `sec-notice-${Date.now()}`,
                        text: "Your safety number with this contact has changed. This could mean they reinstalled the app or changed devices. Tap to verify.",
                        senderId: "system",
                        recipientId: currentUserId,
                        conversationId,
                        createdAt: new Date().toISOString(),
                        isSystem: true,
                        systemType: "SAFETY_NUMBER_CHANGED",
                      },
                    ];
                  });
                }
              }
            } catch (err) {
              console.warn("[useChat] Offline session sync check failed:", err);
            }
          }
        }
        // Do NOT set a dummy fallback key — absence of key = cannot encrypt = safe
      } catch (err) {
        console.error("Failed to fetch recipient public key", err);
      }
    };

    fetchRecipientKey();
  }, [activePeerId, isBizChat, currentUserId, conversationId]);

  // ── Decrypt Message Batch (Reusable for History & Infinite Pagination) ───────
  const decryptMessagesBatch = useCallback(
    async (rawMessages: any[]): Promise<ChatMessage[]> => {
      if (!Array.isArray(rawMessages) || rawMessages.length === 0) return [];

      // Resolve ALL public keys for this peer
      const resolvePeerKeys = async (uid: string): Promise<string[]> => {
        try {
          const res = await chatService.fetchRecipientKey(uid);
          if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
            return res.data.map((d: { publicKey: string }) => d.publicKey);
          } else if (res?.success && res?.data?.publicKey) {
            return [res.data.publicKey];
          }
        } catch { /* ignore */ }
        return [];
      };

      const peerKeys = activePeerIdRef.current ? await resolvePeerKeys(activePeerIdRef.current) : [];
      const myPrivateKeyRing = await getUserPrivateKeyRing(currentUserIdRef.current);

      // Sort rawMessages chronologically (oldest first) BEFORE ANY DECRYPTION
      // Signal Protocol's Double Ratchet requires messages to be processed in strict chronological order.
      const sortedMessages = [...rawMessages].sort(
        (a: any, b: any) =>
          new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
      );

      // Step 1: Pre-decrypt messages.
      // Pass 1: Fast cache, IndexedDB, plaintext, and self preview lookup
      const decryptedTextsMap = new Map<string, string>();
      await Promise.all(
        sortedMessages.map(async (msg: any) => {
          const isTicketMessage = !!msg.ticketId;
          let rawEncKeys = msg.encryptedKeys as any;
          if (typeof rawEncKeys === "string") {
            try { rawEncKeys = JSON.parse(rawEncKeys); } catch {}
          }
          const isLibsignal =
            !msg.nonce &&
            (
              msg.messageType === 3 ||
              msg.messageType === 2 ||
              rawEncKeys?.protocol === 'libsignal' ||
              looksLikeCiphertext(msg.ciphertext)
            ) &&
            rawEncKeys?.protocol !== 'pairwise' &&
            rawEncKeys?.protocol !== 'x3dh' &&
            rawEncKeys?.protocol !== 'multi-device';

          const isPlaintext =
            !looksLikeCiphertext(msg.ciphertext) &&
            (
              rawEncKeys?.protocol === 'plaintext' ||
              msg.messageType === 0 ||
              (!msg.nonce && !isLibsignal && isValidPlaintext(msg.ciphertext))
            );

          if (!msg.ciphertext || isPlaintext || isBizChatRef.current || isTicketMessage) {
            if (msg.ciphertext && !looksLikeCiphertext(msg.ciphertext)) {
              decryptedTextsMap.set(msg.id, parseEditedText(msg.ciphertext).text);
            }
            return;
          }

          // For edited messages with a new nonce, NEVER trust stale byId cache alone —
          // require a match on the updated nonce or ciphertext so edits never revert on reload.
          const isEditedWithNewCipher = Boolean(msg.isEdited && msg.nonce);

          // Check persistent cache first (by nonce/ciphertext, or message ID if unedited)
          let locallyStored =
            (msg.nonce ? sentPlaintextCacheRef.current.get(msg.nonce) : null) ||
            (msg.ciphertext ? sentPlaintextCacheRef.current.get(msg.ciphertext) : null) ||
            (!isEditedWithNewCipher && msg.id ? sentPlaintextCacheRef.current.get(msg.id) : null);

          if (locallyStored && !isValidPlaintext(locallyStored)) {
            locallyStored = null;
          }

          // Check messagesRef.current
          if (!locallyStored) {
            const existingInMemory = messagesRef.current.find(
              (m) =>
                (m.rawNonce && msg.nonce && m.rawNonce === msg.nonce) ||
                (m.rawCiphertext && msg.ciphertext && m.rawCiphertext === msg.ciphertext) ||
                (!isEditedWithNewCipher && m.id === msg.id)
            );
            if (existingInMemory?.text && isValidPlaintext(existingInMemory.text)) {
              locallyStored = existingInMemory.text;
            }
          }

          // Check IndexedDB
          if (!locallyStored) {
            const [byNonce, byId] = await Promise.all([
              msg.nonce ? getDecryptedMessage(currentUserIdRef.current, `nonce_${msg.nonce}`) : Promise.resolve(null),
              !isEditedWithNewCipher && msg.id ? getDecryptedMessage(currentUserIdRef.current, msg.id) : Promise.resolve(null),
            ]);
            locallyStored = byNonce || byId;
            if (!locallyStored && msg.ciphertext) {
              locallyStored =
                (await getDecryptedMessage(currentUserIdRef.current, msg.ciphertext)) ||
                (await getDecryptedMessage(currentUserIdRef.current, `cipher_${msg.ciphertext}`));
            }
          }

          if (locallyStored && isValidPlaintext(locallyStored)) {
            decryptedTextsMap.set(msg.id, locallyStored);
            sentPlaintextCacheRef.current.set(msg.id, locallyStored);
            if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, locallyStored);
            if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, locallyStored);
            return;
          }
          // Note: Do NOT short-circuit to truncated 100-char previewText here;
          // let Pass 2 decrypt the full ciphertext first, falling back to previewText only if decryption fails.
        })
      );

      // Pass 2: Decrypt remaining messages in chronological sequence
      for (const msg of sortedMessages) {
        if (decryptedTextsMap.has(msg.id)) continue;
        if (!myPrivateKeyRef.current) break;
        if (!msg.ciphertext || !msg.ciphertext.trim()) continue;

        let encKeys = msg.encryptedKeys as any;
        if (typeof encKeys === "string") {
          try { encKeys = JSON.parse(encKeys); } catch {}
        }

        let effectivePeerKeys = peerKeys;
        if (encKeys?.senderPublicKey && typeof encKeys.senderPublicKey === 'string') {
          effectivePeerKeys = [
            encKeys.senderPublicKey,
            ...peerKeys.filter(k => k !== encKeys.senderPublicKey),
          ];
        }

        const activeMyPubKey = myPublicKeyRef.current;
        const activeMyPrivKey = myPrivateKeyRef.current;

        if (msg.senderId === currentUserIdRef.current) {
          // Sender own message recovery
          let resolvedText: string | null = null;
          const isEditedWithNewCipher = Boolean(msg.isEdited && msg.nonce);

          // 1. Try decrypting selfEncryptedSessionKey (skip when edited with new nonce,
          //    because backend editMessage updates ciphertext+nonce without rewriting encryptedKeys)
          if (!resolvedText && !isEditedWithNewCipher && encKeys?.selfEncryptedSessionKey) {
            const pubCandidates = [
              encKeys.senderPublicKey,
              activeMyPubKey,
              myPublicKeyRef.current,
            ].filter(Boolean) as string[];

            const privCandidates = Array.from(new Set([
              activeMyPrivKey,
              myPrivateKeyRef.current,
              ...myPrivateKeyRing,
            ])).filter(Boolean) as string[];

            for (const privCandidate of privCandidates) {
              for (const pubCandidate of pubCandidates) {
                try {
                  const decRaw = await decryptMessage(
                    encKeys.selfEncryptedSessionKey.ciphertext,
                    encKeys.selfEncryptedSessionKey.nonce,
                    pubCandidate,
                    privCandidate
                  );
                  if (decRaw) {
                    if (encKeys.selfEncryptedSessionKey.type === 'plaintext') {
                      resolvedText = parseEditedText(decRaw).text;
                    } else {
                      const sessionKey = base64ToBytes(decRaw);
                      const dec = await decryptWithSessionKey(msg.ciphertext, msg.nonce, sessionKey);
                      resolvedText = parseEditedText(dec).text;
                    }
                    break;
                  }
                } catch {}
              }
              if (resolvedText) break;
            }
          }

          // 2. Try Multi-Device envelope
          if (!resolvedText && encKeys?.devices && myPrivateKeyRef.current) {
            const myDeviceId = localStorage.getItem("deviceId");
            const keysToTry = activeMyPubKey ? [activeMyPubKey, ...effectivePeerKeys] : effectivePeerKeys;
            for (const candidateKey of keysToTry) {
              try {
                const dec = await decryptMultiDeviceMessage(
                  msg.ciphertext,
                  msg.nonce,
                  encKeys.devices,
                  candidateKey,
                  myPrivateKeyRef.current,
                  myDeviceId
                );
                if (dec) {
                  resolvedText = parseEditedText(dec).text;
                  break;
                }
              } catch {}
            }
          }

          // 3. Try legacy pairwise fallback
          if (!resolvedText && effectivePeerKeys.length > 0 && myPrivateKeyRef.current) {
            for (const candidateKey of effectivePeerKeys) {
              try {
                const dec = await decryptMessage(msg.ciphertext, msg.nonce, candidateKey, myPrivateKeyRef.current);
                resolvedText = parseEditedText(dec).text;
                break;
              } catch {}
            }
          }

          // 4. Sender previewText fallback (display-only; never persist truncated 100-char preview to IndexedDB)
          let usedSenderPreviewFallback = false;
          if (!resolvedText && (msg.previewText || encKeys?.previewText)) {
            resolvedText = msg.previewText || encKeys.previewText;
            usedSenderPreviewFallback = true;
          }

          if (!resolvedText) {
            resolvedText = "🔒 Message sent before key update";
          }

          if (resolvedText) {
            decryptedTextsMap.set(msg.id, resolvedText);
            if (isValidPlaintext(resolvedText) && !usedSenderPreviewFallback) {
              sentPlaintextCacheRef.current.set(msg.id, resolvedText);
              if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, resolvedText);
              if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, resolvedText);
              void storeDecryptedMessage(currentUserIdRef.current, msg.id, resolvedText);
            }
          }
        } else {
          // Peer message recovery
          // 0. Direct plaintext fast-path if marked or unencrypted
          const isPlaintext =
            !looksLikeCiphertext(msg.ciphertext) &&
            (
              encKeys?.protocol === 'plaintext' ||
              msg.messageType === 0 ||
              (!msg.nonce && encKeys?.protocol !== 'libsignal' && isValidPlaintext(msg.ciphertext))
            );

          if (isPlaintext && msg.ciphertext) {
            const t = parseEditedText(msg.ciphertext).text;
            decryptedTextsMap.set(msg.id, t);
            sentPlaintextCacheRef.current.set(msg.id, t);
            void storeDecryptedMessage(currentUserIdRef.current, msg.id, t);
            continue;
          }

          // 1. Multi-Device envelope
          if (encKeys?.devices && myPrivateKeyRef.current && effectivePeerKeys.length > 0) {
            const myDeviceId = localStorage.getItem("deviceId");
            for (const senderKey of effectivePeerKeys) {
              try {
                const dec = await decryptMultiDeviceMessage(
                  msg.ciphertext,
                  msg.nonce,
                  encKeys.devices,
                  senderKey,
                  myPrivateKeyRef.current,
                  myDeviceId
                );
                if (dec) {
                  const t = parseEditedText(dec).text;
                  decryptedTextsMap.set(msg.id, t);
                  sentPlaintextCacheRef.current.set(msg.id, t);
                  void storeDecryptedMessage(currentUserIdRef.current, msg.id, t);
                  break;
                }
              } catch {}
            }
          }

          const isSignal =
            !isPlaintext &&
            !msg.nonce &&
            (
              encKeys?.protocol === 'libsignal' ||
              msg.messageType === 3 ||
              msg.messageType === 2 ||
              looksLikeCiphertext(msg.ciphertext)
            );

          // 2. Libsignal history decryption (Double Ratchet SessionCipher) in strict chronological sequence
          if (!decryptedTextsMap.has(msg.id) && isSignal && msg.senderId) {
            try {
              const dec = await decrypt1to1Message(
                currentUserIdRef.current,
                msg.senderId,
                msg.ciphertext,
                msg.messageType ?? (msg.ciphertext.startsWith('Myi') ? 3 : 2),
                1
              );
              if (dec) {
                const t = parseEditedText(dec).text;
                decryptedTextsMap.set(msg.id, t);
                sentPlaintextCacheRef.current.set(msg.id, t);
                void storeDecryptedMessage(currentUserIdRef.current, msg.id, t);
              }
            } catch (signalErr) {
              console.debug("[E2EE] Sequential Libsignal decryption failed for message:", msg.id, signalErr);
            }
          }

          // 3. X3DH Receiver fallback
          if (!decryptedTextsMap.has(msg.id) && encKeys?.ephemeralPublicKey && myPrivateKeyRef.current) {
            try {
              const spkPriv = await getSignedPreKeyPrivate(currentUserIdRef.current, encKeys.signedPreKeyId || 1);
              const opkPriv = encKeys.oneTimePreKeyId
                ? await getPreKeyPrivate(currentUserIdRef.current, encKeys.oneTimePreKeyId)
                : null;
              if (spkPriv) {
                for (const senderKey of effectivePeerKeys) {
                  try {
                    const sessionKey = await performX3DHReceiver(
                      myPrivateKeyRef.current,
                      spkPriv,
                      opkPriv,
                      senderKey,
                      encKeys.ephemeralPublicKey
                    );
                    const dec = await decryptWithSessionKey(msg.ciphertext, msg.nonce, sessionKey);
                    const t = parseEditedText(dec).text;
                    decryptedTextsMap.set(msg.id, t);
                    sentPlaintextCacheRef.current.set(msg.id, t);
                    void storeDecryptedMessage(currentUserIdRef.current, msg.id, t);
                    break;
                  } catch {}
                }
              }
            } catch {}
          }

          // 4. Pairwise Diffie-Hellman fallback
          if (!decryptedTextsMap.has(msg.id) && effectivePeerKeys.length > 0 && myPrivateKeyRef.current) {
            for (const candidateKey of effectivePeerKeys) {
              try {
                const dec = await decryptMessage(msg.ciphertext, msg.nonce, candidateKey, myPrivateKeyRef.current);
                const t = parseEditedText(dec).text;
                decryptedTextsMap.set(msg.id, t);
                sentPlaintextCacheRef.current.set(msg.id, t);
                void storeDecryptedMessage(currentUserIdRef.current, msg.id, t);
                break;
              } catch {}
            }
          }

          // 5. Peer preview fallback if available (display-only; never persist truncated 100-char preview to IndexedDB)
          if (!decryptedTextsMap.has(msg.id)) {
            const peerPreview = msg.previewText || encKeys?.previewText;
            if (peerPreview && isValidPlaintext(peerPreview)) {
              decryptedTextsMap.set(msg.id, peerPreview);
            }
          }
        }
      }

      // Step 2: Build final decrypted messages with fully resolved quoted replies
      const decryptedResult: ChatMessage[] = await Promise.all(
        sortedMessages.map(async (msg: any) => {
          const isTicketMessage = !!msg.ticketId;
          const replyTo = await resolveQuotedMessage(
            msg.replyTo,
            currentUserIdRef.current,
            myPrivateKeyRef.current,
            peerKeys,
            myPublicKeyRef.current,
            isBizChatRef.current || isTicketMessage,
            decryptedTextsMap
          );

          let msgEncKeys = msg.encryptedKeys as any;
          if (typeof msgEncKeys === "string") {
            try { msgEncKeys = JSON.parse(msgEncKeys); } catch {}
          }
          const isSignalMsg =
            msg.messageType === 2 ||
            msg.messageType === 3 ||
            msgEncKeys?.protocol === 'libsignal' ||
            looksLikeCiphertext(msg.ciphertext);

          const isMyMsg = msg.senderId === currentUserIdRef.current;
          const mappedText = decryptedTextsMap.get(msg.id);
          const hasValidMapped = isValidPlaintext(mappedText);
          const previewFallback =
            msg.previewText ||
            (msgEncKeys && typeof msgEncKeys === 'object' && msgEncKeys.previewText
              ? msgEncKeys.previewText
              : null);
          const hasValidPreview = previewFallback && isValidPlaintext(previewFallback);

          const hasCiphertext = Boolean(msg.ciphertext && msg.ciphertext.trim());
          const isEmptyUnavailable =
            !msg.isDeleted && !msg.mediaUrl && !hasCiphertext && !hasValidMapped && !hasValidPreview;

          const isPlaintext =
            hasCiphertext &&
            !looksLikeCiphertext(msg.ciphertext) &&
            (isBizChatRef.current || isTicketMessage || (!msg.nonce && !isSignalMsg));

          const isPendingDecryption =
            !isMyMsg &&
            !hasValidMapped &&
            !hasValidPreview &&
            hasCiphertext &&
            !isPlaintext;

          const text =
            (hasValidMapped ? mappedText : null) ??
            (hasValidPreview ? previewFallback : null) ??
            (hasCiphertext
              ? isPlaintext
                ? parseEditedText(msg.ciphertext!).text
                : isMyMsg
                  ? "🔒 Message sent before key update"
                  : "⏳ Waiting for this message. This may take a while."
              : isEmptyUnavailable
                ? "🔒 Message unavailable (empty payload)"
                : "");

          return {
            id: msg.id,
            conversationId: msg.conversationId,
            senderId: msg.senderId,
            sender: msg.sender
              ? {
                  id: msg.sender.id,
                  displayName: msg.sender.displayName ?? null,
                  username: msg.sender.username ?? null,
                  avatarUrl: msg.sender.avatarUrl ?? null,
                  isVerified: Boolean(msg.sender.isVerified),
                  accountType: msg.sender.accountType,
                  profile: msg.sender.profile ?? {
                    displayName: msg.sender.displayName ?? undefined,
                    avatarUrl: msg.sender.avatarUrl ?? undefined,
                  },
                }
              : undefined,
            text: text,
            isEdited: msg.isEdited ?? false,
            createdAt: msg.createdAt,
            mediaUrl: msg.mediaUrl,
            mediaType: msg.mediaType,
            isDeleted: msg.isDeleted,
            disappearAfterSeconds: msg.disappearAfterSeconds ?? null,
            replyToId: msg.replyToId ?? null,
            replyTo,
            receipts: msg.receipts || [],
            reactions: msg.reactions || [],
            isDecryptionPending: isPendingDecryption,
            rawCiphertext: msg.ciphertext,
            rawNonce: msg.nonce,
            rawMessageType: (msg.messageType as number | null) ?? null,
            rawEncryptedKeys: (msg.encryptedKeys as any) ?? null,
            recipientRegistrationId: (msg.encryptedKeys as any)?.recipientRegistrationId ?? null,
            senderRegistrationId: (msg.encryptedKeys as any)?.senderRegistrationId ?? null,
            previewText: previewFallback,
            isRetryExpired: false,
          };
        })
      );

      // Populate sent plaintext cache and dispatch silent retries for genuinely pending items
      decryptedResult.forEach((m) => {
        if (m.senderId === currentUserIdRef.current && m.text && !m.isDecryptionPending && isValidPlaintext(m.text)) {
          sentPlaintextCacheRef.current.set(m.id, m.text);
        }
        if (m.senderId !== currentUserIdRef.current && m.isDecryptionPending && !m.isRetryExpired) {
          const ageMs = Date.now() - new Date(m.createdAt).getTime();
          // Avoid spamming retries on every reload for ancient messages (> 24 hours) to preserve retry budget
          if (ageMs < 24 * 60 * 60 * 1000) {
            requestRetryForMessage(m.id, m.conversationId);
          }
        }
      });

      return decryptedResult;
    },
    [requestRetryForMessage]
  );

  // Reset history loading state when switching conversations
  useEffect(() => {
    setIsLoadingHistory(Boolean(conversationId));
    setHistoryError(null);
  }, [conversationId]);

  // ── Sibling 1:1 Conversation Discovery (Personal <-> Business Bridge) ─────
  useEffect(() => {
    if (!conversationId || !currentUserId || !activePeerId || isBizChat) {
      setSiblingConvIds((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    let cancelled = false;

    const syncFromRegistry = () => {
      const next = getSiblingConversationIds(currentUserId, activePeerId, conversationId);
      setSiblingConvIds((prev) => {
        if (prev.length === next.length && prev.every((id, idx) => id === next[idx])) {
          return prev;
        }
        return next;
      });
    };

    registerPeerConversation(currentUserId, activePeerId, conversationId);
    syncFromRegistry();

    const handleRegistryUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent<{
        myUserId?: string;
        peerId?: string;
      }>).detail;
      if (detail?.myUserId === currentUserId && detail?.peerId === activePeerId) {
        syncFromRegistry();
      }
    };
    window.addEventListener(SIBLING_THREADS_UPDATED_EVENT, handleRegistryUpdated);

    notificationService
      .getNotifications(1, 50, "all")
      .then((res) => {
        if (cancelled || !res?.data?.notifications) return;
        let discovered = false;
        for (const n of res.data.notifications) {
          const issuerId = n.issuerId || n.issuer?.id;
          if (
            n.type === "MESSAGE" &&
            n.routeId &&
            n.routeId !== conversationId &&
            issuerId === activePeerId
          ) {
            registerPeerConversation(currentUserId, activePeerId, n.routeId);
            discovered = true;
          }
        }
        if (discovered && !cancelled) {
          syncFromRegistry();
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      window.removeEventListener(SIBLING_THREADS_UPDATED_EVENT, handleRegistryUpdated);
    };
  }, [conversationId, currentUserId, activePeerId, isBizChat]);

  // ── Load Initial Message History ──────────────────────────────────────────
  // Gated on keysReady (from E2EEContext) so we never attempt to decrypt history
  // before E2EEProvider has finished initialising keys — prevents partial-state
  // decryption failures on fresh-login page loads.
  useEffect(() => {
    if (!conversationId || !keysReady || !myPrivateKey || !currentUserId) return;

    // Avoid firing into a dead network when we already have rendered messages (e.g. laptop sleep / disconnect)
    if (
      messagesRef.current.length > 0 &&
      (!isConnected || (typeof navigator !== "undefined" && !navigator.onLine))
    ) {
      return;
    }

    let cancelled = false;

    const loadHistory = async () => {
      if (messagesRef.current.length === 0) {
        setIsLoadingHistory(true);
      }
      setHistoryError(null);

      try {
        const activeSiblings = siblingConvIdsKey
          ? siblingConvIdsKey.split(",").filter(Boolean)
          : [];
        const [primaryRes, ...siblingResults] = await Promise.all([
          chatService.fetchHistory(conversationId, undefined, 30),
          ...activeSiblings.map((sibId) =>
            chatService.fetchHistory(sibId, undefined, 30).catch(() => null)
          ),
        ]);
        if (cancelled) return;

        const rawBatches: any[][] = [];
        let anyHasMore = false;

        if (primaryRes?.success && primaryRes?.data) {
          const primaryMsgs = Array.isArray(primaryRes.data)
            ? primaryRes.data
            : primaryRes.data.messages;
          if (Array.isArray(primaryMsgs)) {
            rawBatches.push(primaryMsgs);
            if (primaryRes.data.hasMore !== undefined) {
              anyHasMore = anyHasMore || Boolean(primaryRes.data.hasMore);
            } else {
              anyHasMore = anyHasMore || primaryMsgs.length >= 30;
            }
          }
        }

        for (const sibRes of siblingResults) {
          if (!sibRes?.success || !sibRes?.data) continue;
          const sibMsgs = Array.isArray(sibRes.data)
            ? sibRes.data
            : sibRes.data.messages;
          if (!Array.isArray(sibMsgs) || sibMsgs.length === 0) continue;
          // Never mix B2C ticket threads into personal 1:1 conversations
          if (sibMsgs.some((m: any) => Boolean(m?.ticketId))) continue;
          rawBatches.push(sibMsgs);
          if (sibRes.data.hasMore !== undefined) {
            anyHasMore = anyHasMore || Boolean(sibRes.data.hasMore);
          } else {
            anyHasMore = anyHasMore || sibMsgs.length >= 30;
          }
        }

        if (rawBatches.length > 0) {
          const mergedRaw = mergeAndDedupeRawMessages(rawBatches);
          setHasMoreMessages(anyHasMore);

          const decryptedHistory = await decryptMessagesBatch(mergedRaw);
          if (cancelled) return;
          setMessages(decryptedHistory);

          // Proactively acknowledge delivery for any messages not yet marked as delivered
          if (socket && isConnected) {
            const undelivered = mergedRaw.filter(
              (m) =>
                m.senderId !== currentUserId &&
                (!m.receipts ||
                  !m.receipts.some(
                    (r: any) => r.userId === currentUserId && r.deliveredAt
                  ))
            );
            undelivered.forEach((m) => {
              socket.emit("chat:mark_delivered", {
                conversationId: m.conversationId || conversationId,
                messageId: m.id,
              });
            });
          }
        }
      } catch (err: any) {
        if (cancelled) return;
        const status = err?.response?.status;
        if (!err?.response) {
          console.warn("Transient network error while loading history", err?.message || err);
          if (messagesRef.current.length === 0) {
            setHistoryError("Unable to load message history. Please try again.");
          }
        } else {
          if (status === 403 || status === 404) {
            setHistoryError("This conversation is unavailable or you do not have access.");
          } else {
            setHistoryError("Unable to load message history. Please try again.");
          }
          console.error("Failed to load history", err);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingHistory(false);
        }
      }
    };

    loadHistory();

    return () => {
      cancelled = true;
    };
  }, [conversationId, siblingConvIdsKey, myPrivateKey, myPublicKey, currentUserId, keysReady, keysRestoredVersion, decryptMessagesBatch, socket, isConnected]);

  // ── Load More Messages (Infinite Reverse Pagination) ──────────────────────
  const loadMoreMessages = useCallback(async () => {
    if (isLoadingMore || !hasMoreMessages || !conversationId) return;

    const targetConvIds = [conversationId, ...siblingConvIds].filter(Boolean);
    const cursors = targetConvIds
      .map((cid) => {
        const oldestForConv = messagesRef.current.find(
          (m) => !m.id.startsWith("optimistic-") && (m.conversationId || conversationId) === cid
        );
        return oldestForConv ? { cid, cursor: oldestForConv.id } : null;
      })
      .filter((item): item is { cid: string; cursor: string } => item !== null);

    if (cursors.length === 0) return;

    setIsLoadingMore(true);
    try {
      const results = await Promise.all(
        cursors.map(({ cid, cursor }) =>
          chatService.fetchHistory(cid, cursor, 30).catch(() => null)
        )
      );

      const rawBatches: any[][] = [];
      let anyHasMore = false;

      for (const historyRes of results) {
        if (!historyRes?.success || !historyRes?.data) continue;
        const rawMessages = Array.isArray(historyRes.data)
          ? historyRes.data
          : historyRes.data.messages;
        if (!Array.isArray(rawMessages) || rawMessages.length === 0) continue;
        if (rawMessages.some((m: any) => Boolean(m?.ticketId)) && rawBatches.length > 0) continue;
        rawBatches.push(rawMessages);
        if (historyRes.data.hasMore !== undefined) {
          anyHasMore = anyHasMore || Boolean(historyRes.data.hasMore);
        } else {
          anyHasMore = anyHasMore || rawMessages.length >= 30;
        }
      }

      if (rawBatches.length === 0) {
        setHasMoreMessages(false);
        return;
      }

      setHasMoreMessages(anyHasMore);
      const mergedOlder = mergeAndDedupeRawMessages(rawBatches);
      const decryptedOlderBatch = await decryptMessagesBatch(mergedOlder);

      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const existingCallIds = new Set(
          prev.map((m) => extractCallLogId(m)).filter((id): id is string => Boolean(id))
        );
        const newUnique = decryptedOlderBatch.filter((m) => {
          if (existingIds.has(m.id)) return false;
          const callId = extractCallLogId(m);
          if (callId && existingCallIds.has(callId)) return false;
          return true;
        });
        return [...newUnique, ...prev];
      });
    } catch (err) {
      console.error("[useChat] Error loading more messages:", err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [conversationId, siblingConvIds, isLoadingMore, hasMoreMessages, decryptMessagesBatch]);

  // â”€â”€ Socket: Join Room â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // Separate effect so room join doesn't re-fire when keys change
  useEffect(() => {
    if (!socket || !isConnected || !conversationId) return;

    const roomsToJoin = [
      conversationId,
      ...(siblingConvIdsKey ? siblingConvIdsKey.split(",").filter(Boolean) : []),
    ];
    roomsToJoin.forEach((cid) => {
      console.log("[Socket] Joining room:", cid);
      socket.emit("chat:join_room", { conversationId: cid });
    });

    const handleJoinedRoom = (payload: any) => {
      console.log("[Socket] Successfully joined room:", payload);
    };

    socket.on("chat:joined_room", handleJoinedRoom);

    return () => {
      socket.off("chat:joined_room", handleJoinedRoom);
    };
  }, [socket, isConnected, conversationId, siblingConvIdsKey]);

  // â”€â”€ Socket: Receive Messages â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // Uses refs to always access current keys without re-registering
  useEffect(() => {
    if (!socket || !isConnected || !conversationId) return;

    const handleReceiveMessage = async (payload: any) => {
      console.log("ðŸ“¥ [Socket] Received chat:receive_message:", payload);

      const incomingSenderId = payload.senderId || payload.sender?.id;
      const incomingConvId = payload.conversationId;
      const isKnownConv = Boolean(incomingConvId && allConvIdsRef.current.has(incomingConvId));
      const isLivePeerSibling = Boolean(
        !isKnownConv &&
          !isBizChatRef.current &&
          !payload.ticketId &&
          incomingConvId &&
          activePeerIdRef.current &&
          incomingSenderId === activePeerIdRef.current
      );

      if (isLivePeerSibling) {
        registerPeerConversation(
          currentUserIdRef.current,
          activePeerIdRef.current,
          incomingConvId
        );
        allConvIdsRef.current = new Set([...allConvIdsRef.current, incomingConvId]);
        socket.emit("chat:join_room", { conversationId: incomingConvId });
      } else if (!isKnownConv) {
        console.log(
          "[Socket] Ignored message for different conversation:",
          incomingConvId,
          "Expected:",
          conversationId
        );
        return;
      }

      const incomingCallId = extractCallLogId(payload);

      // â”€â”€ FAST PATH: IndexedDB persistent cache â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      // If this message was already decrypted in this session (or a previous
      // one), resolve it instantly without any async crypto or network calls.
      // This eliminates the "Waitingâ€¦" flash for every cached message.
      if (payload.id || payload.nonce) {
        const myId = currentUserIdRef.current;
        let cached: string | null = null;
        if (payload.id) {
          cached = await getDecryptedMessage(myId, payload.id);
        }
        if (!cached && payload.nonce) {
          cached = await getDecryptedMessage(myId, `nonce_${payload.nonce}`);
        }
        if (cached && isValidPlaintext(cached)) {
          const parsed = parseEditedText(cached);
          setMessages((prev) => {
            if (prev.some((m) => m.id === payload.id)) return prev;
            if (incomingCallId && prev.some((m) => extractCallLogId(m) === incomingCallId)) {
              return prev;
            }
            const optimisticIdx = findMatchingOptimisticIndex(prev, payload, myId, parsed.text);
            if (optimisticIdx !== -1) {
              const updated = [...prev];
              const existingOpt = prev[optimisticIdx];
              updated[optimisticIdx] = {
                ...existingOpt,
                id: payload.id,
                text: parsed.text,
                isEdited: parsed.isEdited,
                isDecryptionPending: false,
                createdAt: payload.createdAt || existingOpt.createdAt,
                receipts: mergeBufferedReceipts(payload.id, payload.receipts || [], existingOpt.receipts),
                reactions: payload.reactions || existingOpt.reactions || [],
              };
              return updated;
            }
            const senderId = payload.senderId || payload.sender?.id;
            return [
              ...prev,
              {
                id: payload.id || Date.now().toString(),
                conversationId: payload.conversationId,
                senderId,
                text: parsed.text,
                isEdited: parsed.isEdited,
                isDecryptionPending: false,
                createdAt: payload.createdAt || new Date().toISOString(),
                mediaUrl: payload.mediaUrl,
                mediaType: payload.mediaType,
                disappearAfterSeconds: payload.disappearAfterSeconds,
                receipts: mergeBufferedReceipts(payload.id, payload.receipts || []),
                reactions: payload.reactions || [],
                replyToId: payload.replyToId ?? null,
                replyTo: null,
              },
            ];
          });
          return; // skip all crypto
        }
      }

      const currentUser = currentUserIdRef.current;
      let peerUser = activePeerIdRef.current;
      const senderId = payload.senderId || payload.sender?.id;

      // Self-heal activePeerIdRef if empty and this is an incoming peer message
      if (!peerUser && senderId && senderId !== currentUser) {
        activePeerIdRef.current = senderId;
        peerUser = senderId;
        if (typeof window !== "undefined" && conversationId) {
          try {
            sessionStorage.setItem(`active_peer_${conversationId}`, senderId);
          } catch {}
        }
      }

      const privKey = myPrivateKeyRef.current;
      const pubKey = recipientPublicKeyRef.current;
      const isBiz = isBizChatRef.current;
      // Treat as B2C/plaintext if: explicitly a biz chat, OR no peer resolved yet,
      // OR nonce is absent, OR the message carries a ticketId (B2C ticket message).
      // The ticketId check covers old DB messages that were accidentally saved with
      // a nonce before the plaintext-only B2C path was enforced.
      const noPeer = !activePeerIdRef.current;
      const isTicket = !!(payload.ticketId);
      // Start with an empty set â€” we'll populate uniquely below
      let allPeerKeys: string[] = [];

      let encKeys = payload.encryptedKeys;
      if (typeof encKeys === "string") {
        try {
          encKeys = JSON.parse(encKeys);
        } catch {}
      }

      const isValidBase64 = /^[A-Za-z0-9+/]*={0,2}$/.test(payload.ciphertext ?? '');

      const isPlaintextMsg =
        encKeys?.protocol === 'plaintext' ||
        payload.messageType === 0 ||
        (!payload.nonce && encKeys?.protocol !== 'libsignal' && isValidPlaintext(payload.ciphertext));

      const isLibsignalMsg =
        !isPlaintextMsg &&
        !payload.nonce &&
        isValidBase64 &&
        (
          encKeys?.protocol === 'libsignal' ||
          payload.messageType === 3 ||
          payload.messageType === 2 ||
          looksLikeCiphertext(payload.ciphertext)
        );

      if (!isBiz && !isTicket && !isPlaintextMsg && payload.ciphertext && (payload.nonce || isLibsignalMsg || looksLikeCiphertext(payload.ciphertext))) {
        if (!privKey) {
          // Key not yet ready (fresh login / new session). Queue the message and
          // replay it once myPrivateKey / keysReady becomes available.
          console.warn("âš ï¸ [Socket] Key not ready â€” queuing message for later decryption:", payload.id);
          if (pendingDecryptQueueRef.current.length < MAX_PENDING_QUEUE_SIZE) {
            pendingDecryptQueueRef.current.push(payload);
          } else {
            console.warn("[E2EE] Pending queue full â€” dropping oldest message to make room.");
            pendingDecryptQueueRef.current.shift();
            pendingDecryptQueueRef.current.push(payload);
          }
          return;
        }

        try {
          if (!senderId) {
            console.error("âŒ [Socket] Malformed payload: missing senderId. Cannot determine decryption key.", payload);
            throw new Error("Missing senderId in payload");
          }

          // If we sent the message (echoed back), we decrypt with the peer's public key.
          // If the peer sent it, we decrypt with the peer's public key.
          const targetUserId = senderId === currentUser ? peerUser : senderId;

          // isMyMessage: trust senderId match first; cache check is the race-condition fallback
          const isMyMessage =
            (!!senderId && !!currentUser && senderId === currentUser) ||
            (!!payload.nonce && sentPlaintextCacheRef.current.has(payload.nonce)) ||
            (!!payload.ciphertext && sentPlaintextCacheRef.current.has(payload.ciphertext));

          let encKeys = payload.encryptedKeys;
          if (typeof encKeys === "string") {
            try {
              encKeys = JSON.parse(encKeys);
            } catch {}
          }

          // 1. Instant Local Key Resolution (Zero-Latency: no HTTP round-trip)
          // a) Exact sender public key embedded in message metadata
          if (encKeys?.senderPublicKey && typeof encKeys.senderPublicKey === 'string') {
            allPeerKeys.push(encKeys.senderPublicKey);
          }
          // b) Active cached recipient key in ref/state
          if (pubKey && !allPeerKeys.includes(pubKey)) {
            allPeerKeys.push(pubKey);
          }
          // c) SessionStorage cached key
          if (typeof window !== "undefined" && targetUserId) {
            const cachedKey = sessionStorage.getItem(`peer_key_${targetUserId}`);
            if (cachedKey && !allPeerKeys.includes(cachedKey)) {
              allPeerKeys.push(cachedKey);
            }
          }

          // 2. Only if ALL local keys are missing and this is a pairwise/multi-device peer message,
          // do we fetch from backend as fallback. (Signal messages don't need allPeerKeys).
          if (!isMyMessage && !isLibsignalMsg && allPeerKeys.length === 0 && targetUserId) {
            try {
              const res = await chatService.fetchRecipientKey(targetUserId);
              if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
                const fetchedKeys = res.data.map((d: { publicKey: string }) => d.publicKey);
                for (const k of fetchedKeys) {
                  if (!allPeerKeys.includes(k)) allPeerKeys.push(k);
                }
                if (targetUserId === peerUser && fetchedKeys.length > 0) {
                  setRecipientPublicKey(fetchedKeys[0]);
                  recipientPublicKeyRef.current = fetchedKeys[0];
                  if (typeof window !== "undefined") {
                    sessionStorage.setItem(`peer_key_${targetUserId}`, fetchedKeys[0]);
                  }
                }
              } else if (res?.success && res?.data?.publicKey) {
                if (!allPeerKeys.includes(res.data.publicKey)) allPeerKeys.push(res.data.publicKey);
              }
            } catch { /* use whatever we have */ }
          }

          if (allPeerKeys.length === 0 && !isMyMessage && !isLibsignalMsg) {
            throw new Error("Missing public key for decryption");
          }

          console.log(`[Socket] Instant decryption attempt — senderId: ${senderId}, currentUser: ${currentUser}, isMyMessage: ${isMyMessage}, keys: ${allPeerKeys.length}, target: ${targetUserId}`);

          let text = "";
          let decryptedRealtime = false;
          let usedPreviewFallback = false;

          if (isMyMessage) {
            // 1. Recover our own sent message from local memory cache
            if (payload.id && sentPlaintextCacheRef.current.has(payload.id)) {
              text = sentPlaintextCacheRef.current.get(payload.id)!;
              decryptedRealtime = true;
            } else if (payload.nonce && sentPlaintextCacheRef.current.has(payload.nonce)) {
              text = sentPlaintextCacheRef.current.get(payload.nonce)!;
              decryptedRealtime = true;
            } else if (payload.ciphertext && sentPlaintextCacheRef.current.has(payload.ciphertext)) {
              text = sentPlaintextCacheRef.current.get(payload.ciphertext)!;
              decryptedRealtime = true;
            } else {
              // 2. Recover from exact recentSentPlaintexts match (by nonce/ciphertext), then FIFO optimistic message
              const exactRecent = recentSentPlaintextsRef.current.find(
                (r) =>
                  (payload.nonce && r.nonce === payload.nonce) ||
                  (payload.ciphertext && r.ciphertext === payload.ciphertext)
              );
              const matchedOptIdx = findMatchingOptimisticIndex(messagesRef.current, payload, currentUser);
              const optMsg = matchedOptIdx !== -1 ? messagesRef.current[matchedOptIdx] : undefined;
              if (exactRecent?.text) {
                text = exactRecent.text;
                decryptedRealtime = true;
              } else
              if (optMsg?.text && optMsg.text !== "â³ Waiting for this message. This may take a while.") {
                text = optMsg.text;
                decryptedRealtime = true;
              } else if (optMsg && sentPlaintextCacheRef.current.has(optMsg.id)) {
                text = sentPlaintextCacheRef.current.get(optMsg.id)!;
                decryptedRealtime = true;
              } else if (recentSentPlaintextsRef.current.length > 0) {
                // Check recent sent ring buffer
                const recent = recentSentPlaintextsRef.current[recentSentPlaintextsRef.current.length - 1];
                if (recent?.text) {
                  text = recent.text;
                  decryptedRealtime = true;
                }
              }
            }

            // 3. Check IndexedDB persistent store for nonce, ID, or ciphertext before falling back to previewText
            if (!decryptedRealtime) {
              let stored =
                (payload.id ? sentPlaintextCacheRef.current.get(payload.id) : null) ||
                (payload.nonce ? sentPlaintextCacheRef.current.get(payload.nonce) : null) ||
                (payload.ciphertext ? sentPlaintextCacheRef.current.get(payload.ciphertext) : null);

              if (stored && !isValidPlaintext(stored)) {
                stored = null;
              }

              if (!stored && payload.id) {
                stored = await getDecryptedMessage(currentUserIdRef.current, payload.id);
              }
              if (!stored && payload.nonce) {
                stored = await getDecryptedMessage(currentUserIdRef.current, `nonce_${payload.nonce}`);
              }
              if (!stored && payload.ciphertext) {
                stored =
                  (await getDecryptedMessage(currentUserIdRef.current, payload.ciphertext)) ||
                  (await getDecryptedMessage(currentUserIdRef.current, `cipher_${payload.ciphertext}`));
              }
              if (stored && isValidPlaintext(stored)) {
                text = stored;
                decryptedRealtime = true;
              }
            }

            // 4. If cache missed, check self-encrypted session key using active and historical key ring
            const activeMyPubKey = myPublicKeyRef.current || myPublicKey;
            const activeMyPrivKey = privKey || myPrivateKeyRef.current;
            if (!decryptedRealtime && encKeys?.selfEncryptedSessionKey) {
              const privRing = await getUserPrivateKeyRing(currentUserIdRef.current);
              const pubCandidates = [
                encKeys.senderPublicKey,
                activeMyPubKey,
                myPublicKeyRef.current,
                myPublicKey,
              ].filter(Boolean) as string[];

              const privCandidates = Array.from(new Set([
                activeMyPrivKey,
                ...privRing,
              ])).filter(Boolean) as string[];

              for (const privCand of privCandidates) {
                for (const pubCand of pubCandidates) {
                  try {
                    const decRaw = await decryptMessage(
                      encKeys.selfEncryptedSessionKey.ciphertext,
                      encKeys.selfEncryptedSessionKey.nonce,
                      pubCand,
                      privCand
                    );
                    if (decRaw) {
                      if (encKeys.selfEncryptedSessionKey.type === 'plaintext') {
                        text = parseEditedText(decRaw).text;
                      } else {
                        const sessionKey = base64ToBytes(decRaw);
                        text = await decryptWithSessionKey(payload.ciphertext, payload.nonce, sessionKey);
                      }
                      decryptedRealtime = true;
                      break;
                    }
                  } catch {}
                }
                if (decryptedRealtime) break;
              }
            }

            // 5. If self-message was sent from another device of mine, decrypt via Multi-Device envelope
            if (!decryptedRealtime && encKeys?.devices && privKey) {
              const myDeviceId = localStorage.getItem("deviceId") || (currentUser ? `web-${currentUser}` : null);
              const keysToTry = activeMyPubKey ? [activeMyPubKey, ...allPeerKeys] : allPeerKeys;
              for (const senderKey of keysToTry) {
                try {
                  const dec = await decryptMultiDeviceMessage(
                    payload.ciphertext,
                    payload.nonce,
                    encKeys.devices,
                    senderKey,
                    privKey,
                    myDeviceId
                  );
                  if (dec) {
                    text = parseEditedText(dec).text;
                    decryptedRealtime = true;
                    break;
                  }
                } catch {}
              }
            }

            // 6. Preview text fallback for self-message (display-only; never persist truncated preview)
            if (!decryptedRealtime && (payload.previewText || encKeys?.previewText)) {
              text = payload.previewText || encKeys.previewText;
              decryptedRealtime = true;
              usedPreviewFallback = true;
            }
          } else {
            // Message sent by peer: Libsignal (Double Ratchet), Multi-Device, X3DH receiver, or pairwise fallback
            if (!decryptedRealtime && isLibsignalMsg && senderId) {
              // Pre-flight: Signal wire messages are always Base64-encoded protobuf
              // binaries. If the ciphertext contains non-Base64 characters it is a
              // pairwise / AES-GCM payload misclassified as a Signal message (usually
              // because messageType===2 coincides with a non-Signal sender). Skip the
              // Signal path entirely so the pairwise fallbacks can run cleanly.
              const isValidBase64 = /^[A-Za-z0-9+/]*={0,2}$/.test(payload.ciphertext ?? '');
              if (!isValidBase64) {
                console.warn(
                  '[useChat] Skipping Libsignal decrypt: ciphertext is not valid Base64. ' +
                  'Protocol mismatch? (messageType=' + payload.messageType +
                  ', protocol=' + (payload.encryptedKeys?.protocol ?? 'undefined') +
                  ', preview="' + (payload.ciphertext ?? '').slice(0, 32) + '…")'
                );
              } else {
                try {
                  const dec = await decrypt1to1Message(
                    currentUser,
                    senderId,
                    payload.ciphertext,
                    payload.messageType ?? 2,
                    1
                  );
                  if (dec) {
                    text = parseEditedText(dec).text;
                    decryptedRealtime = true;
                  }
                } catch (signalErr) {
                  console.warn('[useChat] Libsignal real-time decrypt attempt failed, falling back:', signalErr);
                }
              }
            }

            if (!decryptedRealtime && encKeys?.devices && privKey) {
              const myDeviceId = localStorage.getItem("deviceId") || (currentUser ? `web-${currentUser}` : null);
              for (const senderIdentityKey of allPeerKeys) {
                try {
                  const dec = await decryptMultiDeviceMessage(
                    payload.ciphertext,
                    payload.nonce,
                    encKeys.devices,
                    senderIdentityKey,
                    privKey,
                    myDeviceId
                  );
                  if (dec) {
                    text = parseEditedText(dec).text;
                    decryptedRealtime = true;
                    break;
                  }
                } catch (e) {
                  console.debug('[E2EE] Multi-device unwrap failed for senderKey:', (senderIdentityKey || '').slice(0, 8) + 'â€¦');
                }
              }
            }

            if (!decryptedRealtime && encKeys?.ephemeralPublicKey && privKey) {
              try {
                const spkPriv = await getSignedPreKeyPrivate(currentUser, encKeys.signedPreKeyId || 1);
                const opkPriv = encKeys.oneTimePreKeyId
                  ? await getPreKeyPrivate(currentUser, encKeys.oneTimePreKeyId)
                  : null;
                if (spkPriv) {
                  for (const senderIdentityKey of allPeerKeys) {
                    try {
                      const sessionKey = await performX3DHReceiver(
                        privKey,
                        spkPriv,
                        opkPriv,
                        senderIdentityKey,
                        encKeys.ephemeralPublicKey
                      );
                      text = await decryptWithSessionKey(payload.ciphertext, payload.nonce, sessionKey);
                      decryptedRealtime = true;
                      console.log("âš¡ [useChat] Decrypted message via X3DH ephemeral session!");
                      break;
                    } catch (x3dhErr) {
                      // try next key candidate
                    }
                  }
                } else {
                  console.warn(`âš ï¸ [X3DH] Missing signed pre-key private (keyId=${encKeys.signedPreKeyId || 1}) for user ${currentUser}. E2EEProvider will fix this on next load.`);
                }
              } catch (x3dhErr) {
                console.warn("X3DH decryption failed, attempting pairwise fallback:", x3dhErr);
              }
            }

            // Pairwise Fallback if not decrypted by X3DH
            if (!decryptedRealtime) {
              for (const candidateKey of allPeerKeys) {
                try {
                  text = await decryptMessage(payload.ciphertext, payload.nonce, candidateKey, privKey);
                  decryptedRealtime = true;
                  break;
                } catch {}
              }
            }

            // Final fallback: try our own public key
            if (!decryptedRealtime && myPublicKeyRef.current) {
              try {
                text = await decryptMessage(payload.ciphertext, payload.nonce, myPublicKeyRef.current, privKey);
                console.log("âœ… [Socket] Decrypted with own public key (key rotation recovery).");
                decryptedRealtime = true;
              } catch {}
            }
          }

          // â”€â”€ UNIVERSAL LAST-RESORT CACHE RECOVERY â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          // This fires whether isMyMessage was true or false â€” covers the race
          // where currentUserIdRef was empty (so isMyMessage=false) but we
          // actually sent the message and have it in our sent plaintext cache.
          if (!decryptedRealtime) {
            if (payload.nonce && sentPlaintextCacheRef.current.has(payload.nonce)) {
              text = sentPlaintextCacheRef.current.get(payload.nonce)!;
              decryptedRealtime = true;
              console.log("âœ… [Socket] Recovered via nonce cache (universal fallback)");
            } else if (payload.ciphertext && sentPlaintextCacheRef.current.has(payload.ciphertext)) {
              text = sentPlaintextCacheRef.current.get(payload.ciphertext)!;
              decryptedRealtime = true;
              console.log("âœ… [Socket] Recovered via ciphertext cache (universal fallback)");
            } else if (payload.id && sentPlaintextCacheRef.current.has(payload.id)) {
              text = sentPlaintextCacheRef.current.get(payload.id)!;
              decryptedRealtime = true;
              console.log("âœ… [Socket] Recovered via id cache (universal fallback)");
            }
          }

          // â”€â”€ PAIRWISE SELF-DECRYPT FALLBACK â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          // X25519 DH is symmetric: ECDH(myPriv, peerPub) == ECDH(peerPriv, myPub).
          // If the message was encrypted with encryptMessage(text, peerPub, myPriv),
          // we can decrypt it with decryptMessage(cipher, nonce, peerPub, myPriv).
          // This is identical to the normal pairwise path but run as a final
          // self-recovery attempt when isMyMessage detection misfired.
          if (!decryptedRealtime && privKey && allPeerKeys.length > 0) {
            for (const candidateKey of allPeerKeys) {
              try {
                text = await decryptMessage(payload.ciphertext, payload.nonce, candidateKey, privKey);
                decryptedRealtime = true;
                console.log("âœ… [Socket] Pairwise self-decrypt recovery succeeded");
                break;
              } catch { /* try next */ }
            }
          }

          if (!decryptedRealtime) {
            const diagContext = { senderId, currentUser, isMyMessage: (!!senderId && !!currentUser && senderId === currentUser), cachedNonce: !!payload.nonce && sentPlaintextCacheRef.current.has(payload.nonce), keys: allPeerKeys.length };
            // Fallback recovery before abandoning real-time decryption:
            if (!payload.nonce && payload.ciphertext && isValidPlaintext(payload.ciphertext) && (!isValidBase64 || payload.ciphertext.includes(' '))) {
              console.warn("⚠️ [Socket] Primary decryption skipped; recovering raw plaintext", diagContext);
              text = parseEditedText(payload.ciphertext).text;
              decryptedRealtime = true;
              console.log("✅ [Socket] Recovered raw plaintext ciphertext");
            } else if ((payload.previewText || encKeys?.previewText) && isValidPlaintext(payload.previewText || encKeys?.previewText)) {
              console.warn("⚠️ [Socket] Primary decryption failed; recovering via previewText fallback", diagContext);
              text = payload.previewText || encKeys.previewText;
              decryptedRealtime = true;
              usedPreviewFallback = true;
              console.log("✅ [Socket] Recovered via previewText fallback");
            } else {
              console.error("❌ [Socket] All decryption paths exhausted", diagContext);
              text = "⏳ Waiting for this message. This may take a while.";
              if (payload.id && senderId && senderId !== currentUser) {
                requestRetryForMessage(payload.id, payload.conversationId);
              }
            }
          }

          console.log("âœ… [Socket] Decrypted message:", text);

          // Cache message in volatile memory and durable IndexedDB (skip when only truncated previewText was used)
          if (text && isValidPlaintext(text) && !usedPreviewFallback) {
            if (payload.id) {
              sentPlaintextCacheRef.current.set(payload.id, text);
              void storeDecryptedMessage(currentUserIdRef.current, payload.id, text);
            }
            if (payload.nonce) {
              sentPlaintextCacheRef.current.set(payload.nonce, text);
              void storeDecryptedMessage(currentUserIdRef.current, `nonce_${payload.nonce}`, text);
            }
            if (payload.ciphertext) {
              sentPlaintextCacheRef.current.set(payload.ciphertext, text);
              void storeDecryptedMessage(currentUserIdRef.current, payload.ciphertext, text);
              void storeDecryptedMessage(currentUserIdRef.current, `cipher_${payload.ciphertext}`, text);
            }
            queueVaultSync(currentUserIdRef.current);
            if (typeof window !== "undefined") {
              window.dispatchEvent(
                new CustomEvent("chat:message_decrypted", {
                  detail: { messageId: payload.id, conversationId, text },
                })
              );
            }
          }

          // Build known messages map
          const knownMap = new Map<string, string>();
          messages.forEach((m) => {
            if (m.text) knownMap.set(m.id, m.text);
          });

          let resolvedReplyTo = await resolveQuotedMessage(
            payload.replyTo,
            currentUserIdRef.current,
            privKey,
            allPeerKeys,
            myPublicKeyRef.current,
            isBiz,
            knownMap
          );

          // Helper to merge server receipts, optimistic receipts, and buffered pending receipts
          const pendingForThis = pendingReceiptsRef.current.get(payload.id) || [];
          const mergeReceipts = (base: MessageReceipt[] = [], opt?: MessageReceipt[]) => {
            const res = [...base];
            if (opt) {
              for (const r of opt) {
                const idx = res.findIndex((x) => x.userId === r.userId);
                if (idx !== -1) {
                  res[idx] = {
                    ...res[idx],
                    deliveredAt: r.deliveredAt ?? res[idx].deliveredAt,
                    seenAt: r.seenAt ?? res[idx].seenAt,
                  };
                } else {
                  res.push(r);
                }
              }
            }
            for (const pr of pendingForThis) {
              const idx = res.findIndex((x) => x.userId === pr.userId);
              if (idx !== -1) {
                res[idx] = {
                  ...res[idx],
                  deliveredAt: pr.deliveredAt ?? res[idx].deliveredAt,
                  seenAt: pr.seenAt ?? res[idx].seenAt,
                };
              } else {
                res.push(pr);
              }
            }
            return res;
          };

          setMessages((prev) => {
            // Replace an existing optimistic placeholder if present,
            // otherwise deduplicate by real server ID
            const hasRealId = prev.some((m) => m.id === payload.id);
            if (hasRealId) {
              console.log("ðŸ”„ [Socket] Duplicate message by server ID, skipping");
              return prev;
            }
            if (incomingCallId && prev.some((m) => extractCallLogId(m) === incomingCallId)) {
              return prev;
            }

            // If quote text missing, check prev state
            if (resolvedReplyTo && !resolvedReplyTo.text && payload.replyToId) {
              const matchedPrev = prev.find((m) => m.id === payload.replyToId);
              if (matchedPrev?.text) {
                resolvedReplyTo.text = matchedPrev.text;
              }
            }

            // Look for the matching optimistic placeholder to replace (exact key -> text FIFO -> sender FIFO)
            const parsedForMatch = parseEditedText(text);
            const optimisticIdx = findMatchingOptimisticIndex(prev, payload, currentUser, parsedForMatch.text);
            if (optimisticIdx !== -1) {
              const updated = [...prev];
              const parsed = parseEditedText(text);
              const existingOpt = prev[optimisticIdx];
              const finalReplyTo =
                resolvedReplyTo?.text
                  ? resolvedReplyTo
                  : existingOpt?.replyTo?.text
                  ? existingOpt.replyTo
                  : resolvedReplyTo;

              updated[optimisticIdx] = {
                id: payload.id,
                conversationId: payload.conversationId,
                senderId: payload.senderId,
                text: parsed.text,
                isEdited: parsed.isEdited,
                isDecryptionPending: !decryptedRealtime,
                rawCiphertext: payload.ciphertext,
                rawNonce: payload.nonce,
                rawMessageType: payload.messageType ?? null,
                rawEncryptedKeys: payload.encryptedKeys ?? null,
                recipientRegistrationId: payload.recipientRegistrationId,
                senderRegistrationId: payload.senderRegistrationId,
                createdAt: payload.createdAt || new Date().toISOString(),
                mediaUrl: payload.mediaUrl,
                mediaType: payload.mediaType,
                fileName: existingOpt?.fileName ?? null,
                fileSize: existingOpt?.fileSize ?? null,
                disappearAfterSeconds: payload.disappearAfterSeconds,
                receipts: mergeReceipts(payload.receipts || [], existingOpt?.receipts),
                reactions: payload.reactions || existingOpt?.reactions || [],
                replyToId: payload.replyToId ?? null,
                replyTo: finalReplyTo,
              };
              return updated;
            }

            const parsed = parseEditedText(text);
            return [
              ...prev,
              {
                id: payload.id || Date.now().toString(),
                conversationId: payload.conversationId,
                senderId: senderId,
                text: parsed.text,
                isEdited: parsed.isEdited,
                isDecryptionPending: !decryptedRealtime,
                rawCiphertext: payload.ciphertext,
                rawNonce: payload.nonce,
                rawMessageType: payload.messageType ?? null,
                rawEncryptedKeys: payload.encryptedKeys ?? null,
                recipientRegistrationId: payload.recipientRegistrationId,
                senderRegistrationId: payload.senderRegistrationId,
                createdAt: payload.createdAt || new Date().toISOString(),
                mediaUrl: payload.mediaUrl,
                mediaType: payload.mediaType,
                disappearAfterSeconds: payload.disappearAfterSeconds,
                receipts: mergeReceipts(payload.receipts || []),
                reactions: payload.reactions || [],
                replyToId: payload.replyToId ?? null,
                replyTo: resolvedReplyTo,
              },
            ];
          });
        } catch (err) {
          console.error("[Socket] Failed to decrypt message:", err);

          const effectiveUid = currentUserId || currentUserIdRef.current;
          const fallbackSenderId = payload.senderId || payload.sender?.id || "unknown";
          const resolvedReplyTo = await resolveQuotedMessage(
            payload.replyTo,
            effectiveUid,
            privKey,
            allPeerKeys,
            myPublicKeyRef.current,
            isBiz
          );

          const isSelf =
            (fallbackSenderId && fallbackSenderId === effectiveUid) ||
            (!!payload.nonce && sentPlaintextCacheRef.current.has(payload.nonce)) ||
            (!!payload.ciphertext && sentPlaintextCacheRef.current.has(payload.ciphertext));

          // Resolve any available previewText on payload or encryptedKeys
          let rawEncKeys = payload.encryptedKeys as any;
          if (typeof rawEncKeys === "string") {
            try { rawEncKeys = JSON.parse(rawEncKeys); } catch {}
          }
          const peerPreview =
            payload.previewText ||
            (rawEncKeys && typeof rawEncKeys === 'object' && rawEncKeys.previewText ? rawEncKeys.previewText : null);
          const hasValidPeerPreview = peerPreview && isValidPlaintext(peerPreview);

          if (hasValidPeerPreview && effectiveUid && payload.id) {
            sentPlaintextCacheRef.current.set(payload.id, peerPreview);
            void storeDecryptedMessage(effectiveUid, payload.id, peerPreview);
          }

          // Still add the message as waiting_for_retry rather than failing or losing it
          setMessages((prev) => {
            if (prev.some((m) => m.id === payload.id)) return prev;

            // If this is our own sent message, sender authored it: NEVER show "Waiting for this message"
            if (isSelf) {
              const optIdx = findMatchingOptimisticIndex(prev, payload, effectiveUid);
              const optCandidate =
                optIdx !== -1 && prev[optIdx]?.text && isValidPlaintext(prev[optIdx].text)
                  ? prev[optIdx].text
                  : null;
              const cachedCandidate =
                (payload.id ? sentPlaintextCacheRef.current.get(payload.id) : null) ||
                (payload.nonce ? sentPlaintextCacheRef.current.get(payload.nonce) : null) ||
                (payload.ciphertext ? sentPlaintextCacheRef.current.get(payload.ciphertext) : null);
              const validCached =
                cachedCandidate && isValidPlaintext(cachedCandidate) ? cachedCandidate : null;
              const previewCandidate =
                payload.previewText ||
                (rawEncKeys && typeof rawEncKeys === 'object' && rawEncKeys.previewText ? rawEncKeys.previewText : null);
              const validPreview =
                previewCandidate && isValidPlaintext(previewCandidate) ? previewCandidate : null;

              const recoveredText =
                optCandidate ||
                validCached ||
                validPreview ||
                "🔒 Message sent before key update";

              if (isValidPlaintext(recoveredText) && effectiveUid) {
                sentPlaintextCacheRef.current.set(payload.id, recoveredText);
                void storeDecryptedMessage(effectiveUid, payload.id, recoveredText);
                if (payload.nonce) {
                  sentPlaintextCacheRef.current.set(payload.nonce, recoveredText);
                  void storeDecryptedMessage(effectiveUid, `nonce_${payload.nonce}`, recoveredText);
                }
                if (payload.ciphertext) {
                  sentPlaintextCacheRef.current.set(payload.ciphertext, recoveredText);
                  void storeDecryptedMessage(effectiveUid, payload.ciphertext, recoveredText);
                  void storeDecryptedMessage(effectiveUid, `cipher_${payload.ciphertext}`, recoveredText);
                }
              }

              if (optIdx !== -1) {
                const updated = [...prev];
                const opt = prev[optIdx];
                updated[optIdx] = {
                  ...opt,
                  id: payload.id,
                  text: recoveredText,
                  isDecryptionPending: false,
                  createdAt: payload.createdAt || opt.createdAt,
                  receipts: payload.receipts || opt.receipts,
                  reactions: payload.reactions || opt.reactions || [],
                  replyToId: payload.replyToId ?? opt.replyToId,
                  replyTo: resolvedReplyTo ?? opt.replyTo,
                };
                return updated;
              }

              return [
                ...prev,
                {
                  id: payload.id || Date.now().toString(),
                  conversationId: payload.conversationId,
                  senderId: fallbackSenderId,
                  text: recoveredText,
                  isEdited: false,
                  isDecryptionPending: false,
                  rawCiphertext: payload.ciphertext,
                  rawNonce: payload.nonce,
                  rawMessageType: payload.messageType ?? null,
                  rawEncryptedKeys: payload.encryptedKeys ?? null,
                  recipientRegistrationId: payload.recipientRegistrationId,
                  senderRegistrationId: payload.senderRegistrationId,
                  createdAt: payload.createdAt || new Date().toISOString(),
                  mediaUrl: payload.mediaUrl,
                  mediaType: payload.mediaType,
                  disappearAfterSeconds: payload.disappearAfterSeconds,
                  receipts: payload.receipts || [],
                  reactions: payload.reactions || [],
                  replyToId: payload.replyToId ?? null,
                  replyTo: resolvedReplyTo,
                },
              ];
            }
            return [
              ...prev,
              {
                id: payload.id || Date.now().toString(),
                conversationId: payload.conversationId,
                senderId: fallbackSenderId,
                text: hasValidPeerPreview
                  ? peerPreview
                  : "⏳ Waiting for this message. This may take a while.",
                isEdited: false,
                isDecryptionPending: !hasValidPeerPreview,
                rawCiphertext: payload.ciphertext,
                rawNonce: payload.nonce,
                rawMessageType: payload.messageType ?? null,
                rawEncryptedKeys: payload.encryptedKeys ?? null,
                recipientRegistrationId: payload.recipientRegistrationId,
                senderRegistrationId: payload.senderRegistrationId,
                createdAt: payload.createdAt || new Date().toISOString(),
                mediaUrl: payload.mediaUrl,
                mediaType: payload.mediaType,
                disappearAfterSeconds: payload.disappearAfterSeconds,
                receipts: payload.receipts || [],
                reactions: payload.reactions || [],
                replyToId: payload.replyToId ?? null,
                replyTo: resolvedReplyTo,
              },
            ];
          });

          // Dispatch silent retry request to recover the message automatically (only for peer messages if no preview)
          if (payload.id && fallbackSenderId !== effectiveUid && !isSelf && !hasValidPeerPreview) {
            requestRetryForMessage(payload.id, payload.conversationId);
          }
        }
      } else if (payload.ciphertext && !looksLikeCiphertext(payload.ciphertext) && (!payload.nonce || isBiz || isTicket || isPlaintextMsg)) {
        // Plaintext: human readable message with no nonce, B2C chat, or ticket message (strictly never ciphertext)
        console.log("â„¹ï¸ [Socket] Plaintext message received");
        const parsed = parseEditedText(payload.ciphertext || "");
        const resolvedReplyTo = await resolveQuotedMessage(
          payload.replyTo,
          currentUserIdRef.current,
          privKey,
          [],
          null,
          true
        );

        if (parsed.text && isValidPlaintext(parsed.text)) {
          if (payload.id) {
            sentPlaintextCacheRef.current.set(payload.id, parsed.text);
            void storeDecryptedMessage(currentUserIdRef.current, payload.id, parsed.text);
          }
          if (payload.ciphertext) {
            sentPlaintextCacheRef.current.set(payload.ciphertext, parsed.text);
            void storeDecryptedMessage(currentUserIdRef.current, payload.ciphertext, parsed.text);
          }
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("chat:message_decrypted", {
                detail: { messageId: payload.id, conversationId, text: parsed.text },
              })
            );
          }
        }

        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;

          const optimisticIdx = findMatchingOptimisticIndex(prev, payload, currentUserIdRef.current, parsed.text);

          if (optimisticIdx !== -1) {
            const updated = [...prev];
            const existingOpt = prev[optimisticIdx];
            updated[optimisticIdx] = {
              id: payload.id,
              conversationId: payload.conversationId,
              senderId: senderId || existingOpt.senderId || "unknown",
              text: parsed.text,
              isEdited: parsed.isEdited,
              createdAt: payload.createdAt || existingOpt.createdAt || new Date().toISOString(),
              mediaUrl: payload.mediaUrl || existingOpt.mediaUrl,
              mediaType: payload.mediaType || existingOpt.mediaType,
              fileName: existingOpt.fileName ?? null,
              fileSize: existingOpt.fileSize ?? null,
              disappearAfterSeconds: payload.disappearAfterSeconds ?? existingOpt.disappearAfterSeconds,
              receipts: mergeBufferedReceipts(payload.id, payload.receipts || [], existingOpt.receipts),
              reactions: payload.reactions || existingOpt.reactions || [],
              replyToId: payload.replyToId ?? existingOpt.replyToId,
              replyTo: resolvedReplyTo || existingOpt.replyTo,
            };
            return updated;
          }

          return [
            ...prev,
            {
              id: payload.id || Date.now().toString(),
              conversationId: payload.conversationId,
              senderId: senderId || "unknown",
              text: parsed.text,
              isEdited: parsed.isEdited,
              createdAt: payload.createdAt || new Date().toISOString(),
              mediaUrl: payload.mediaUrl,
              mediaType: payload.mediaType,
              disappearAfterSeconds: payload.disappearAfterSeconds,
              receipts: mergeBufferedReceipts(payload.id, payload.receipts || []),
              reactions: payload.reactions || [],
              replyToId: payload.replyToId ?? null,
              replyTo: resolvedReplyTo,
            },
          ];
        });
      } else if (payload.ciphertext && looksLikeCiphertext(payload.ciphertext)) {
        // Defensive safety: Message looks like ciphertext but did not meet standard Signal conditions
        console.warn("[Socket] Received unclassified ciphertext message. Displaying waiting placeholder.");
        const fallbackSenderId = senderId || "unknown";
        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;
          return [
            ...prev,
            {
              id: payload.id || Date.now().toString(),
              conversationId: payload.conversationId,
              senderId: fallbackSenderId,
              text: "⏳ Waiting for this message. This may take a while.",
              isEdited: false,
              isDecryptionPending: true,
              rawCiphertext: payload.ciphertext,
              rawNonce: payload.nonce,
              rawMessageType: payload.messageType ?? null,
              rawEncryptedKeys: payload.encryptedKeys ?? null,
              recipientRegistrationId: payload.recipientRegistrationId,
              senderRegistrationId: payload.senderRegistrationId,
              createdAt: payload.createdAt || new Date().toISOString(),
              mediaUrl: payload.mediaUrl,
              mediaType: payload.mediaType,
              disappearAfterSeconds: payload.disappearAfterSeconds,
              receipts: payload.receipts || [],
              reactions: payload.reactions || [],
              replyToId: payload.replyToId ?? null,
              replyTo: null,
            },
          ];
        });
        if (payload.id && fallbackSenderId !== currentUserIdRef.current) {
          requestRetryForMessage(payload.id, payload.conversationId);
        }
      } else if (payload.mediaType || payload.mediaUrl) {
        // Media-only messages (no text)
        const resolvedReplyTo = await resolveQuotedMessage(
          payload.replyTo,
          currentUserIdRef.current,
          privKey,
          allPeerKeys,
          myPublicKeyRef.current,
          isBiz
        );
        setMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;
          if (incomingCallId && prev.some((m) => extractCallLogId(m) === incomingCallId)) {
            return prev;
          }

          const optimisticIdx = findMatchingOptimisticIndex(prev, payload, currentUserIdRef.current);

          const newMsg = {
            id: payload.id || Date.now().toString(),
            conversationId: payload.conversationId,
            senderId: payload.senderId || payload.sender?.id || "unknown",
            text: "",
            createdAt: payload.createdAt || new Date().toISOString(),
            mediaUrl: payload.mediaUrl,
            mediaType: payload.mediaType || "document",
            disappearAfterSeconds: payload.disappearAfterSeconds,
            receipts: mergeBufferedReceipts(payload.id, payload.receipts || []),
            reactions: payload.reactions || [],
            replyToId: payload.replyToId ?? null,
            replyTo: resolvedReplyTo,
          };

          if (optimisticIdx !== -1) {
            const updated = [...prev];
            const existingOpt = prev[optimisticIdx];
            updated[optimisticIdx] = {
              ...newMsg,
              fileName: existingOpt?.fileName ?? null,
              fileSize: existingOpt?.fileSize ?? null,
            };
            return updated;
          }

          return [...prev, newMsg];
        });
      }
      
      const msgConvId = payload.conversationId || conversationId;
      // Proactively mark message as delivered whenever received from another participant
      if (senderId !== currentUserIdRef.current && payload.id) {
        socket.emit("chat:mark_delivered", {
          conversationId: msgConvId,
          messageId: payload.id,
        });
      }

      // If receiver is actively in the chat and tab is visible, mark conversation as seen immediately
      if (senderId !== currentUserIdRef.current && typeof document !== 'undefined' && document.visibilityState !== 'hidden') {
        socket.emit("chat:mark_conversation_seen", {
          conversationId: msgConvId,
        });
      }
    };

    const handleChatError = (err: any) => {
      console.error("ðŸš¨ [Socket] Chat Error:", err);
      // Remove optimistic messages on error
      setMessages((prev) => prev.filter((m) => !m.id.startsWith("optimistic-")));
      
      const errorMessage = err?.message || "Failed to send message.";

      if (err?.code === 'STALE_KEY') {
        const latestKey = err?.context?.latestPublicKey;
        const latestRegId = err?.context?.latestRegistrationId;
        if (latestKey) {
          recipientPublicKeyRef.current = latestKey;
          setRecipientPublicKey(latestKey);
          console.log("ðŸ”„ [Socket] Updated recipient key from STALE_KEY event:", latestKey);
        }
        if (latestRegId) {
          recipientRegistrationIdRef.current = latestRegId;
          console.log("ðŸ”„ [Socket] Updated recipient registrationId from STALE_KEY event:", latestRegId);
        }
        // Purge any cached peer keys from session storage
        if (activePeerIdRef.current) {
          try {
            sessionStorage.removeItem(`peer_bundle_${activePeerIdRef.current}`);
            sessionStorage.removeItem(`peer_keys_${activePeerIdRef.current}`);
          } catch {}
        }
        toast.error("Recipient's security key has changed. Peer keys updated, please retry.");
        return;
      }

      // Special friendly message for block
      if (err?.code === 'SEND_FAILED' && errorMessage.toLowerCase().includes('block')) {
        toast.error("Message not sent. You cannot reply to this conversation.");
      } else {
        toast.error(errorMessage);
      }
    };

    const handlePeerKeyUpdated = async (payload: {
      userId: string;
      deviceId: string;
      registrationId?: string;
      publicKey?: string;
      type?: "identity" | "prekeys";
    }) => {
      if (!payload || payload.type === "prekeys" || !payload.publicKey) return;
      const nextPublicKey = payload.publicKey;
      if (activePeerIdRef.current === payload.userId) {
        const previousKey = recipientPublicKeyRef.current;
        if (previousKey && previousKey === nextPublicKey) {
          return;
        }
        recipientPublicKeyRef.current = nextPublicKey;
        setRecipientPublicKey(nextPublicKey);
        if (payload.registrationId) {
          recipientRegistrationIdRef.current = payload.registrationId;
        }

        // Purge any cached peer bundle/keys from session storage
        try {
          sessionStorage.removeItem(`peer_bundle_${payload.userId}`);
          sessionStorage.removeItem(`peer_keys_${payload.userId}`);
        } catch {}

        // If the public key rotated/changed, alert user of safety number update
        if (previousKey && previousKey !== payload.publicKey) {
          setMessages((prev) => {
            const alreadyHasNotice = prev.some(
              (m) => m.isSystem && m.systemType === "SAFETY_NUMBER_CHANGED"
            );
            if (alreadyHasNotice) return prev;
            return [
              ...prev,
              {
                id: `sec-notice-${Date.now()}`,
                text: "Your safety number with this contact has changed. This could mean they reinstalled the app or changed devices. Tap to verify.",
                senderId: "system",
                recipientId: currentUserId,
                conversationId,
                createdAt: new Date().toISOString(),
                isSystem: true,
                systemType: "SAFETY_NUMBER_CHANGED",
              },
            ];
          });
        }

        // Re-attempt decryption for any pending messages in this chat with the new key
        const privKey = myPrivateKeyRef.current;
        if (privKey && payload.publicKey) {
          setMessages((prev) => {
            const pendingMsgs = prev.filter(
              (m) => m.isDecryptionPending && m.rawCiphertext && m.rawNonce
            );
            if (pendingMsgs.length === 0) return prev;

            void (async () => {
              const decryptedMap = new Map<string, string>();
              for (const m of pendingMsgs) {
                try {
                  const dec = await decryptMessage(
                    m.rawCiphertext!,
                    m.rawNonce!,
                    nextPublicKey,
                    privKey
                  );
                  if (dec) {
                    decryptedMap.set(m.id, parseEditedText(dec).text);
                  }
                } catch {
                  /* still unable to decrypt */
                }
              }

              if (decryptedMap.size > 0) {
                setMessages((curr) =>
                  curr.map((m) => {
                    const newText = decryptedMap.get(m.id);
                    if (newText) {
                      return {
                        ...m,
                        text: newText,
                        isDecryptionPending: false,
                      };
                    }
                    return m;
                  })
                );
              }
            })();

            return prev;
          });
        }

        // ── Auto-flush pending E2EE outbox messages for this peer ────────────
        const pendingOutbox = e2eeOutboxService.getPendingForPeer(payload.userId);
        if (pendingOutbox.length > 0) {
          console.log(`⚡ [useChat] Peer key received for ${payload.userId}. Auto-flushing ${pendingOutbox.length} outbox message(s).`);
          void (async () => {
            for (const item of pendingOutbox) {
              await executeEncryptAndSendRef.current?.(
                item.optimisticId,
                item.text || "",
                item.mediaUrl || undefined,
                item.mediaType,
                item.replyToId,
                payload.userId
              );
            }
          })();
        }
      }
    };

    // â”€â”€ e2ee:process_retry (Sender-Side Auto-Re-encryption) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const handleProcessRetry = async (payload: {
      retryId: string;
      messageId: string;
      conversationId: string;
      receiverId: string;
      receiverDeviceId?: string | null;
      receiverRegistrationId?: string | null;
      receiverPublicKey: string;
    }) => {
      console.log("ðŸ”„ [E2EE] Received process_retry request:", payload);
      const privKey = myPrivateKeyRef.current;
      if (!privKey) return;

      // 1. Locate message plaintext (cache first, then message history state, then IndexedDB, then recent sent buffer)
      let plaintext = sentPlaintextCacheRef.current.get(payload.messageId);
      if (!plaintext) {
        const found = messagesRef.current.find((m) => m.id === payload.messageId);
        if (
          found?.text &&
          found.text !== "â³ Waiting for this message. This may take a while." &&
          !found.isDecryptionPending
        ) {
          plaintext = found.text;
        }
      }

      if (!plaintext) {
        const cached = await getDecryptedMessage(currentUserIdRef.current, payload.messageId);
        if (cached && isValidPlaintext(cached)) {
          plaintext = cached;
        }
      }

      if (!plaintext && recentSentPlaintextsRef.current.length > 0) {
        const recent = recentSentPlaintextsRef.current[recentSentPlaintextsRef.current.length - 1];
        if (recent?.text) {
          plaintext = recent.text;
        }
      }

      if (!plaintext) {
        console.warn("âš ï¸ [E2EE] Plaintext not available for retry message:", payload.messageId);
        return;
      }

      const currentUserId = currentUserIdRef.current;
      const myRegId =
        localStorage.getItem("registrationId") ||
        localStorage.getItem(`calls_registration_id_${currentUserId}`) ||
        null;

      // Check if original message was a Signal Protocol (libsignal) message
      const originalMsg = messagesRef.current.find((m) => m.id === payload.messageId);
      const wasLibsignal =
        (originalMsg?.rawMessageType === 3 || originalMsg?.rawMessageType === 2) ||
        (originalMsg?.rawEncryptedKeys as any)?.protocol === 'libsignal';

      if (wasLibsignal && currentUserId && payload.receiverId) {
        // â”€â”€ Signal Protocol Path: Purge session and re-send as fresh PreKeySignalMessage â”€â”€
        // The receiver's session is broken. We must establish a brand-new session
        // (type 3) by fetching the receiver's fresh pre-key bundle.
        try {
          console.log("ðŸ”‘ [E2EE] libsignal retry: purging session and re-establishing with fresh bundle");

          // 1. Purge stale sender session for this receiver
          const store = getSignalProtocolStore(currentUserId);
          await store.removeSession(createSignalAddress(payload.receiverId, 1).toString());

          // 2. Fetch fresh pre-key bundle from server
          const bundleRes = await chatService.fetchPreKeyBundle(payload.receiverId);
          const bundle = bundleRes?.data;
          if (!bundle?.identityKey || !bundle?.signedPreKey?.publicKey) {
            throw new Error("Receiver has no pre-key bundle â€” cannot re-establish session");
          }

          // 3. Build new session (type 3 PreKeySignalMessage will be produced on first encrypt)
          await buildSessionFromBundle(currentUserId, payload.receiverId, bundle, 1);

          // 4. Re-encrypt as type-3 PreKeySignalMessage
          const signalEnc = await encrypt1to1Message(currentUserId, payload.receiverId, plaintext, 1);
          const activeMyPub = myPublicKeyRef.current || myPublicKey;

          // 5. Send via socket as a fresh message update (re-uses the same messageId via retry_fulfill
          //    but with a Signal-compatible payload embedded in encryptedKeys)
          socket.emit("e2ee:retry_fulfill", {
            retryId: payload.retryId,
            messageId: payload.messageId,
            conversationId: payload.conversationId,
            recipientId: payload.receiverId,
            encryptedKeys: {
              protocol: 'libsignal',
              ciphertext: signalEnc.ciphertext,
              messageType: signalEnc.messageType,
              senderPublicKey: activeMyPub || null,
              recipientRegistrationId: payload.receiverRegistrationId,
            },
            senderRegistrationId: myRegId,
          });

          console.log("âœ… [E2EE] libsignal retry fulfilled with fresh type-3 PreKeySignalMessage");
        } catch (signalRetryErr) {
          console.error("âŒ [E2EE] libsignal retry failed, falling back to pairwise:", signalRetryErr);
          // Fallback to pairwise ECDH
          try {
            const encrypted = await encryptMessage(plaintext, payload.receiverPublicKey, privKey);
            const activeMyPubForRetry = myPublicKeyRef.current || myPublicKey;
            socket.emit("e2ee:retry_fulfill", {
              retryId: payload.retryId,
              messageId: payload.messageId,
              conversationId: payload.conversationId,
              recipientId: payload.receiverId,
              encryptedKeys: {
                ciphertext: encrypted.ciphertext,
                nonce: encrypted.nonce,
                recipientRegistrationId: payload.receiverRegistrationId,
                senderPublicKey: activeMyPubForRetry || null,
              },
              senderRegistrationId: myRegId,
            });
          } catch (fbErr) {
            console.error("âŒ [E2EE] Pairwise fallback also failed:", fbErr);
          }
        }
        return;
      }

      // â”€â”€ Pairwise / X3DH Path â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      try {
        // Re-encrypt with receiver's authenticated public key
        const encrypted = await encryptMessage(plaintext, payload.receiverPublicKey, privKey);

        // Fulfill retry silently
        const activeMyPubForRetry = myPublicKeyRef.current || myPublicKey;
        socket.emit("e2ee:retry_fulfill", {
          retryId: payload.retryId,
          messageId: payload.messageId,
          conversationId: payload.conversationId,
          recipientId: payload.receiverId,
          encryptedKeys: {
            ciphertext: encrypted.ciphertext,
            nonce: encrypted.nonce,
            recipientRegistrationId: payload.receiverRegistrationId,
            senderPublicKey: activeMyPubForRetry || null,
          },
          senderRegistrationId: myRegId,
        });

        console.log("âœ… [E2EE] Fulfilled retry silently for message:", payload.messageId);
      } catch (err) {
        console.error("âŒ [E2EE] Failed to fulfill retry:", err);
      }
    };

    // â”€â”€ e2ee:retry_fulfill (Receiver-Side Live Recovery) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const handleRetryFulfill = async (payload: {
      retryId: string;
      messageId: string;
      conversationId: string;
      senderId: string;
      encryptedKeys: {
        ciphertext?: string;
        nonce?: string;
        messageType?: number;
        protocol?: string;
        recipientRegistrationId?: string;
        senderPublicKey?: string;
      };
      senderRegistrationId?: string;
    }) => {
      console.log("âœ… [E2EE] Received retry_fulfill for message:", payload.messageId);
      if (!allConvIdsRef.current.has(payload.conversationId)) return;

      const privKey = myPrivateKeyRef.current;
      if (!privKey) return;

      const currentUserId = currentUserIdRef.current;
      const { ciphertext, nonce, messageType, protocol } = payload.encryptedKeys || {};
      if (!ciphertext) return;

      let decryptedText = "";

      // â”€â”€ Signal Protocol (libsignal) Retry Path â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      // If this retry was fulfilled using Signal Protocol, decrypt with Signal.
      if (protocol === 'libsignal' || messageType === 3 || messageType === 2) {
        if (currentUserId && payload.senderId) {
          try {
            const dec = await decrypt1to1Message(
              currentUserId,
              payload.senderId,
              ciphertext,
              messageType ?? 3,
              1
            );
            if (dec) {
              decryptedText = parseEditedText(dec).text;
              console.log("ðŸŽ‰ [E2EE] Signal retry_fulfill decrypted successfully");
            }
          } catch (signalFulfillErr) {
            console.warn("[E2EE] Signal retry_fulfill decryption failed:", signalFulfillErr);
          }
        }
      }

      // â”€â”€ Pairwise ECDH / X3DH Retry Path â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      if (!decryptedText && nonce) {
        // Priority: 1) embedded senderPublicKey (exact key used at re-encrypt time)
        //           2) cached recipientPublicKey
        //           3) all keys from live API fetch
        let senderKeys: string[] = [];

        const embeddedKey = payload.encryptedKeys?.senderPublicKey;
        if (embeddedKey && typeof embeddedKey === 'string') {
          senderKeys.push(embeddedKey);
        }

        if (recipientPublicKeyRef.current && !senderKeys.includes(recipientPublicKeyRef.current)) {
          senderKeys.push(recipientPublicKeyRef.current);
        }

        if (senderKeys.length === 0 && payload.senderId) {
          try {
            const res = await chatService.fetchRecipientKey(payload.senderId);
            if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
              const fetched = res.data.map((d: { publicKey: string }) => d.publicKey);
              for (const k of fetched) {
                if (!senderKeys.includes(k)) senderKeys.push(k);
              }
            } else if (res?.success && res?.data?.publicKey) {
              if (!senderKeys.includes(res.data.publicKey)) senderKeys.push(res.data.publicKey);
            }
          } catch {
            /* use available keys */
          }
        }

        for (const k of senderKeys) {
          try {
            const dec = await decryptMessage(ciphertext, nonce, k, privKey);
            if (dec) {
              decryptedText = parseEditedText(dec).text;
              break;
            }
          } catch {
            console.debug('[E2EE] retry_fulfill: key candidate failed:', k.slice(0, 8) + 'â€¦');
          }
        }
      }

      if (decryptedText) {
        console.log("ðŸŽ‰ [E2EE] Live bubble recovered for message:", payload.messageId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id === payload.messageId) {
              return {
                ...m,
                text: decryptedText,
                isDecryptionPending: false,
                rawCiphertext: ciphertext,
                rawNonce: nonce ?? null,
              };
            }
            return m;
          })
        );
      }
    };

    const handleMessageEdited = async (payload: any) => {
      if (!allConvIdsRef.current.has(payload.conversationId)) return;
      const privKey = myPrivateKeyRef.current;
      const isBiz = isBizChatRef.current;
      const peerId = activePeerIdRef.current || (payload.senderId !== currentUserIdRef.current ? payload.senderId : "");
      const noPeer = !peerId;
      let text = payload.ciphertext || "";
      let decrypted = false;

      if (!isBiz && !noPeer && payload.ciphertext && payload.nonce && privKey) {
        const keyCandidates: string[] = [];
        if (recipientPublicKeyRef.current) keyCandidates.push(recipientPublicKeyRef.current);
        if (myPublicKeyRef.current && !keyCandidates.includes(myPublicKeyRef.current)) {
          keyCandidates.push(myPublicKeyRef.current);
        }

        for (const k of keyCandidates) {
          try {
            text = await decryptMessage(payload.ciphertext, payload.nonce, k, privKey);
            decrypted = true;
            break;
          } catch {}
        }

        // On-demand key fetch fallback if cached peer key was absent or rotated
        if (!decrypted && peerId) {
          try {
            const res = await chatService.fetchRecipientKey(peerId);
            const fetchedKeys: string[] = Array.isArray(res?.data)
              ? res.data.map((d: { publicKey: string }) => d.publicKey).filter(Boolean)
              : res?.data?.publicKey
              ? [res.data.publicKey]
              : [];
            for (const k of fetchedKeys) {
              if (keyCandidates.includes(k)) continue;
              try {
                text = await decryptMessage(payload.ciphertext, payload.nonce, k, privKey);
                decrypted = true;
                break;
              } catch {}
            }
          } catch {}
        }
      } else if (!payload.nonce && payload.ciphertext) {
        decrypted = true;
      }

      const parsed = parseEditedText(text);
      const finalText = parsed.text;
      const myUid = currentUserIdRef.current;

      // Persist updated edited plaintext to memory & IndexedDB so reload never reverts
      if (decrypted && finalText && isValidPlaintext(finalText) && myUid) {
        if (payload.id) {
          sentPlaintextCacheRef.current.set(payload.id, finalText);
          void storeDecryptedMessage(myUid, payload.id, finalText);
        }
        if (payload.nonce) {
          sentPlaintextCacheRef.current.set(payload.nonce, finalText);
          void storeDecryptedMessage(myUid, `nonce_${payload.nonce}`, finalText);
        }
        if (payload.ciphertext) {
          sentPlaintextCacheRef.current.set(payload.ciphertext, finalText);
          void storeDecryptedMessage(myUid, payload.ciphertext, finalText);
          void storeDecryptedMessage(myUid, `cipher_${payload.ciphertext}`, finalText);
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.id
            ? {
                ...m,
                text: decrypted ? finalText : m.text,
                isEdited: true,
                rawCiphertext: payload.ciphertext ?? m.rawCiphertext,
                rawNonce: payload.nonce ?? m.rawNonce,
              }
            : m
        )
      );
    };

    const handleMessageUnsent = (payload: any) => {
      if (!allConvIdsRef.current.has(payload.conversationId)) return;
      const targetId = payload.messageId || payload.id;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetId
            ? { ...m, isDeleted: true, text: "", mediaUrl: undefined, mediaType: undefined }
            : m
        )
      );
    };

    const handleStatusUpdate = (payload: any) => {
      if (!allConvIdsRef.current.has(payload.conversationId)) return;
      
      const newDeliveredAt =
        payload.status === 'DELIVERED'
          ? payload.timestamp
          : payload.status === 'SEEN' && payload.deliveredAt
          ? payload.deliveredAt
          : payload.status === 'SEEN'
          ? payload.timestamp
          : null;

      const newSeenAt = payload.status === 'SEEN' ? payload.timestamp : null;

      // Buffer in pendingReceiptsRef in case this status update arrived before
      // the message finished async decryption/optimistic replacement
      const currentPending = pendingReceiptsRef.current.get(payload.messageId) || [];
      const pIdx = currentPending.findIndex((r) => r.userId === payload.userId);
      if (pIdx !== -1) {
        currentPending[pIdx] = {
          ...currentPending[pIdx],
          deliveredAt: newDeliveredAt ?? currentPending[pIdx].deliveredAt,
          seenAt: newSeenAt ?? currentPending[pIdx].seenAt,
        };
      } else {
        currentPending.push({
          id: Math.random().toString(),
          userId: payload.userId,
          deliveredAt: newDeliveredAt,
          seenAt: newSeenAt,
        });
      }
      pendingReceiptsRef.current.set(payload.messageId, currentPending);

      setMessages((prev) => {
        let matched = false;
        const next = prev.map((msg) => {
          if (msg.id === payload.messageId) {
            matched = true;
            const receipts = [...(msg.receipts || [])];
            const existingIdx = receipts.findIndex((r) => r.userId === payload.userId);
            
            if (existingIdx !== -1) {
              const existing = receipts[existingIdx];
              receipts[existingIdx] = {
                ...existing,
                deliveredAt: newDeliveredAt ?? existing.deliveredAt,
                seenAt: newSeenAt ?? existing.seenAt,
              };
            } else {
              receipts.push({
                id: Math.random().toString(),
                userId: payload.userId,
                deliveredAt: newDeliveredAt,
                seenAt: newSeenAt,
              });
            }
            
            return { ...msg, receipts };
          }
          return msg;
        });

        // If not matched by real server ID (message is still an optimistic placeholder),
        // update the oldest pending optimistic message (FIFO) so checkmarks stay aligned
        if (!matched) {
          const optIdx = next.findIndex(
            (m) => m.id.startsWith("optimistic-") && m.senderId === currentUserIdRef.current
          );
          if (optIdx !== -1) {
            const optMsg = next[optIdx];
            const receipts = [...(optMsg.receipts || [])];
            const existingIdx = receipts.findIndex((r) => r.userId === payload.userId);
            if (existingIdx !== -1) {
              receipts[existingIdx] = {
                ...receipts[existingIdx],
                deliveredAt: newDeliveredAt ?? receipts[existingIdx].deliveredAt,
                seenAt: newSeenAt ?? receipts[existingIdx].seenAt,
              };
            } else {
              receipts.push({
                id: Math.random().toString(),
                userId: payload.userId,
                deliveredAt: newDeliveredAt,
                seenAt: newSeenAt,
              });
            }
            next[optIdx] = { ...optMsg, receipts };
          }
        }

        return next;
      });
    };

    const handleConversationStatusUpdate = (payload: any) => {
      if (!allConvIdsRef.current.has(payload.conversationId)) return;
      if (payload.status !== 'SEEN') return;

      // Build a map of messageId -> { seenAt, deliveredAt } from the receipt list
      // and buffer every SEEN receipt in pendingReceiptsRef in case it arrived before
      // the sender's optimistic message was replaced with the real server messageId.
      const receiptList = Array.isArray(payload.receipts) ? payload.receipts : [];
      const updatedReceiptsMap = new Map(
        receiptList.map((r: any) => [r.messageId, r])
      );

      for (const r of receiptList) {
        if (!r?.messageId) continue;
        const seenAtStr = r.timestamp;
        const deliveredAtStr = r.deliveredAt ?? seenAtStr;
        const currentPending = pendingReceiptsRef.current.get(r.messageId) || [];
        const pIdx = currentPending.findIndex((x) => x.userId === payload.userId);
        if (pIdx !== -1) {
          currentPending[pIdx] = {
            ...currentPending[pIdx],
            deliveredAt: deliveredAtStr ?? currentPending[pIdx].deliveredAt,
            seenAt: seenAtStr ?? currentPending[pIdx].seenAt,
          };
        } else {
          currentPending.push({
            id: Math.random().toString(),
            userId: payload.userId,
            deliveredAt: deliveredAtStr,
            seenAt: seenAtStr,
          });
        }
        pendingReceiptsRef.current.set(r.messageId, currentPending);
      }

      setMessages((prev) => prev.map((msg) => {
        const receiptData = updatedReceiptsMap.get(msg.id) as any;
        if (receiptData) {
          const seenAtStr = receiptData.timestamp;
          const deliveredAtStr = receiptData.deliveredAt ?? null;
          const receipts = [...(msg.receipts || [])];
          const existingIdx = receipts.findIndex((r) => r.userId === payload.userId);
          
          if (existingIdx !== -1) {
            const existing = receipts[existingIdx];
            receipts[existingIdx] = {
              ...existing,
              // Preserve existing deliveredAt if backend didn't send one (never overwrite with null)
              deliveredAt: deliveredAtStr ?? existing.deliveredAt,
              seenAt: seenAtStr,
            };
          } else {
            receipts.push({
              id: Math.random().toString(),
              userId: payload.userId,
              // seen implies delivered â€” use backend value or fall back to seenAt timestamp
              deliveredAt: deliveredAtStr ?? seenAtStr,
              seenAt: seenAtStr,
            });
          }
          return { ...msg, receipts };
        }
        return msg;
      }));
    };



    const handleRetryExpired = (payload: {
      messageId: string;
      conversationId: string;
      retryId: string;
    }) => {
      console.warn("âŒ› [Socket] Received e2ee:retry_expired:", payload);
      if (allConvIdsRef.current.has(payload.conversationId)) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  isDecryptionPending: false,
                  isRetryExpired: true,
                  text: "ðŸ”’ Message unavailable. Decryption timed out.",
                }
              : m
          )
        );
      }
    };

    const handleManualResendInitiated = (payload: {
      messageId: string;
      conversationId: string;
      retryId: string;
      isSenderOnline: boolean;
    }) => {
      console.log("ðŸ”„ [Socket] Received e2ee:manual_resend_initiated:", payload);
      if (allConvIdsRef.current.has(payload.conversationId)) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  isDecryptionPending: true,
                  isRetryExpired: false,
                  text: "â³ Waiting for this message. This may take a while.",
                }
              : m
          )
        );
        if (!payload.isSenderOnline) {
          toast.info("Resend requested. Waiting for sender to reconnect.");
        } else {
          toast.success("Resend request delivered to sender.");
        }
      }
    };

    socket.on("chat:receive_message", handleReceiveMessage);
    socket.on("NEW_MESSAGE", handleReceiveMessage);
    // Internal replay channel: the drain effect emits this locally when the
    // private key becomes available, replaying queued pre-key messages.
    socket.on("__e2ee_internal_replay__", handleReceiveMessage);
    socket.on("chat:message_edited", handleMessageEdited);
    socket.on("chat:message_unsent", handleMessageUnsent);
    socket.on("chat:message_status_update", handleStatusUpdate);
    socket.on("chat:conversation_status_update", handleConversationStatusUpdate);
    socket.on("chat:error", handleChatError);
    socket.on("e2ee:peer_key_updated", handlePeerKeyUpdated);
    socket.on("e2ee:process_retry", handleProcessRetry);
    socket.on("e2ee:retry_fulfill", handleRetryFulfill);
    socket.on("e2ee:retry_expired", handleRetryExpired);
    socket.on("e2ee:manual_resend_initiated", handleManualResendInitiated);

    const handleWindowPeerKeyUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent).detail;
      if (detail) {
        handlePeerKeyUpdated(detail);
      }
    };
    window.addEventListener("e2ee:peer_key_updated", handleWindowPeerKeyUpdated);

    const handleOutboxStatusChanged = (e: Event) => {
      const customEvent = e as CustomEvent;
      const detail = customEvent.detail;
      if (!detail || !detail.optimisticId) return;

      if (!detail.conversationId || detail.conversationId === conversationId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === detail.optimisticId ? { ...m, status: detail.status } : m
          )
        );
      }
    };
    window.addEventListener("e2ee:outbox_status_changed", handleOutboxStatusChanged);

    return () => {
      socket.off("chat:receive_message", handleReceiveMessage);
      socket.off("NEW_MESSAGE", handleReceiveMessage);
      socket.off("__e2ee_internal_replay__", handleReceiveMessage);
      socket.off("chat:message_edited", handleMessageEdited);
      socket.off("chat:message_unsent", handleMessageUnsent);
      socket.off("chat:message_status_update", handleStatusUpdate);
      socket.off("chat:conversation_status_update", handleConversationStatusUpdate);
      socket.off("chat:error", handleChatError);
      socket.off("e2ee:peer_key_updated", handlePeerKeyUpdated);
      socket.off("e2ee:process_retry", handleProcessRetry);
      socket.off("e2ee:retry_fulfill", handleRetryFulfill);
      socket.off("e2ee:retry_expired", handleRetryExpired);
      socket.off("e2ee:manual_resend_initiated", handleManualResendInitiated);
      window.removeEventListener("e2ee:peer_key_updated", handleWindowPeerKeyUpdated);
      window.removeEventListener("e2ee:outbox_status_changed", handleOutboxStatusChanged);
    };
  }, [socket, isConnected, conversationId]);

  // ── Hydrate pending outbox messages for this conversation ───────────────────
  useEffect(() => {
    if (!conversationId) return;
    const pending = e2eeOutboxService.getPendingForConversation(conversationId);
    if (pending.length > 0) {
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const missing = pending
          .filter((p) => !existingIds.has(p.optimisticId))
          .map(
            (p) =>
              ({
                id: p.optimisticId,
                conversationId: p.conversationId,
                senderId: currentUserIdRef.current || currentUserId,
                text: p.text || "",
                createdAt: new Date(p.queuedAt).toISOString(),
                mediaUrl: p.mediaUrl || undefined,
                mediaType: p.mediaType,
                replyToId: p.replyToId,
                status: p.status,
                reactions: [],
              } as ChatMessage)
          );
        return missing.length > 0 ? [...prev, ...missing] : prev;
      });
    }
  }, [conversationId, currentUserId]);

  // â”€â”€ Mark Messages as Seen â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  useEffect(() => {
    if (!socket || !isConnected || !conversationId || !messages.length) return;

    const currentUser = currentUserIdRef.current;
    
    const checkAndMarkSeen = () => {
      // Mark as seen if page is not hidden
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }

      // Collect the exact conversationIds that have visible unread peer messages
      const unreadConvIds = new Set<string>();
      for (const m of messages) {
        if (m.senderId === currentUser) continue;
        const myReceipt = m.receipts?.find((r) => r.userId === currentUser);
        if (!myReceipt?.seenAt) {
          unreadConvIds.add(m.conversationId || conversationId);
        }
      }

      if (unreadConvIds.size > 0) {
        const now = new Date().toISOString();
        let map: Record<string, string> = {};
        try {
          const raw = localStorage.getItem("lastReadMap") || "{}";
          map = JSON.parse(raw);
        } catch {}

        unreadConvIds.forEach((cid) => {
          socket.emit("chat:mark_conversation_seen", {
            conversationId: cid,
          });
          map[cid] = now;
          void chatService.markConversationAsRead(cid);
        });

        try {
          localStorage.setItem("lastReadMap", JSON.stringify(map));
        } catch {}
      }
    };

    // Check immediately and also with slight delay for render stability
    checkAndMarkSeen();
    const visibilityTimeout = setTimeout(checkAndMarkSeen, 300);

    // Also check when window regains focus, becomes visible, or receives user interaction
    window.addEventListener("focus", checkAndMarkSeen);
    window.addEventListener("click", checkAndMarkSeen);
    document.addEventListener("visibilitychange", checkAndMarkSeen);

    return () => {
      clearTimeout(visibilityTimeout);
      window.removeEventListener("focus", checkAndMarkSeen);
      window.removeEventListener("click", checkAndMarkSeen);
      document.removeEventListener("visibilitychange", checkAndMarkSeen);
    };
  }, [messages, socket, isConnected, conversationId]);


  // Note: Delivery catch-up on reconnect is handled server-side in socket.ts
  // (markPendingMessagesDeliveredForUser) which fires on every socket connection.
  // No client-side polling loop is needed here.

  // ── Execute Encrypt and Send ────────────────────────────────────────────────
  const executeEncryptAndSend = useCallback(
    async (
      optimisticId: string,
      text: string,
      mediaUrl?: string,
      mediaType?: string | null,
      replyToId?: string | null,
      customPeerId?: string
    ) => {
      if (!socket || !isConnected) {
        console.warn("[useChat] Socket not connected. Marking optimistic message as failed.");
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId
              ? {
                  ...m,
                  status: "FAILED",
                  uploadProgress: undefined,
                  uploadError: "Connection lost. Tap Retry to send.",
                }
              : m
          )
        );
        return;
      }

      try {
        const targetPeerId =
          customPeerId ||
          activePeerIdRef.current ||
          activePeerId ||
          (typeof window !== "undefined" && conversationId ? sessionStorage.getItem(`active_peer_${conversationId}`) : null) ||
          "";
        const isValidPeer = Boolean(targetPeerId && targetPeerId !== "null" && targetPeerId !== "undefined");
        const isPinEvent = Boolean(text && text.startsWith("__PIN_EVENT__:"));
        const effectiveSkipEncryption = !isValidPeer || isBizChatRef.current || isPinEvent;

        let ciphertext, nonce;
        let recipientRegId: string | null = null;
        let encryptedKeysPayload: any = undefined;
        let wireMsgType: number = 2;

        if (effectiveSkipEncryption) {
          // B2C, support ticket, or unencrypted chat / control events: send as plaintext with explicit wire markers
          ciphertext = text || null;
          nonce = null;
          wireMsgType = 0;
          encryptedKeysPayload = {
            protocol: 'plaintext',
            previewText: isPinEvent ? "📌 Pinned a message" : (text ? text.substring(0, 100) : null),
          };
        } else if (text) {
            const activeMyPriv = myPrivateKeyRef.current || myPrivateKey;
            const activeMyPub = myPublicKeyRef.current || myPublicKey;
            let signalDone = false;

            // 1. Primary: Official Signal Protocol (Double Ratchet + X3DH)
            try {
              const hasSession = await hasActiveSignalSession(currentUserId, targetPeerId, 1);
              if (!hasSession) {
                const bundleRes = await chatService.fetchPreKeyBundle(targetPeerId);
                const bundle = bundleRes?.data;
                if (bundle?.identityKey && bundle?.signedPreKey?.publicKey) {
                  await buildSessionFromBundle(currentUserId, targetPeerId, bundle, 1);
                }
              }

              let signalEnc: any;
              try {
                signalEnc = await encrypt1to1Message(currentUserId, targetPeerId, text, 1);
              } catch (encErr) {
                console.warn('[useChat] Initial encrypt1to1Message failed, re-establishing session:', encErr);
                const store = getSignalProtocolStore(currentUserId);
                await store.removeSession(createSignalAddress(targetPeerId, 1).toString());
                const bundleRes = await chatService.fetchPreKeyBundle(targetPeerId);
                const bundle = bundleRes?.data;
                if (bundle?.identityKey && bundle?.signedPreKey?.publicKey) {
                  await buildSessionFromBundle(currentUserId, targetPeerId, bundle, 1);
                  signalEnc = await encrypt1to1Message(currentUserId, targetPeerId, text, 1);
                } else {
                  throw encErr;
                }
              }

              ciphertext = signalEnc.ciphertext;
              nonce = null;
              wireMsgType = signalEnc.messageType; // 3 or 2
              recipientRegId = signalEnc.registrationId ? String(signalEnc.registrationId) : null;

              // Self-encrypt the plaintext so the sender can decrypt their own sent messages
              let selfEncryptedSessionKey = null;
              try {
                if (activeMyPub && activeMyPriv) {
                  const selfEnc = await encryptMessage(text, activeMyPub, activeMyPriv);
                  selfEncryptedSessionKey = {
                    ciphertext: selfEnc.ciphertext,
                    nonce: selfEnc.nonce,
                    type: 'plaintext',
                  };
                }
              } catch (selfEncErr) {
                console.warn("[useChat] Could not self-encrypt plaintext for Signal sender history:", selfEncErr);
              }

              encryptedKeysPayload = {
                protocol: 'libsignal',
                recipientRegistrationId: recipientRegId,
                senderPublicKey: activeMyPub || null,
                selfEncryptedSessionKey,
                previewText: text ? text.substring(0, 100) : null,
              };
              signalDone = true;
            } catch (signalErr) {
              console.warn('[useChat] Libsignal encryption failed, falling back to legacy paths:', signalErr);
            }

            if (!signalDone) {
              // 2. Fallback: Multi-Device Fan-Out (WhatsApp/Signal Parity across devices)
              let multiDeviceDone = false;
              try {
                const myDeviceId = localStorage.getItem("deviceId") || `web-${currentUserId}`;
                const myRegId = localStorage.getItem("registrationId") || null;
                const batchKeys = await chatService.fetchBatchKeys([targetPeerId, currentUserId]);
                const recipientDevices = (batchKeys[targetPeerId] || []).filter(
                  (d: any) => d.deviceId && d.publicKey
                );
                const myOtherDevices = (batchKeys[currentUserId] || []).filter(
                  (d: any) => d.deviceId && d.publicKey
                );

                if (recipientDevices.length > 0 && activeMyPriv) {
                  const matchedDevice = recipientRegistrationIdRef.current
                    ? recipientDevices.find((d: any) => d.registrationId === recipientRegistrationIdRef.current)
                    : null;
                  recipientRegId = matchedDevice?.registrationId || recipientRegistrationIdRef.current || recipientDevices[0]?.registrationId || null;
                  const multiEnc = await encryptMultiDeviceMessage(
                    text,
                    recipientDevices,
                    myOtherDevices,
                    activeMyPriv
                  );
                  ciphertext = multiEnc.ciphertext;
                  nonce = multiEnc.nonce;
                  wireMsgType = 2;
                  encryptedKeysPayload = {
                    protocol: "multi-device",
                    devices: multiEnc.devices,
                    senderPublicKey: activeMyPub || null,
                    recipientRegistrationId: recipientRegId,
                    senderRegistrationId: myRegId,
                  };
                  let selfEncryptedSessionKey = null;
                  try {
                    if (activeMyPub && activeMyPriv) {
                      const selfEnc = await encryptMessage(text, activeMyPub, activeMyPriv);
                      selfEncryptedSessionKey = {
                        ciphertext: selfEnc.ciphertext,
                        nonce: selfEnc.nonce,
                        type: 'plaintext',
                      };
                    }
                  } catch (selfEncErr) {
                    console.warn("[useChat] Could not self-encrypt plaintext for sender history recovery:", selfEncErr);
                  }
                  encryptedKeysPayload = {
                    ...encryptedKeysPayload,
                    selfEncryptedSessionKey,
                    previewText: text ? text.substring(0, 100) : null,
                  };

                  multiDeviceDone = true;
                  console.log(
                    `⚡ [useChat] Successfully initiated Multi-Device Fan-Out across ${Object.keys(multiEnc.devices).length} devices!`
                  );
                }
              } catch (multiDevErr) {
                console.warn("Multi-device fan-out attempt failed, falling back to X3DH:", multiDevErr);
              }

              // 3. Fallback to X3DH Pre-Key Bundle Handshake if multi-device not performed
              let x3dhDone = false;
              if (!multiDeviceDone) {
                try {
                  const bundleRes = await chatService.fetchPreKeyBundle(targetPeerId);
                  const bundle = bundleRes?.data;

                  if (bundle?.identityKey && bundle?.signedPreKey?.publicKey && activeMyPriv) {
                    const x3dh = await performX3DHInitiator(
                      activeMyPriv,
                      bundle.identityKey,
                      bundle.signedPreKey.publicKey,
                      bundle.oneTimePreKey ? bundle.oneTimePreKey.publicKey : null
                    );
                    const enc = await encryptWithSessionKey(text, x3dh.sessionKey);
                    ciphertext = enc.ciphertext;
                    nonce = enc.nonce;
                    recipientRegId = bundle.registrationId || null;
                    wireMsgType = 2;

                    let selfEncryptedSessionKey = null;
                    try {
                      if (activeMyPub && activeMyPriv) {
                        const sessionKeyB64 = bytesToBase64(x3dh.sessionKey);
                        const selfEnc = await encryptMessage(sessionKeyB64, activeMyPub, activeMyPriv);
                        selfEncryptedSessionKey = {
                          ciphertext: selfEnc.ciphertext,
                          nonce: selfEnc.nonce,
                        };
                      }
                    } catch (selfEncErr) {
                      console.warn("Could not self-encrypt session key for sender history recovery:", selfEncErr);
                    }

                    encryptedKeysPayload = {
                      protocol: "x3dh",
                      ephemeralPublicKey: x3dh.ephemeralPublicKey,
                      signedPreKeyId: bundle.signedPreKey.keyId,
                      oneTimePreKeyId: bundle.oneTimePreKey ? bundle.oneTimePreKey.keyId : null,
                      recipientRegistrationId: recipientRegId,
                      senderPublicKey: activeMyPub || null,
                      selfEncryptedSessionKey,
                      previewText: text ? text.substring(0, 100) : null,
                    };
                    x3dhDone = true;
                    console.log("⚡ [useChat] Successfully initiated X3DH ephemeral encryption!");
                  }
                } catch (x3dhErr) {
                  console.warn("X3DH handshake attempt failed, falling back to pairwise identity key:", x3dhErr);
                }
              }

              // 4. Fallback to pairwise Diffie-Hellman if X3DH not possible
              if (!multiDeviceDone && !x3dhDone) {
                let pubKeyToUse = recipientPublicKeyRef.current || recipientPublicKey;

                if (!pubKeyToUse && typeof window !== "undefined" && targetPeerId) {
                  pubKeyToUse = sessionStorage.getItem(`peer_key_${targetPeerId}`);
                }

                if (!pubKeyToUse && currentUserId && targetPeerId) {
                  try {
                    const store = getSignalProtocolStore(currentUserId);
                    const remoteAddress = createSignalAddress(targetPeerId, 1);
                    const storedIdentity = await store.loadIdentity(remoteAddress.toString());
                    if (storedIdentity) {
                      pubKeyToUse = bytesToBase64(new Uint8Array(storedIdentity));
                    }
                  } catch (storeErr) {
                    console.warn("[useChat] Could not load identity key from Signal store:", storeErr);
                  }
                }

                try {
                  const res = await chatService.fetchRecipientKey(targetPeerId);
                  if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
                    const newest = res.data[0];
                    pubKeyToUse = newest.publicKey;
                    recipientRegId = newest.registrationId || null;
                    recipientPublicKeyRef.current = newest.publicKey;
                    if (typeof window !== "undefined" && targetPeerId) {
                      sessionStorage.setItem(`peer_key_${targetPeerId}`, newest.publicKey);
                    }
                  } else if (res?.success && res?.data?.publicKey) {
                    pubKeyToUse = res.data.publicKey;
                    recipientRegId = res.data.registrationId || null;
                    recipientPublicKeyRef.current = res.data.publicKey;
                    if (typeof window !== "undefined" && targetPeerId) {
                      sessionStorage.setItem(`peer_key_${targetPeerId}`, res.data.publicKey);
                    }
                  }
                } catch (e) {
                  console.warn("Failed to fetch latest key before sending, using cached", e);
                }

                if (!pubKeyToUse) {
                  console.info("[useChat] No recipient public key available yet. Queuing message in E2EE outbox while peer wakes up.");
                  e2eeOutboxService.enqueue({
                    optimisticId,
                    conversationId,
                    peerId: targetPeerId,
                    text,
                    mediaUrl,
                    mediaType,
                    replyToId,
                  });
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === optimisticId
                        ? { ...m, status: "WAITING_FOR_PEER_KEY" }
                        : m
                    )
                  );
                  return;
                }

                const activeMyPriv = myPrivateKeyRef.current || myPrivateKey;
                const encrypted = await encryptMessage(text, pubKeyToUse, activeMyPriv!);
                ciphertext = encrypted.ciphertext;
                nonce = encrypted.nonce;
                wireMsgType = 1; // Plain pairwise wire type (not Signal Double Ratchet)

                let selfEncryptedSessionKey = null;
                try {
                  if (activeMyPub && activeMyPriv) {
                    const selfEnc = await encryptMessage(text, activeMyPub, activeMyPriv);
                    selfEncryptedSessionKey = {
                      ciphertext: selfEnc.ciphertext,
                      nonce: selfEnc.nonce,
                      type: 'plaintext',
                    };
                  }
                } catch (selfEncErr) {
                  console.warn("[useChat] Could not self-encrypt plaintext for pairwise history recovery:", selfEncErr);
                }

                encryptedKeysPayload = {
                  protocol: "pairwise",
                  recipientRegistrationId: recipientRegId,
                  senderPublicKey: (myPublicKeyRef.current || myPublicKey) || null,
                  selfEncryptedSessionKey,
                  previewText: text ? (text.startsWith("__PIN_EVENT__:") ? "📌 Pinned a message" : text.substring(0, 100)) : null,
                };
              }
            }
          }

        // Bind nonce/ciphertext to optimisticId for exact reconciliation on socket echo
        if (nonce) pendingOptimisticByKeyRef.current.set(nonce, optimisticId);
        if (ciphertext) pendingOptimisticByKeyRef.current.set(ciphertext, optimisticId);
        if (pendingOptimisticByKeyRef.current.size > 100) {
          const firstKey = pendingOptimisticByKeyRef.current.keys().next().value;
          if (firstKey) pendingOptimisticByKeyRef.current.delete(firstKey);
        }

        // Register ciphertext and nonce directly into sent message cache and ring buffer
        if (text) {
          if (nonce) {
            sentPlaintextCacheRef.current.set(nonce, text);
            void storeDecryptedMessage(currentUserId, `nonce_${nonce}`, text);
          }
          if (ciphertext) {
            sentPlaintextCacheRef.current.set(ciphertext, text);
            void storeDecryptedMessage(currentUserId, ciphertext, text);
            void storeDecryptedMessage(currentUserId, `cipher_${ciphertext}`, text);
          }
          sentPlaintextCacheRef.current.set(optimisticId, text);
          void storeDecryptedMessage(currentUserId, optimisticId, text);
          queueVaultSync(currentUserId);

          recentSentPlaintextsRef.current.push({ text, optimisticId, nonce, ciphertext, timestamp: Date.now() });
          if (recentSentPlaintextsRef.current.length > 30) {
            recentSentPlaintextsRef.current.shift();
          }
        }

        let previewText = null;
        if (text) {
          previewText = text.startsWith("__PIN_EVENT__:") ? "📌 Pinned a message" : text.substring(0, 100);
        }

        const payload = {
          conversationId,
          ciphertext: ciphertext || null,
          nonce: nonce || null,
          messageType: wireMsgType,
          mediaUrl: mediaUrl || null,
          mediaType: mediaType || null,
          previewText,
          replyToId,
          recipientRegistrationId: recipientRegId,
          encryptedKeys: encryptedKeysPayload,
        };
        socket.emit("chat:send_message", payload);

        // Success: remove from pending outbox and update message status to SENT
        e2eeOutboxService.remove(optimisticId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId ? { ...m, status: "SENT" } : m
          )
        );
      } catch (err: any) {
        console.error("Failed to encrypt and send message:", err);
        const errMsg =
          err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          (err?.response?.status === 413
            ? "File size exceeds server upload limit."
            : err?.message || "Failed to send message.");
        toast.error(errMsg);

        // If message was queued in outbox or is a media attachment, mark as FAILED instead of deleting
        const hasMediaAttachment = Boolean(mediaUrl);
        if (e2eeOutboxService.getMessage(optimisticId) || hasMediaAttachment) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === optimisticId
                ? { ...m, status: "FAILED", uploadProgress: undefined, uploadError: errMsg }
                : m
            )
          );
        } else {
          // Roll back optimistic update on unrecoverable failure
          setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
        }
      }
    },
    [socket, isConnected, conversationId, myPrivateKey, myPublicKey, recipientPublicKey, activePeerId, currentUserId]
  );

  useEffect(() => {
    executeEncryptAndSendRef.current = executeEncryptAndSend;
  }, [executeEncryptAndSend]);

  // ── Send Message ────────────────────────────────────────────────────────────
  const sendMessage = useCallback(
    async (
      text: string,
      currentUserId: string,
      file: File | null = null,
      skipEncryption: boolean = false,
      replyToMessage: QuotedMessage | null = null
    ) => {
      if (!socket || !isConnected || !conversationId) {
        console.error("Cannot send: missing socket or conversationId");
        return;
      }
      
      const isValidPeer = Boolean(activePeerId && activePeerId !== "null" && activePeerId !== "undefined");
      const effectiveSkipEncryption = skipEncryption || !isValidPeer || isBizChatRef.current;

      // If we are encrypting but missing our own keys, abort
      if (!effectiveSkipEncryption && !myPrivateKey) {
        console.error("Cannot encrypt send: missing myPrivateKey");
        toast.error("Security setup incomplete. Please refresh the page.");
        return;
      }

      // Optimistic local update with a unique monotonic temporary ID
      const optimisticId = `optimistic-${Date.now()}-${++optimisticSeqRef.current}`;
      const replyToId = replyToMessage?.id || null;
      if (text) {
        sentPlaintextCacheRef.current.set(optimisticId, text);
        void storeDecryptedMessage(currentUserId, optimisticId, text);
      }
      
      let optimisticMediaType: string | undefined = undefined;
      let optimisticMediaUrl: string | undefined = undefined;
      if (file) {
        optimisticMediaUrl = URL.createObjectURL(file);
        if (file.type.startsWith("image")) optimisticMediaType = "image";
        else if (file.type.startsWith("video")) optimisticMediaType = "video";
        else if (file.type.startsWith("audio")) optimisticMediaType = "audio";
        else optimisticMediaType = "document";
      } else if (text) {
        const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
        if (urlMatch && urlMatch[0]) {
          optimisticMediaUrl = urlMatch[0];
          optimisticMediaType = "link";
        }
      }

      const optimisticMsg: ChatMessage = {
        id: optimisticId,
        conversationId,
        senderId: currentUserId,
        text: text,
        createdAt: new Date().toISOString(),
        mediaUrl: optimisticMediaUrl,
        mediaType: optimisticMediaType,
        replyToId,
        replyTo: replyToMessage,
        reactions: [],
        status: "SENDING",
        uploadProgress: file ? 0 : undefined,
        uploadError: null,
        fileName: file?.name ?? null,
        fileSize: file?.size ?? null,
      };

      // Synchronously record optimistic message into messagesRef so immediate socket echoes match without waiting on React render cycles
      messagesRef.current = [...messagesRef.current, optimisticMsg];
      setMessages((prev) => [...prev, optimisticMsg]);

      let mediaUrl: string | undefined;
      let mediaType: string | undefined;
      
      if (file) {
        try {
          const uploadRes = await uploadMedia(conversationId, file, {
            onProgress: (pct) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === optimisticId ? { ...m, uploadProgress: pct } : m
                )
              );
            },
          });
          if (uploadRes.success && uploadRes.mediaUrl) {
            mediaUrl = uploadRes.mediaUrl;
            mediaType = uploadRes.mediaType;
            failedUploadFilesRef.current.delete(optimisticId);

            // Update optimistic message with real uploaded mediaUrl
            setMessages((prev) =>
              prev.map((m) =>
                m.id === optimisticId
                  ? { ...m, mediaUrl, mediaType, uploadProgress: 100, uploadError: null }
                  : m
              )
            );
          } else {
            const errMsg = uploadRes.error || "Upload failed. Tap Retry.";
            failedUploadFilesRef.current.set(optimisticId, {
              file,
              text,
              replyTo: replyToMessage,
              skipEncryption,
              currentUserId,
            });
            setMessages((prev) =>
              prev.map((m) =>
                m.id === optimisticId
                  ? { ...m, status: "FAILED", uploadProgress: undefined, uploadError: errMsg }
                  : m
              )
            );
            return;
          }
        } catch (uploadErr) {
          console.error("Failed to upload media:", uploadErr);
          const errMsg =
            uploadErr instanceof Error && uploadErr.message
              ? uploadErr.message
              : "Failed to upload file attachment.";
          failedUploadFilesRef.current.set(optimisticId, {
            file,
            text,
            replyTo: replyToMessage,
            skipEncryption,
            currentUserId,
          });
          setMessages((prev) =>
            prev.map((m) =>
              m.id === optimisticId
                ? { ...m, status: "FAILED", uploadProgress: undefined, uploadError: errMsg }
                : m
            )
          );
          toast.error(errMsg);
          return;
        }
      } else if (text) {
        const urlMatch = text.match(/(https?:\/\/[^\s]+)/);
        if (urlMatch && urlMatch[0]) {
          mediaUrl = urlMatch[0];
          mediaType = 'link';
        }
      }

      await executeEncryptAndSend(optimisticId, text, mediaUrl, mediaType, replyToId);
    },
    [socket, isConnected, conversationId, myPrivateKey, activePeerId, uploadMedia, executeEncryptAndSend]
  );

  // ── Retry Pending / Failed Message ──────────────────────────────────────────
  const retryMessage = useCallback(
    async (optimisticId: string) => {
      const failedUpload = failedUploadFilesRef.current.get(optimisticId);
      if (failedUpload) {
        if (!socket || !isConnected || !conversationId) {
          toast.error("You are offline. Reconnect and tap Retry.");
          return;
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId
              ? { ...m, status: "SENDING", uploadProgress: 0, uploadError: null }
              : m
          )
        );
        const uploadRes = await uploadMedia(conversationId, failedUpload.file, {
          onProgress: (pct) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === optimisticId ? { ...m, uploadProgress: pct } : m
              )
            );
          },
        });
        if (uploadRes.success && uploadRes.mediaUrl) {
          failedUploadFilesRef.current.delete(optimisticId);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === optimisticId
                ? {
                    ...m,
                    mediaUrl: uploadRes.mediaUrl,
                    mediaType: uploadRes.mediaType,
                    uploadProgress: 100,
                    uploadError: null,
                  }
                : m
            )
          );
          await executeEncryptAndSend(
            optimisticId,
            failedUpload.text,
            uploadRes.mediaUrl,
            uploadRes.mediaType,
            failedUpload.replyTo?.id || null
          );
        } else {
          const errMsg = uploadRes.error || "Upload failed. Tap Retry.";
          setMessages((prev) =>
            prev.map((m) =>
              m.id === optimisticId
                ? { ...m, status: "FAILED", uploadProgress: undefined, uploadError: errMsg }
                : m
            )
          );
        }
        return;
      }

      // Retry already-uploaded media message that failed at socket send
      const existingFailed = messagesRef.current.find(
        (m) =>
          m.id === optimisticId &&
          m.status === "FAILED" &&
          m.mediaUrl &&
          !m.mediaUrl.startsWith("blob:")
      );
      if (existingFailed) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticId
              ? { ...m, status: "SENDING", uploadProgress: 100, uploadError: null }
              : m
          )
        );
        await executeEncryptAndSend(
          optimisticId,
          existingFailed.text || "",
          existingFailed.mediaUrl,
          existingFailed.mediaType,
          existingFailed.replyToId || null
        );
        return;
      }

      const item = e2eeOutboxService.getMessage(optimisticId);
      if (!item) return;

      e2eeOutboxService.markRetrying(optimisticId);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === optimisticId ? { ...m, status: "WAITING_FOR_PEER_KEY" } : m
        )
      );

      await executeEncryptAndSend(
        item.optimisticId,
        item.text || "",
        item.mediaUrl || undefined,
        item.mediaType,
        item.replyToId,
        item.peerId
      );
    },
    [socket, isConnected, conversationId, uploadMedia, executeEncryptAndSend]
  );

  const editMessage = useCallback(
    async (messageId: string, newText: string) => {
      if (!socket || !isConnected || !conversationId) {
        toast.error("Cannot edit message while disconnected.");
        return;
      }
      const formattedText = `__EDITED__:${newText}`;
      const targetPeerId =
        activePeerIdRef.current ||
        activePeerId ||
        (typeof window !== "undefined" && conversationId ? sessionStorage.getItem(`active_peer_${conversationId}`) : null) ||
        "";
      const isValidPeer = Boolean(targetPeerId && targetPeerId !== "null" && targetPeerId !== "undefined");
      const effectiveSkipEncryption = !isValidPeer || isBizChatRef.current;
      let ciphertext: string;
      let nonce: string | null;

      if (effectiveSkipEncryption) {
        ciphertext = formattedText;
        nonce = null;
      } else {
        const privKey = myPrivateKeyRef.current || myPrivateKey;
        let peerPubKey = recipientPublicKeyRef.current || recipientPublicKey;

        // Fetch peer public key on demand if state/ref hasn't resolved yet
        if (!peerPubKey && targetPeerId) {
          try {
            const res = await chatService.fetchRecipientKey(targetPeerId);
            const fetchedKey = Array.isArray(res?.data)
              ? res.data[0]?.publicKey
              : res?.data?.publicKey;
            if (fetchedKey) {
              peerPubKey = fetchedKey;
              recipientPublicKeyRef.current = fetchedKey;
              setRecipientPublicKey(fetchedKey);
            }
          } catch {}
        }

        if (!privKey || !peerPubKey) {
          toast.error("Cannot edit message: encryption keys are still loading. Please try again.");
          return;
        }
        const encrypted = await encryptMessage(formattedText, peerPubKey, privKey);
        ciphertext = encrypted.ciphertext;
        nonce = encrypted.nonce;
      }

      const targetConvId =
        messagesRef.current.find((m) => m.id === messageId)?.conversationId || conversationId;
      socket.emit("chat:edit_message", { messageId, conversationId: targetConvId, ciphertext, nonce });

      // Persist edited plaintext to memory & IndexedDB immediately so reloads never revert
      const myUid = currentUserIdRef.current || currentUserId;
      if (myUid && newText) {
        sentPlaintextCacheRef.current.set(messageId, newText);
        void storeDecryptedMessage(myUid, messageId, newText);
        if (nonce) {
          sentPlaintextCacheRef.current.set(nonce, newText);
          void storeDecryptedMessage(myUid, `nonce_${nonce}`, newText);
        }
        if (ciphertext) {
          sentPlaintextCacheRef.current.set(ciphertext, newText);
          void storeDecryptedMessage(myUid, ciphertext, newText);
          void storeDecryptedMessage(myUid, `cipher_${ciphertext}`, newText);
        }
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                text: newText,
                isEdited: true,
                rawCiphertext: ciphertext,
                rawNonce: nonce,
              }
            : m
        )
      );
    },
    [socket, isConnected, conversationId, myPrivateKey, recipientPublicKey, activePeerId, currentUserId]
  );

  // Sub-hooks: pinned messages
  const { pinnedMessages, pinMessage } = useChatPinned({
    messages,
    sendMessage,
    currentUserId,
  });

  const unsendMessage = useCallback(
    async (messageId: string) => {
      try {
        const targetConvId =
          messagesRef.current.find((m) => m.id === messageId)?.conversationId || conversationId;
        await chatService.unsendMessage(targetConvId, messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, isDeleted: true, text: "", mediaUrl: undefined, mediaType: undefined }
              : m
          )
        );
      } catch (err) {
        console.error("Failed to unsend message", err);
        toast.error("Failed to unsend message");
      }
    },
    [conversationId]
  );



  const requestManualResend = useCallback(
    (messageId: string) => {
      if (!socket || !conversationId) return;
      const myRegId = localStorage.getItem("registrationId");
      const targetConvId =
        messagesRef.current.find((m) => m.id === messageId)?.conversationId || conversationId;
      socket.emit("e2ee:manual_resend_request", {
        conversationId: targetConvId,
        messageId,
        recipientRegistrationId: myRegId,
      });
      toast.info("Requesting message resend...");
    },
    [socket, conversationId]
  );



  return {
    messages,
    setMessages,
    clearMessages: () => setMessages([]),
    sendMessage,
    retryMessage,
    editMessage,
    toggleReaction,
    pinnedMessages,
    pinMessage,
    unsendMessage,
    isUploading,
    typingUsers,
    handleTyping,
    requestManualResend,
    recipientPublicKey,
    loadMoreMessages,
    hasMoreMessages,
    isLoadingMore,
    isLoadingHistory,
    historyError,
    siblingConversationIds: siblingConvIds,
    // UI considers the chat ready as long as we have our own keys and a valid connection
    isReady: !!(myPrivateKey && isConnected && conversationId),
  };
};
