import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useSocket } from "@/components/providers/SocketProvider";
import { useGroupTyping } from "./chat/useGroupTyping";
import { useGroupReactions } from "./chat/useGroupReactions";
import { useE2EE } from "@/context/E2EEContext";
import { groupService, GroupItem } from "@/services/group.service";
import { chatService } from "@/services/chat.service";
import { useGroupStore } from "@/hooks/useGroupStore";
import {
  generateGroupKey,
  encryptMessage,
  encryptGroupMessage,
  decryptGroupMessage,
  decryptMessage,
} from "@/utils/crypto";
import {
  generateSenderKey,
  ratchetSenderKey,
  wrapSenderKeyForMember,
  unwrapSenderKeyFromMember,
  encryptGroupSenderMessage,
  decryptGroupSenderMessage,
  decryptSenderMessageWithChainKey,
  advanceChainKey,
} from "@/utils/senderKeyEngine";
import {
  getUserPrivateKey,
  getRawStoredUserPrivateKey,
  getUserPublicKey,
  storeGroupKey,
  getStoredGroupKey,
  storeSenderKey,
  getStoredSenderKey,
  clearSenderKey,
  storeDecryptedMessage,
  getDecryptedMessage,
  getUserPrivateKeyRing,
  StoredSenderKey,
} from "@/utils/keyStore";
import { getSignalProtocolStore, arrayBufferToBase64 } from "@/utils/signalCrypto";

export interface QuotedMessage {
  id: string;
  senderId: string;
  senderName?: string;
  text: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
}

export interface GroupPollOptionData {
  id: string;
  pollId: string;
  text: string;
  order: number;
  votes: Array<{
    userId: string;
    votedAt: string;
    user?: {
      profile?: {
        displayName: string;
        avatarUrl: string | null;
      } | null;
    } | null;
  }>;
}

export interface GroupPollData {
  id: string;
  groupMessageId: string;
  question: string;
  allowMultiple: boolean;
  options: GroupPollOptionData[];
}

export interface GroupMessageReactionItem {
  id: string;
  emoji: string;
  userId: string;
  createdAt: string;
  user?: {
    profile?: {
      displayName: string;
      avatarUrl: string | null;
    } | null;
  } | null;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  senderId: string;
  text: string;
  createdAt: string;
  ciphertext?: string;
  nonce?: string;
  messageType?: number;
  senderKeyIteration?: number;
  mediaUrl?: string;
  mediaType?: "image" | "video" | "audio" | "document" | "poll" | "call" | string | null;
  sender?: {
    profile?: {
      displayName: string;
      avatarUrl: string | null;
    } | null;
  };
  isEdited?: boolean;
  isDeleted?: boolean;
  deletedByAdmin?: boolean;
  isSystem?: boolean;
  systemEventType?: string | null;
  systemMetadata?: any;
  replyToId?: string | null;
  replyTo?: QuotedMessage | null;
  receipts?: {
    id: string;
    userId: string;
    deliveredAt: string | null;
    seenAt: string | null;
  }[];
  reactions?: GroupMessageReactionItem[];
  poll?: GroupPollData | null;
  mentions?: string[];
  previewText?: string | null;
}

export interface PinnedMessage {
  id: string;
  groupId: string;
  groupMessageId: string;
  pinnedBy: string;
  pinnedAt: string;
  expiresAt: string | null;
  groupMessage?: GroupMessage;
}

const parseEditedText = (rawText: string) => {
  if (rawText && rawText.startsWith("__EDITED__:")) {
    return { text: rawText.substring("__EDITED__:".length), isEdited: true };
  }
  return { text: rawText, isEdited: false };
};

export const isValidPlaintext = (text: string | null | undefined): boolean => {
  if (!text || typeof text !== "string") return false;
  const trimmed = text.trim();
  if (trimmed === "") return false;
  if (trimmed.includes("🔒 Encrypted group message")) return false;
  if (trimmed.includes("🔒 Encrypted message")) return false;
  if (trimmed.includes("Decryption failed. Tap to re-sync security keys.")) return false;
  if (trimmed.includes("🔒 Encrypted Message")) return false;
  if (trimmed.includes("Waiting for this message")) return false;
  return true;
};

const resolveGroupQuotedMessage = async (
  replyToRaw: any,
  currentUid: string,
  gKey: string | null,
  knownDecryptedMap?: Map<string, string>
): Promise<QuotedMessage | null> => {
  if (!replyToRaw || !replyToRaw.id) return null;
  const senderName =
    replyToRaw.sender?.profile?.displayName ||
    replyToRaw.sender?.profile?.username ||
    replyToRaw.senderName ||
    (replyToRaw.senderId === currentUid ? "You" : "Member");

  if (replyToRaw.isDeleted) {
    return {
      id: replyToRaw.id,
      senderId: replyToRaw.senderId,
      senderName,
      text: replyToRaw.deletedByAdmin ? "🚫 This message was deleted by an admin" : "🚫 This message was deleted",
      mediaUrl: null,
      mediaType: null,
    };
  }

  let text = replyToRaw.text || "";

  if (!text && knownDecryptedMap && knownDecryptedMap.has(replyToRaw.id)) {
    text = knownDecryptedMap.get(replyToRaw.id)!;
  }

  if (!text && currentUid) {
    if (replyToRaw.nonce) {
      text = (await getDecryptedMessage(currentUid, `nonce_${replyToRaw.nonce}`)) || "";
    }
    if (!text) {
      text = (await getDecryptedMessage(currentUid, replyToRaw.id)) || "";
    }
  }

  if (!text && replyToRaw.ciphertext && replyToRaw.nonce && gKey) {
    try {
      const dec = await decryptGroupMessage(replyToRaw.ciphertext, replyToRaw.nonce, gKey);
      text = parseEditedText(dec).text;
    } catch {}
  } else if (!text && replyToRaw.ciphertext && !replyToRaw.nonce && replyToRaw.messageType !== 7) {
    text = parseEditedText(replyToRaw.ciphertext).text;
  }

  if (!text && replyToRaw.mediaType) {
    if (replyToRaw.mediaType === "image") text = "Photo";
    else if (replyToRaw.mediaType === "video") text = "Video";
    else if (replyToRaw.mediaType === "audio") text = "Voice message";
    else if (replyToRaw.mediaType === "document") text = "Document";
    else if (replyToRaw.mediaType === "poll") text = "📊 Poll";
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

const resolveUserPublicKeys = async (userId: string, hintKey?: string | null): Promise<string[]> => {
  const keys: string[] = [];
  if (hintKey && !keys.includes(hintKey)) keys.push(hintKey);
  if (!userId) return keys;
  try {
    const res = await chatService.fetchRecipientKey(userId);
    if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
      for (const d of res.data) {
        if (d.publicKey && !keys.includes(d.publicKey)) keys.push(d.publicKey);
      }
    } else if (res?.data?.publicKey && !keys.includes(res.data.publicKey)) {
      keys.push(res.data.publicKey);
    }
  } catch {}

  try {
    const storedPub = await getUserPublicKey(userId);
    if (storedPub && !keys.includes(storedPub)) keys.push(storedPub);
  } catch {}

  return keys;
};

const resolveUserPublicKey = async (userId: string): Promise<string | null> => {
  const keys = await resolveUserPublicKeys(userId);
  return keys[0] ?? null;
};

const getCandidatePrivateKeys = async (userId: string): Promise<string[]> => {
  const keys: string[] = [];
  if (!userId) return keys;
  const primary = await getUserPrivateKey(userId);
  if (primary && !keys.includes(primary)) keys.push(primary);
  const raw = await getRawStoredUserPrivateKey(userId);
  if (raw && !keys.includes(raw)) keys.push(raw);
  try {
    const ring = await getUserPrivateKeyRing(userId);
    for (const k of ring) {
      if (k && !keys.includes(k)) keys.push(k);
    }
  } catch {}
  try {
    const store = getSignalProtocolStore(userId);
    const kp = await store.getIdentityKeyPair();
    if (kp?.privKey) {
      const b64 = arrayBufferToBase64(kp.privKey);
      if (!keys.includes(b64)) keys.push(b64);
    }
  } catch {}
  if (typeof window !== "undefined") {
    const lsPriv = localStorage.getItem(`privateKey_${userId}`) || localStorage.getItem("privateKey");
    if (lsPriv && !keys.includes(lsPriv)) keys.push(lsPriv);
  }
  return keys;
};

export const useGroupChat = (groupId: string, currentUserId: string) => {
  const { socket, isConnected } = useSocket();
  const { keysReady } = useE2EE();
  const [messages, setMessages] = useState<GroupMessage[]>([]);
  const messagesRef = useRef<GroupMessage[]>([]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const [pinnedMessages, setPinnedMessages] = useState<PinnedMessage[]>([]);
  const [groupDetails, setGroupDetails] = useState<any>(null);
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const markedDeliveredSetRef = useRef<Set<string>>(new Set());

  // Sub-hooks: typing indicators
  const { typingUsers, typingText, startTyping, stopTyping } = useGroupTyping({
    groupId,
    currentUserId,
    socket,
    isConnected,
  });

  // Sub-hooks: group reactions
  const { toggleReaction } = useGroupReactions({
    groupId,
    currentUserId,
    messages,
    setMessages,
    socket,
  });

  const groupKeyRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string>(currentUserId);
  const groupDetailsRef = useRef<any>(null);
  const pendingReceiptsRef = useRef<Map<string, any[]>>(new Map());
  const isRekeyingRef = useRef<boolean>(false);
  const rekeyTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const sentPlaintextCacheRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    groupDetailsRef.current = groupDetails;
  }, [groupDetails]);

  const ensureGroupKey = useCallback(async (gId: string, uId: string): Promise<string | null> => {
    if (groupKeyRef.current) return groupKeyRef.current;
    try {
      const cached = await getStoredGroupKey(gId, uId);
      if (cached) {
        groupKeyRef.current = cached;
        return cached;
      }
      const keyRes = await groupService.fetchGroupKey(gId);
      if (keyRes.success && keyRes.data?.encryptedGroupKey && keyRes.data?.keyNonce) {
        const myPrivKey = await getUserPrivateKey(uId);
        if (myPrivKey) {
          const senderCandidates = [keyRes.data.senderId, (keyRes.data as any).keyEncryptedBy, (keyRes.data as any).creatorId, uId].filter(Boolean);
          for (const sId of senderCandidates) {
            if (!sId) continue;
            const rKeyRes = await chatService.fetchRecipientKey(sId);
            const pubKey = Array.isArray(rKeyRes?.data) ? rKeyRes.data[0]?.publicKey : rKeyRes?.data?.publicKey;
            if (pubKey) {
              try {
                const unlocked = await decryptMessage(keyRes.data.encryptedGroupKey, keyRes.data.keyNonce, pubKey, myPrivKey);
                if (unlocked) {
                  groupKeyRef.current = unlocked;
                  await storeGroupKey(gId, uId, unlocked);
                  return unlocked;
                }
              } catch {}
            }
          }
        }
      }
    } catch {}
    return null;
  }, []);

  // ── Setup: Fetch & Decrypt Symmetric Group Key (Zero Sync Issue Protocol) ───
  useEffect(() => {
    if (!groupId || !currentUserId || !keysReady) return;

    const setupGroupKey = async () => {
      try {
        setIsReady(false);
        setError(null);

        // Check IndexedDB key store first (Instant unlock)
        const cachedKey = await getStoredGroupKey(groupId, currentUserId);
        if (cachedKey) {
          groupKeyRef.current = cachedKey;
        }

        // 1. Ensure local keypair is loaded from E2EEProvider / SignalProtocolStore
        let localPrivKey = await getUserPrivateKey(currentUserId);
        let localPubKey = await getUserPublicKey(currentUserId);

        if (!localPrivKey || !localPubKey) {
          for (let i = 0; i < 10; i++) {
            await new Promise((r) => setTimeout(r, 150));
            localPrivKey = await getUserPrivateKey(currentUserId);
            localPubKey = await getUserPublicKey(currentUserId);
            if (localPrivKey && localPubKey) break;
          }
        }

        // 2. Fetch group details & permissions
        const groupRes = await groupService.fetchGroupDetails(groupId);
        if (!groupRes.success) {
          // The group does not exist in the database (deleted, never created,
          // or stale cached ID). Abort setup entirely to prevent a waterfall
          // of 404s from fetchGroupKey / fetchGroupMessages on a phantom group.
          console.warn(
            `[useGroupChat] Group ${groupId} not found (404). ` +
            `This is likely a stale groupId in the frontend cache. ` +
            `Clear IndexedDB / localStorage if this persists.`
          );
          setError('Group not found');
          setIsReady(true);
          return;
        }
        setGroupDetails(groupRes.data);
        const creatorId = groupRes.data?.createdBy;

        // 3. If symmetric key is not in cache, fetch envelope and decrypt
        let plaintextGroupKey: string | null = groupKeyRef.current;

        if (!plaintextGroupKey) {
          const keyRes = await groupService.fetchGroupKey(groupId);
          let encryptedGroupKey = keyRes.data?.encryptedGroupKey;
          let keyNonce = keyRes.data?.keyNonce;
          const senderId = keyRes.data?.senderId || creatorId;

          if (!encryptedGroupKey || !keyNonce) {
            // Auto-initialize if creator/admin
            const isCreatorOrAdmin =
              currentUserId === creatorId ||
              groupRes.data?.myRole === "ADMIN" ||
              groupRes.data?.myRole === "OWNER";

            if (isCreatorOrAdmin && currentUserId) {
              const myPrivKey = (await getUserPrivateKey(currentUserId)) || localPrivKey;
              if (myPrivKey) {
                const freshGroupKey = await generateGroupKey();
                const membersRes = await groupService.fetchGroupMembers(groupId);
                const memberList =
                  membersRes.success && membersRes.data?.members
                    ? membersRes.data.members
                    : [{ userId: currentUserId }];

                const rekeyPayload = [];
                for (const m of memberList) {
                  const uId = (m as any).userId || (m as any).id;
                  if (!uId) continue;
                  const rKeyRes = await chatService.fetchRecipientKey(uId);
                  let pubKey = "";
                  if (rKeyRes?.data && Array.isArray(rKeyRes.data) && rKeyRes.data.length > 0) {
                    pubKey = rKeyRes.data[0].publicKey;
                  } else if (rKeyRes?.success && rKeyRes?.data?.publicKey) {
                    pubKey = rKeyRes.data.publicKey;
                  }
                  if (!pubKey && uId === currentUserId) {
                    pubKey = localPubKey || "";
                  }
                  if (pubKey) {
                    try {
                      const enc = await encryptMessage(freshGroupKey, pubKey, myPrivKey);
                      rekeyPayload.push({
                        userId: uId,
                        encryptedGroupKey: enc.ciphertext,
                        keyNonce: enc.nonce,
                      });
                      if (uId === currentUserId) {
                        encryptedGroupKey = enc.ciphertext;
                        keyNonce = enc.nonce;
                      }
                    } catch (encErr) {
                      console.warn(`[useGroupChat] Could not encrypt key for member ${uId}:`, encErr);
                    }
                  }
                }

                if (rekeyPayload.length > 0) {
                  await groupService.rekeyGroup(groupId, rekeyPayload);
                  plaintextGroupKey = freshGroupKey;
                  await storeGroupKey(groupId, currentUserId, freshGroupKey);
                  groupKeyRef.current = freshGroupKey;
                }
              }
            }
          }

          // If still not unlocked, decrypt using sender public keys
          if (!plaintextGroupKey && encryptedGroupKey && keyNonce) {
            const senderCandidates = [senderId, creatorId, currentUserId].filter(Boolean);
            const candidatePubKeys: string[] = [];

            for (const sId of senderCandidates) {
              if (!sId) continue;
              const rKeyRes = await chatService.fetchRecipientKey(sId);
              if (rKeyRes?.data && Array.isArray(rKeyRes.data)) {
                for (const k of rKeyRes.data) {
                  if (k.publicKey && !candidatePubKeys.includes(k.publicKey)) {
                    candidatePubKeys.push(k.publicKey);
                  }
                }
              } else if (rKeyRes?.data?.publicKey && !candidatePubKeys.includes(rKeyRes.data.publicKey)) {
                candidatePubKeys.push(rKeyRes.data.publicKey);
              }
            }

            if (localPubKey && !candidatePubKeys.includes(localPubKey)) {
              candidatePubKeys.push(localPubKey);
            }

            const myPrivKey = (await getUserPrivateKey(currentUserId)) || localPrivKey;
            if (myPrivKey) {
              for (const pubKey of candidatePubKeys) {
                try {
                  plaintextGroupKey = await decryptMessage(encryptedGroupKey, keyNonce, pubKey, myPrivKey);
                  if (plaintextGroupKey) {
                    await storeGroupKey(groupId, currentUserId, plaintextGroupKey);
                    groupKeyRef.current = plaintextGroupKey;
                    break;
                  }
                } catch {}
              }
            }
          }
        }

        // 4. Fetch Message History and Pinned Messages
        const [historyRes, pinsRes] = await Promise.all([
          groupService.fetchGroupMessages(groupId),
          groupService.fetchPinnedMessages(groupId),
        ]);

        if (pinsRes.success && pinsRes.data) {
          setPinnedMessages(pinsRes.data);
        }

        if (historyRes.success && Array.isArray(historyRes.data)) {
          const decryptedTextsMap = new Map<string, string>();
          const currentKey = groupKeyRef.current;

          // 1. Fetch active sender keys for this group to decrypt sender-keyed history
          const skMap = new Map<string, { chainKey: string; iteration: number }>();
          try {
            const skRes = await groupService.fetchSenderKeys(groupId);
            if (skRes.success && Array.isArray(skRes.data)) {
              const myPrivs = await getCandidatePrivateKeys(currentUserId);
              if (myPrivs.length > 0) {
                for (const dist of skRes.data) {
                  const senderPubs = await resolveUserPublicKeys(
                    dist.distributorId || dist.senderId,
                    dist.senderPublicKey
                  );
                  if (senderPubs.length > 0) {
                    try {
                      const chainKey = unwrapSenderKeyFromMember(
                        dist.encryptedKey,
                        dist.nonce,
                        senderPubs,
                        myPrivs
                      );
                      skMap.set(dist.senderId, {
                        chainKey,
                        iteration: dist.iteration ?? 0,
                      });
                      await storeSenderKey(
                        groupId,
                        dist.senderId,
                        {
                          groupId,
                          senderId: dist.senderId,
                          chainKey,
                          iteration: dist.iteration ?? 0,
                          initialChainKey: chainKey,
                          senderKeyId: `sk_${dist.senderId}`,
                          updatedAt: new Date().toISOString(),
                        },
                        currentUserId
                      );
                    } catch (skErr) {
                      console.warn(`[useGroupChat] Could not unwrap sender key for ${dist.senderId}:`, skErr);
                    }
                  }
                }
              }
            }
          } catch {}

          // 2. Also load user's own sender key for self-sent history replay if available
          try {
            const mySK = await getStoredSenderKey(groupId, currentUserId, currentUserId);
            if (mySK && !skMap.has(currentUserId)) {
              skMap.set(currentUserId, {
                chainKey: mySK.initialChainKey || mySK.chainKey,
                iteration: 0,
              });
            }
          } catch {}

          // Also load any sender keys stored in IndexedDB not returned by server
          try {
            const memberIds = new Set<string>(historyRes.data.map((m: any) => m.senderId));
            for (const mId of memberIds) {
              if (mId && !skMap.has(mId)) {
                const stored = await getStoredSenderKey(groupId, mId, currentUserId);
                if (stored) {
                  skMap.set(mId, {
                    chainKey: stored.initialChainKey || stored.chainKey,
                    iteration: 0,
                  });
                }
              }
            }
          } catch {}

          // On-demand sender key recovery for any history message senders whose keys are missing (both peers and multi-device self)
          if (socket) {
            const missingSenders = new Set<string>();
            for (const msg of historyRes.data) {
              if (
                msg.senderId &&
                !skMap.has(msg.senderId) &&
                (msg.senderKeyIteration != null || msg.messageType === 7)
              ) {
                missingSenders.add(msg.senderId);
              }
            }
            for (const mId of missingSenders) {
              socket.emit("group:request_sender_key", {
                groupId,
                senderId: mId,
              });
            }
          }

          // 3. Process history messages in chronological order
          for (const msg of historyRes.data) {
            // For edited messages with a new nonce, require matching nonce/ciphertext rather than stale byId cache
            const isEditedWithNewCipher = Boolean(msg.isEdited && msg.nonce);

            // Check local decrypted cache first (Zero-latency, replay-immune across page reloads)
            let text: string | null =
              (msg.nonce ? sentPlaintextCacheRef.current.get(msg.nonce) : null) ||
              (msg.ciphertext ? sentPlaintextCacheRef.current.get(msg.ciphertext) : null) ||
              (!isEditedWithNewCipher && msg.id ? sentPlaintextCacheRef.current.get(msg.id) : null) ||
              null;

            if ((!text || !isValidPlaintext(text)) && msg.nonce) {
              const cached = await getDecryptedMessage(currentUserId, `nonce_${msg.nonce}`);
              if (cached && isValidPlaintext(cached)) text = cached;
            }
            if ((!text || !isValidPlaintext(text)) && msg.ciphertext) {
              const cached = await getDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`);
              if (cached && isValidPlaintext(cached)) text = cached;
            }
            if ((!text || !isValidPlaintext(text)) && !isEditedWithNewCipher && msg.id) {
              const cached = await getDecryptedMessage(currentUserId, msg.id);
              if (cached && isValidPlaintext(cached)) text = cached;
            }

            // Note: Do NOT short-circuit to 100-char previewText here; let full group/sender-key
            // decryption run first. Display-only previewText fallback runs after decryption.

            if (text && isValidPlaintext(text)) {
              const parsed = parseEditedText(text).text;
              decryptedTextsMap.set(msg.id, parsed);
              sentPlaintextCacheRef.current.set(msg.id, parsed);
              if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, parsed);
              if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, parsed);
              void storeDecryptedMessage(currentUserId, msg.id, parsed);
              if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, parsed);
              if (msg.ciphertext) void storeDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`, parsed);
              // Advance in-memory sender key ratchet if this message used sender key
              const targetIter = msg.senderKeyIteration;
              if (targetIter != null && skMap.has(msg.senderId)) {
                const skState = skMap.get(msg.senderId)!;
                if (skState.iteration <= targetIter) {
                  const adv = advanceChainKey(skState.chainKey, skState.iteration, targetIter);
                  skMap.set(msg.senderId, { chainKey: adv.nextChainKey, iteration: adv.nextIteration });
                }
              }
              continue;
            }

            // Multi-device self-sent message recovery: Decrypt with shared group key
            if (msg.senderId === currentUserId && msg.ciphertext && msg.nonce && currentKey) {
              try {
                const dec = await decryptGroupMessage(msg.ciphertext, msg.nonce, currentKey);
                const t = parseEditedText(dec).text;
                if (t) {
                  decryptedTextsMap.set(msg.id, t);
                  sentPlaintextCacheRef.current.set(msg.id, t);
                  if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, t);
                  if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, t);
                  void storeDecryptedMessage(currentUserId, msg.id, t);
                  if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, t);
                  if (msg.ciphertext) void storeDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`, t);
                  continue;
                }
              } catch {}
            }

            // Sender-keyed messages (both peer members and multi-device self-sent messages): decrypt with in-memory chain key
            if (msg.ciphertext && msg.nonce && (msg.senderKeyIteration != null || msg.messageType === 7)) {
              const targetIter = msg.senderKeyIteration ?? 0;
              const skState = skMap.get(msg.senderId);

              if (skState && targetIter >= skState.iteration) {
                try {
                  const decResult = decryptSenderMessageWithChainKey(
                    skState.chainKey,
                    skState.iteration,
                    targetIter,
                    msg.ciphertext,
                    msg.nonce
                  );
                  const t = parseEditedText(decResult.plaintext).text;
                  decryptedTextsMap.set(msg.id, t);
                  sentPlaintextCacheRef.current.set(msg.id, t);
                  if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, t);
                  if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, t);
                  void storeDecryptedMessage(currentUserId, msg.id, t);
                  if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, t);
                  if (msg.ciphertext) void storeDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`, t);
                  skMap.set(msg.senderId, {
                    chainKey: decResult.nextChainKey,
                    iteration: decResult.nextIteration,
                  });
                  continue;
                } catch (skErr) {
                  console.warn(`[useGroupChat] skMap decryption error for message ${msg.id}:`, skErr);
                }
              }

              // Fallback to stored sender key in IndexedDB for incoming messages (other members only)
              try {
                const decResult = await decryptGroupSenderMessage(
                  groupId,
                  msg.senderId,
                  msg.ciphertext,
                  msg.nonce,
                  targetIter,
                  currentUserId
                );
                const t = parseEditedText(decResult.plaintext).text;
                decryptedTextsMap.set(msg.id, t);
                sentPlaintextCacheRef.current.set(msg.id, t);
                if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, t);
                if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, t);
                void storeDecryptedMessage(currentUserId, msg.id, t);
                if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, t);
                if (msg.ciphertext) void storeDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`, t);
                continue;
              } catch {}
            }

            // Universal fallback to symmetric group key or unencrypted ciphertext
            if (msg.ciphertext && msg.nonce && currentKey) {
              try {
                const dec = await decryptGroupMessage(msg.ciphertext, msg.nonce, currentKey);
                const t = parseEditedText(dec).text;
                decryptedTextsMap.set(msg.id, t);
                sentPlaintextCacheRef.current.set(msg.id, t);
                if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, t);
                if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, t);
                void storeDecryptedMessage(currentUserId, msg.id, t);
                if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, t);
                if (msg.ciphertext) void storeDecryptedMessage(currentUserId, `cipher_${msg.ciphertext}`, t);
              } catch {}
            } else if (msg.ciphertext && !msg.nonce) {
              decryptedTextsMap.set(msg.id, parseEditedText(msg.ciphertext).text);
            }
          }

          // 4. Save the final ratcheted state of skMap into IndexedDB
          for (const [sId, skState] of skMap.entries()) {
            const existingSk = await getStoredSenderKey(groupId, sId, currentUserId);
            await storeSenderKey(
              groupId,
              sId,
              {
                groupId,
                senderId: sId,
                chainKey: skState.chainKey,
                iteration: skState.iteration,
                initialChainKey: existingSk?.initialChainKey || skState.chainKey,
                senderKeyId: existingSk?.senderKeyId || `sk_${sId}`,
                updatedAt: new Date().toISOString(),
              },
              currentUserId
            );
          }

          const decryptedHistory = await Promise.all(
            historyRes.data.map(async (msg: any) => {
              const replyTo = await resolveGroupQuotedMessage(
                msg.replyTo,
                currentUserId,
                currentKey,
                decryptedTextsMap
              );

              let text =
                decryptedTextsMap.get(msg.id) ||
                (msg.nonce ? sentPlaintextCacheRef.current.get(msg.nonce) : null) ||
                (msg.ciphertext ? sentPlaintextCacheRef.current.get(msg.ciphertext) : null) ||
                "";
              if (!text && msg.ciphertext && !msg.mediaUrl) {
                const preview =
                  msg.previewText ||
                  (msg.systemMetadata as any)?.previewText ||
                  (msg as any).content ||
                  msg.encryptedKeys?.previewText;
                text = (preview && isValidPlaintext(preview)) ? preview : "🔒 Encrypted message";
              }

              return {
                id: msg.id,
                groupId: msg.groupId,
                senderId: msg.senderId,
                text,
                isEdited: msg.isEdited ?? false,
                createdAt: msg.createdAt,
                mediaUrl: msg.mediaUrl,
                mediaType: msg.mediaType,
                sender: msg.sender,
                isDeleted: msg.isDeleted,
                deletedByAdmin: msg.deletedByAdmin,
                isSystem: msg.isSystem,
                systemEventType: msg.systemEventType,
                systemMetadata: msg.systemMetadata,
                replyToId: msg.replyToId ?? null,
                replyTo,
                receipts: msg.receipts || [],
                reactions: msg.reactions || [],
                poll: msg.poll || null,
                mentions: msg.mentions || [],
                previewText: (msg.previewText || (msg.systemMetadata as any)?.previewText) ?? null,
              };
            })
          );

          decryptedHistory.sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          );
          setMessages(decryptedHistory);

          // Proactively mark delivered
          if (socket && isConnected) {
            const undelivered = historyRes.data.filter(
              (m: any) =>
                m.senderId !== currentUserId &&
                (!m.receipts ||
                  !m.receipts.some((r: any) => r.userId === currentUserId && r.deliveredAt))
            );
            undelivered.forEach((m: any) => {
              socket.emit("group:mark_delivered", { groupId, messageId: m.id });
            });
          }
        } else {
          setMessages([]);
        }

        setIsReady(true);
      } catch (err: any) {
        console.error("Failed to setup group chat:", err);
        setError(err.message || "Failed to unlock group keys");
        setIsReady(true);
      }
    };

    setupGroupKey();
  }, [groupId, currentUserId, keysReady]);

  // ── Catch-Up Synchronization (Missed Messages Recovery) ───────────────────
  const syncMissedMessages = useCallback(async () => {
    if (!groupId) return;
    const myId = currentUserIdRef.current || currentUserId;
    if (!myId) return;

    try {
      const historyRes = await groupService.fetchGroupMessages(groupId);
      if (!historyRes.success || !Array.isArray(historyRes.data) || historyRes.data.length === 0) {
        return;
      }

      const existingIds = new Set(messagesRef.current.map((m) => m.id));
      const missingRaw = historyRes.data.filter((m: any) => m.id && !existingIds.has(m.id));
      if (missingRaw.length === 0) return;

      const currentKey = groupKeyRef.current;
      const newDecryptedMessages: GroupMessage[] = [];

      for (const msg of missingRaw) {
        let text =
          (msg.id ? sentPlaintextCacheRef.current.get(msg.id) : null) ||
          (msg.nonce ? sentPlaintextCacheRef.current.get(msg.nonce) : null) ||
          (msg.ciphertext ? sentPlaintextCacheRef.current.get(msg.ciphertext) : null);

        if (!text && msg.id) text = await getDecryptedMessage(myId, msg.id);
        if (!text && msg.nonce) text = await getDecryptedMessage(myId, `nonce_${msg.nonce}`);
        if (!text && msg.ciphertext) text = await getDecryptedMessage(myId, `cipher_${msg.ciphertext}`);

        // Fast-path / Fail-safe previewText recovery (for both self-sent and peer messages)
        if (!text) {
          const preview =
            msg.previewText ||
            (msg.systemMetadata as any)?.previewText ||
            (msg as any).content ||
            msg.encryptedKeys?.previewText;
          if (preview && isValidPlaintext(preview)) text = preview;
        }

        if (!text && msg.ciphertext && msg.nonce && msg.senderId !== myId) {
          try {
            const targetIter = msg.senderKeyIteration ?? 0;
            const decResult = await decryptGroupSenderMessage(
              groupId,
              msg.senderId,
              msg.ciphertext,
              msg.nonce,
              targetIter,
              myId
            );
            text = parseEditedText(decResult.plaintext).text;
          } catch {
            if (currentKey) {
              try {
                const dec = await decryptGroupMessage(msg.ciphertext, msg.nonce, currentKey);
                text = parseEditedText(dec).text;
              } catch {}
            }
          }
        }

        if (text) {
          sentPlaintextCacheRef.current.set(msg.id, text);
          if (msg.nonce) sentPlaintextCacheRef.current.set(msg.nonce, text);
          if (msg.ciphertext) sentPlaintextCacheRef.current.set(msg.ciphertext, text);
          void storeDecryptedMessage(myId, msg.id, text);
        }

        const replyTo = await resolveGroupQuotedMessage(
          msg.replyTo,
          myId,
          currentKey,
          new Map()
        );

        newDecryptedMessages.push({
          id: msg.id,
          groupId: msg.groupId,
          senderId: msg.senderId,
          text: text || (msg.ciphertext && !msg.mediaUrl ? "🔒 Encrypted message" : ""),
          isEdited: msg.isEdited ?? false,
          createdAt: msg.createdAt,
          mediaUrl: msg.mediaUrl,
          mediaType: msg.mediaType,
          sender: msg.sender,
          isDeleted: msg.isDeleted,
          deletedByAdmin: msg.deletedByAdmin,
          isSystem: msg.isSystem,
          systemEventType: msg.systemEventType,
          systemMetadata: msg.systemMetadata,
          replyToId: msg.replyToId ?? null,
          replyTo,
          receipts: msg.receipts || [],
          reactions: msg.reactions || [],
          poll: msg.poll || null,
        });

        // Automatically stamp delivery for caught-up messages
        if (socket && msg.senderId !== myId) {
          socket.emit("group:mark_delivered", { groupId, messageId: msg.id });
        }
      }

      setMessages((prev) => {
        const idSet = new Set(prev.map((m) => m.id));
        const toAdd = newDecryptedMessages.filter((m) => !idSet.has(m.id));
        if (toAdd.length === 0) return prev;
        const merged = [...prev, ...toAdd];
        merged.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        return merged;
      });
    } catch (catchupErr) {
      console.warn("[useGroupChat] Missed message catch-up error:", catchupErr);
    }
  }, [groupId, socket, currentUserId]);

  // ── Socket: Room Subscription & Reconnect Catch-Up ─────────────────────────
  useEffect(() => {
    if (!socket || !groupId) return;

    if (isConnected) {
      socket.emit("group:join_room", { groupId });
      void syncMissedMessages();
    }

    const handleConnect = () => {
      socket.emit("group:join_room", { groupId });
      void syncMissedMessages();
    };

    const handleWindowFocus = () => {
      if (document.visibilityState === "visible") {
        if (socket.connected) {
          socket.emit("group:join_room", { groupId });
        }
        void syncMissedMessages();
      }
    };

    socket.on("connect", handleConnect);
    document.addEventListener("visibilitychange", handleWindowFocus);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("online", handleWindowFocus);

    return () => {
      socket.off("connect", handleConnect);
      document.removeEventListener("visibilitychange", handleWindowFocus);
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("online", handleWindowFocus);
      socket.emit("group:leave_room", { groupId });
    };
  }, [socket, isConnected, groupId, syncMissedMessages]);

  // ── Automatic Group Re-Keying Protocol (Forward Secrecy) ──────────────────
  const performRekey = useCallback(
    async (reason: string) => {
      if (isRekeyingRef.current || !groupId) return;
      isRekeyingRef.current = true;
      try {
        const myUid = currentUserIdRef.current;
        const localPrivKey = await getUserPrivateKey(myUid);
        const localPubKey = await getUserPublicKey(myUid);
        if (!localPrivKey) {
          console.warn("[useGroupChat] Cannot rekey: missing local private key");
          return;
        }

        // 1. Generate fresh 256-bit symmetric group key
        const freshGroupKey = await generateGroupKey();

        // 2. Fetch current active members (removed members are excluded)
        const membersRes = await groupService.fetchGroupMembers(groupId);
        if (!membersRes.success || !membersRes.data?.members) {
          console.warn("[useGroupChat] Cannot rekey: failed to fetch active members");
          return;
        }

        const memberList = membersRes.data.members;
        const rekeyPayload: Array<{ userId: string; encryptedGroupKey: string; keyNonce: string }> = [];

        // 3. Encrypt fresh key for each active member
        for (const m of memberList) {
          const uId = (m as any).userId || (m as any).id;
          if (!uId) continue;

          let pubKey = "";
          if (uId === myUid) {
            pubKey = localPubKey || "";
          } else {
            const rKeyRes = await chatService.fetchRecipientKey(uId);
            if (rKeyRes?.data && Array.isArray(rKeyRes.data) && rKeyRes.data.length > 0) {
              pubKey = rKeyRes.data[0].publicKey;
            } else if (rKeyRes?.success && rKeyRes?.data?.publicKey) {
              pubKey = rKeyRes.data.publicKey;
            }
          }

          if (pubKey) {
            try {
              const enc = await encryptMessage(freshGroupKey, pubKey, localPrivKey);
              rekeyPayload.push({
                userId: uId,
                encryptedGroupKey: enc.ciphertext,
                keyNonce: enc.nonce,
              });
            } catch (encErr) {
              console.warn(`[useGroupChat] Could not encrypt rotated key for member ${uId}:`, encErr);
            }
          }
        }

        if (rekeyPayload.length > 0) {
          const rekeyRes = await groupService.rekeyGroup(groupId, rekeyPayload);
          if (rekeyRes.success) {
            groupKeyRef.current = freshGroupKey;
            await storeGroupKey(groupId, myUid, freshGroupKey);
            console.log(`[useGroupChat] Successfully re-keyed group ${groupId} (${reason})`);
          }
        }
      } catch (err) {
        console.error("[useGroupChat] Error during group re-keying:", err);
      } finally {
        isRekeyingRef.current = false;
      }
    },
    [groupId]
  );

  // ── Socket: Real-Time Event Handlers ───────────────────────────────────────
  useEffect(() => {
    if (!socket || !isConnected || !groupId) return;

    const handleReceiveMessage = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      // 1. Deduplication guard: ignore if message already exists in state
      if (payload.id && messagesRef.current.some((m) => m.id === payload.id)) {
        return;
      }

      const senderId = payload.senderId || payload.sender?.id || "unknown";
      const effectiveUserId = currentUserIdRef.current || currentUserId;

      const knownMap = new Map<string, string>();
      messagesRef.current.forEach((m) => {
        if (m.text) knownMap.set(m.id, m.text);
      });

      const resolvedReplyTo = await resolveGroupQuotedMessage(
        payload.replyTo,
        effectiveUserId,
        groupKeyRef.current,
        knownMap
      );

      let text = "";
      const isMyMessage = senderId === effectiveUserId;

      // Check local in-memory cache and IndexedDB first (Zero-latency & prevents ratchet replay errors)
      let cached =
        (payload.id ? sentPlaintextCacheRef.current.get(payload.id) : null) ||
        (payload.nonce ? sentPlaintextCacheRef.current.get(payload.nonce) : null) ||
        (payload.ciphertext ? sentPlaintextCacheRef.current.get(payload.ciphertext) : null);

      if (!cached && effectiveUserId) {
        if (payload.id) {
          cached = await getDecryptedMessage(effectiveUserId, payload.id);
        }
        if (!cached && payload.nonce) {
          cached = await getDecryptedMessage(effectiveUserId, `nonce_${payload.nonce}`);
        }
        if (!cached && payload.ciphertext) {
          cached = await getDecryptedMessage(effectiveUserId, `cipher_${payload.ciphertext}`);
        }
      }

      // Instant preview recovery (for both self and peer incoming messages)
      if (!cached) {
        const preview =
          payload.previewText ||
          (payload.systemMetadata as any)?.previewText ||
          payload.content ||
          payload.encryptedKeys?.previewText;
        if (preview && isValidPlaintext(preview)) {
          cached = preview;
        }
      }

      if (cached) {
        text = parseEditedText(cached).text;
        if (payload.id) sentPlaintextCacheRef.current.set(payload.id, text);
        if (payload.nonce) sentPlaintextCacheRef.current.set(payload.nonce, text);
        if (payload.ciphertext) sentPlaintextCacheRef.current.set(payload.ciphertext, text);
        if (effectiveUserId) {
          if (payload.id) void storeDecryptedMessage(effectiveUserId, payload.id, text);
          if (payload.nonce) void storeDecryptedMessage(effectiveUserId, `nonce_${payload.nonce}`, text);
          if (payload.ciphertext) void storeDecryptedMessage(effectiveUserId, `cipher_${payload.ciphertext}`, text);
        }
      }

      // Multi-stage Decryption Cascade for wire payloads

      // Stage A: For self-sent messages (from Android Mobile or another browser tab)
      if (!text && payload.ciphertext && payload.nonce && isMyMessage) {
        const activeGroupKey = await ensureGroupKey(groupId, effectiveUserId);
        if (activeGroupKey) {
          try {
            const dec = await decryptGroupMessage(payload.ciphertext, payload.nonce, activeGroupKey);
            text = parseEditedText(dec).text;
          } catch {}
        }
      }

      // Stage B: Sender Key Protocol Decryption (Both peer members and multi-device self-sent messages)
      if (!text && payload.ciphertext && payload.nonce) {
        try {
          let sk = await getStoredSenderKey(groupId, senderId, effectiveUserId);
          if (!sk) {
            const skRes = await groupService.fetchSenderKeys(groupId);
            if (skRes.success && Array.isArray(skRes.data)) {
              const myDist = skRes.data.find((d: any) => d.senderId === senderId);
              if (myDist) {
                const myPrivs = await getCandidatePrivateKeys(effectiveUserId);
                const senderPubs = await resolveUserPublicKeys(senderId);
                if (myPrivs.length > 0 && senderPubs.length > 0) {
                  const chainKey = unwrapSenderKeyFromMember(
                    myDist.encryptedKey,
                    myDist.nonce,
                    senderPubs,
                    myPrivs
                  );
                  sk = {
                    groupId,
                    senderId,
                    chainKey,
                    iteration: myDist.iteration ?? 0,
                    initialChainKey: chainKey,
                    senderKeyId: `sk_${senderId}`,
                    updatedAt: new Date().toISOString(),
                  };
                  await storeSenderKey(groupId, senderId, sk, effectiveUserId);
                }
              }
            }
          }

          if (sk) {
            try {
              const targetIter = payload.senderKeyIteration != null ? Number(payload.senderKeyIteration) : 0;
              const decResult = await decryptGroupSenderMessage(
                groupId,
                senderId,
                payload.ciphertext,
                payload.nonce,
                targetIter,
                effectiveUserId
              );
              text = parseEditedText(decResult.plaintext).text;
            } catch (decErr) {
              console.warn(`[useGroupChat] Real-time sender key decryption error:`, decErr);
              // Fail-safe: if sk has initialChainKey, attempt replay derivation
              if (sk.initialChainKey) {
                try {
                  const fallbackDec = decryptSenderMessageWithChainKey(
                    sk.initialChainKey,
                    0,
                    payload.senderKeyIteration ?? 0,
                    payload.ciphertext,
                    payload.nonce
                  );
                  text = parseEditedText(fallbackDec.plaintext).text;
                } catch {}
              }

              if (!text) {
                try {
                  const skRes = await groupService.fetchSenderKeys(groupId);
                  if (skRes.success && Array.isArray(skRes.data)) {
                    const myDist = skRes.data.find((d: any) => d.senderId === senderId);
                    if (myDist) {
                      const myPrivs = await getCandidatePrivateKeys(effectiveUserId);
                      const senderPubs = await resolveUserPublicKeys(senderId);
                      if (myPrivs.length > 0 && senderPubs.length > 0) {
                        const chainKey = unwrapSenderKeyFromMember(
                          myDist.encryptedKey,
                          myDist.nonce,
                          senderPubs,
                          myPrivs
                        );
                        const freshSk = {
                          groupId,
                          senderId,
                          chainKey,
                          iteration: myDist.iteration ?? 0,
                          initialChainKey: sk.initialChainKey || chainKey,
                          senderKeyId: `sk_${senderId}`,
                          updatedAt: new Date().toISOString(),
                        };
                        await storeSenderKey(groupId, senderId, freshSk, effectiveUserId);
                        const decResult = await decryptGroupSenderMessage(
                          groupId,
                          senderId,
                          payload.ciphertext,
                          payload.nonce,
                          payload.senderKeyIteration ?? 0,
                          effectiveUserId
                        );
                        text = parseEditedText(decResult.plaintext).text;
                      }
                    }
                  }
                } catch (retryErr) {
                  console.warn("[useGroupChat] Retry decryption with refreshed sender key failed:", retryErr);
                }
              }
            }
          }
        } catch (skErr) {
          console.warn("[useGroupChat] Real-time sender key decryption error, checking group key fallback:", skErr);
        }
      }

      // Stage C: Shared Symmetric Group Key fallback for any message not yet decrypted
      if (!text && payload.ciphertext && payload.nonce) {
        const activeGroupKey = await ensureGroupKey(groupId, effectiveUserId);
        if (activeGroupKey) {
          try {
            const dec = await decryptGroupMessage(payload.ciphertext, payload.nonce, activeGroupKey);
            text = parseEditedText(dec).text;
          } catch {}
        }
      } else if (!text && payload.ciphertext && !payload.nonce) {
        text = parseEditedText(payload.ciphertext).text;
      }

      // Cache decrypted text if resolved
      if (text) {
        if (payload.id) sentPlaintextCacheRef.current.set(payload.id, text);
        if (payload.nonce) sentPlaintextCacheRef.current.set(payload.nonce, text);
        if (payload.ciphertext) sentPlaintextCacheRef.current.set(payload.ciphertext, text);
        if (effectiveUserId) {
          if (payload.id) void storeDecryptedMessage(effectiveUserId, payload.id, text);
          if (payload.nonce) void storeDecryptedMessage(effectiveUserId, `nonce_${payload.nonce}`, text);
          if (payload.ciphertext) void storeDecryptedMessage(effectiveUserId, `cipher_${payload.ciphertext}`, text);
        }
      }

      // If text is still unresolved on an encrypted wire payload, check preview fallback before placeholder and request key
      if (!text && payload.ciphertext) {
        const preview =
          payload.previewText ||
          (payload.systemMetadata as any)?.previewText ||
          payload.content ||
          payload.encryptedKeys?.previewText;
        if (preview && isValidPlaintext(preview)) {
          text = preview;
        } else {
          text = "🔒 Encrypted group message";
        }
        if (socket && senderId) {
          socket.emit("group:request_sender_key", {
            groupId,
            senderId,
          });
        }
      }

      const newMsg: GroupMessage = {
        id: payload.id || Date.now().toString(),
        groupId: payload.groupId,
        senderId,
        text: text || (payload.ciphertext ? "🔒 Encrypted group message" : ""),
        ciphertext: payload.ciphertext ?? undefined,
        nonce: payload.nonce ?? undefined,
        messageType: payload.messageType ?? undefined,
        senderKeyIteration: payload.senderKeyIteration ?? undefined,
        createdAt: payload.createdAt || new Date().toISOString(),
        mediaUrl: payload.mediaUrl ?? undefined,
        mediaType: payload.mediaType ?? undefined,
        sender: payload.sender,
        receipts: payload.receipts || [],
        reactions: payload.reactions || [],
        poll: payload.poll || null,
        isSystem: payload.isSystem,
        systemEventType: payload.systemEventType,
        systemMetadata: payload.systemMetadata,
        replyToId: payload.replyToId ?? null,
        replyTo: resolvedReplyTo,
        mentions: payload.mentions || [],
        previewText: (payload.previewText || (payload.systemMetadata as any)?.previewText) ?? null,
      };

      setMessages((prev) => {
        if (prev.some((m) => m.id === newMsg.id)) return prev;

        if (isMyMessage) {
          // Robust multi-criteria optimistic message correlation (ID, nonce, media, or pending status)
          const optIdx = prev.findIndex(
            (m) =>
              m.id === payload.id ||
              (payload.nonce && m.nonce === payload.nonce) ||
              (m.id.startsWith("optimistic-") && (m.text === text || (payload.mediaUrl && m.mediaUrl === payload.mediaUrl))) ||
              (m.id.startsWith("optimistic-") && (!m.receipts || m.receipts.length === 0))
          );
          if (optIdx !== -1) {
            const existing = prev[optIdx];
            const existingPlaintext = existing.text;
            const hasValidExisting =
              existingPlaintext &&
              existingPlaintext !== "🔒 Encrypted group message" &&
              existingPlaintext !== "🔒 Encrypted message";
            const resolvedFinalText = hasValidExisting
              ? existingPlaintext
              : (text && text !== "🔒 Encrypted group message" && text !== "🔒 Encrypted message"
                  ? text
                  : (existingPlaintext || text || ""));

            const confirmedMsg: GroupMessage = {
              ...newMsg,
              text: resolvedFinalText,
              id: payload.id || existing.id,
              nonce: payload.nonce || existing.nonce,
            };

            if (payload.id && resolvedFinalText && !resolvedFinalText.startsWith("🔒 Encrypted")) {
              sentPlaintextCacheRef.current.set(payload.id, resolvedFinalText);
              if (effectiveUserId) {
                void storeDecryptedMessage(effectiveUserId, payload.id, resolvedFinalText);
              }
            }

            const next = [...prev];
            next[optIdx] = confirmedMsg;
            return next;
          }
        }

        return [...prev, newMsg];
      });

      if (senderId !== currentUserIdRef.current) {
        socket.emit("group:mark_delivered", {
          groupId: payload.groupId,
          messageId: payload.id,
        });
      }
    };

    const handleStatusUpdate = (payload: any) => {
      if (payload.groupId !== groupId) return;
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id === payload.messageId) {
            const receipts = [...(msg.receipts || [])];
            const idx = receipts.findIndex((r) => r.userId === payload.userId);
            const isSeen = payload.status === "SEEN";
            const isDelivered = payload.status === "DELIVERED";
            const existing = idx !== -1 ? receipts[idx] : null;

            const entry = {
              id: existing?.id || Math.random().toString(),
              userId: payload.userId,
              deliveredAt: isDelivered ? payload.timestamp : (existing?.deliveredAt || payload.timestamp),
              seenAt: isSeen ? payload.timestamp : existing?.seenAt,
            };
            if (idx !== -1) {
              receipts[idx] = entry;
            } else {
              receipts.push(entry);
            }
            return { ...msg, receipts };
          }
          return msg;
        })
      );
    };

    const handleBatchStatusUpdate = (payload: any) => {
      if (payload.groupId !== groupId || !payload.messageIds?.length) return;
      const targetIds = new Set(payload.messageIds);
      const isSeen = payload.status === "SEEN";
      const isDelivered = payload.status === "DELIVERED";

      setMessages((prev) =>
        prev.map((msg) => {
          if (targetIds.has(msg.id)) {
            const receipts = [...(msg.receipts || [])];
            const idx = receipts.findIndex((r: any) => r.userId === payload.userId);
            const existing = idx !== -1 ? receipts[idx] : null;

            const entry = {
              id: existing?.id || Math.random().toString(),
              userId: payload.userId,
              deliveredAt: isDelivered ? payload.timestamp : (existing?.deliveredAt || payload.timestamp),
              seenAt: isSeen ? payload.timestamp : existing?.seenAt,
            };
            if (idx !== -1) {
              receipts[idx] = entry;
            } else {
              receipts.push(entry);
            }
            return { ...msg, receipts };
          }
          return msg;
        })
      );
    };



    const handlePinUpdated = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      const pinsRes = await groupService.fetchPinnedMessages(groupId);
      if (pinsRes.success && pinsRes.data) {
        setPinnedMessages(pinsRes.data);
      }
    };

    const handlePollUpdated = (payload: any) => {
      if (payload.groupId !== groupId) return;
      setMessages((prev) =>
        prev.map((m) => (m.poll && m.poll.id === payload.poll?.id ? { ...m, poll: payload.poll } : m))
      );
    };

    const handleSettingsUpdated = (payload: any) => {
      if (payload.groupId !== groupId) return;
      setGroupDetails((prev: any) => (prev ? { ...prev, ...payload.settings } : prev));
    };

    const handleInfoUpdated = (payload: any) => {
      if (payload.groupId !== groupId) return;
      setGroupDetails((prev: any) =>
        prev
          ? {
              ...prev,
              name: payload.name !== undefined ? payload.name : prev.name,
              description: payload.description !== undefined ? payload.description : prev.description,
              avatarUrl: payload.avatarUrl !== undefined ? payload.avatarUrl : prev.avatarUrl,
            }
          : prev
      );
      useGroupStore.getState().updateGroupInStore(groupId, {
        name: payload.name,
        description: payload.description,
        avatarUrl: payload.avatarUrl,
      });
    };

    const handleRoleUpdated = (payload: any) => {
      if (payload.groupId !== groupId) return;
      const myId = currentUserIdRef.current;
      if (payload.userId === myId) {
        setGroupDetails((prev: any) => (prev ? { ...prev, myRole: payload.role } : prev));
      }
      groupService.fetchGroupDetails(groupId).then((res) => {
        if (res.success && res.data) {
          setGroupDetails(res.data);
        }
      });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("group:members_refresh", { detail: { groupId } }));
      }
    };



    const handleMessageUnsent = (payload: any) => {
      if (payload.groupId !== groupId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === payload.messageId
            ? { ...m, isDeleted: true, deletedByAdmin: payload.deletedByAdmin, text: "", mediaUrl: undefined }
            : m
        )
      );
    };

    const handleMessageEdited = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      const { id: messageId, ciphertext, nonce } = payload;
      const gKey = groupKeyRef.current;
      let plainText: string | null = null;

      if (ciphertext && nonce && gKey) {
        try {
          const dec = await decryptGroupMessage(ciphertext, nonce, gKey);
          if (dec) {
            plainText = parseEditedText(dec).text;
          }
        } catch (err) {
          console.warn("[useGroupChat] Could not decrypt edited message:", err);
        }
      } else if (ciphertext && !nonce) {
        plainText = parseEditedText(ciphertext).text;
      }

      if (!plainText) {
        plainText = payload.previewText || (payload as any).content || null;
      }
      if (!plainText) {
        plainText = sentPlaintextCacheRef.current.get(messageId) || null;
      }

      if (plainText) {
        const effectiveUserId = currentUserIdRef.current || currentUserId;
        sentPlaintextCacheRef.current.set(messageId, plainText);
        if (nonce) sentPlaintextCacheRef.current.set(nonce, plainText);
        if (ciphertext) sentPlaintextCacheRef.current.set(ciphertext, plainText);
        if (effectiveUserId) {
          void storeDecryptedMessage(effectiveUserId, messageId, plainText);
          if (nonce) void storeDecryptedMessage(effectiveUserId, `nonce_${nonce}`, plainText);
          if (ciphertext) void storeDecryptedMessage(effectiveUserId, `cipher_${ciphertext}`, plainText);
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, text: plainText!, ciphertext, nonce, isEdited: true }
              : m
          )
        );
      }
    };

    // Forward Secrecy: Automatic Group Key Rotation Handlers
    const handleRequestRekey = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      const details = groupDetailsRef.current;
      const myRole = details?.myRole;
      const isOwner = myRole === "OWNER" || details?.createdBy === currentUserIdRef.current;
      const isAdmin = myRole === "ADMIN" || isOwner;

      if (!isAdmin) return;

      // If current user is the one who removed the member, rotate immediately
      if (payload.removedBy === currentUserIdRef.current) {
        await performRekey(`member removal initiated by self (${payload.removedUserId})`);
        return;
      }

      // Otherwise delay based on hierarchy (Owner: 1500ms, Admin: 3000ms) to avoid duplicate racing re-keys
      const delay = isOwner ? 1500 : 3000;
      if (rekeyTimeoutRef.current) clearTimeout(rekeyTimeoutRef.current);
      rekeyTimeoutRef.current = setTimeout(async () => {
        await performRekey(`member departure/removal (${payload.removedUserId})`);
      }, delay);
    };

    const handleKeyRotated = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      // If we rotated it ourselves, our local ref and keystore are already up to date
      if (payload.rotatedBy === currentUserIdRef.current) return;

      // Clear pending scheduled re-key if another admin already completed it
      if (rekeyTimeoutRef.current) {
        clearTimeout(rekeyTimeoutRef.current);
        rekeyTimeoutRef.current = null;
      }

      try {
        const keyRes = await groupService.fetchGroupKey(groupId);
        if (!keyRes.success || !keyRes.data?.encryptedGroupKey || !keyRes.data?.keyNonce) {
          console.warn("[useGroupChat] Failed to fetch rotated group key");
          return;
        }

        const { encryptedGroupKey, keyNonce } = keyRes.data;
        const senderId = keyRes.data.senderId || payload.rotatedBy;

        let senderPubKey = "";
        if (senderId) {
          const rKeyRes = await chatService.fetchRecipientKey(senderId);
          if (rKeyRes?.data && Array.isArray(rKeyRes.data) && rKeyRes.data.length > 0) {
            senderPubKey = rKeyRes.data[0].publicKey;
          } else if (rKeyRes?.data?.publicKey) {
            senderPubKey = rKeyRes.data.publicKey;
          }
        }

        const myPrivKey = await getUserPrivateKey(currentUserIdRef.current);
        if (myPrivKey && senderPubKey) {
          const newKey = await decryptMessage(encryptedGroupKey, keyNonce, senderPubKey, myPrivKey);
          if (newKey) {
            groupKeyRef.current = newKey;
            await storeGroupKey(groupId, currentUserIdRef.current, newKey);
            console.log(`[useGroupChat] Successfully unlocked and stored rotated group key for ${groupId}`);
          }
        }
      } catch (err) {
        console.error("[useGroupChat] Error adopting rotated group key:", err);
      }
    };

    const handleMemberRemoved = (payload: any) => {
      if (payload.groupId !== groupId) return;
      if (payload.userId === currentUserIdRef.current) {
        setError("You are no longer a member of this group.");
      }
      if (currentUserIdRef.current) {
        clearSenderKey(groupId, currentUserIdRef.current).catch(() => {});
      }
      groupService.fetchGroupDetails(groupId).then((res) => {
        if (res.success && res.data) {
          setGroupDetails(res.data);
        }
      });
    };

    const handleMemberLeft = (payload: any) => {
      if (payload.groupId !== groupId) return;
      if (payload.userId === currentUserIdRef.current) {
        setError("You have left this group.");
      }
      if (currentUserIdRef.current) {
        clearSenderKey(groupId, currentUserIdRef.current).catch(() => {});
      }
      groupService.fetchGroupDetails(groupId).then((res) => {
        if (res.success && res.data) {
          setGroupDetails(res.data);
        }
      });
    };

    const handleMemberAdded = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      groupService.fetchGroupDetails(groupId).then((res) => {
        if (res.success && res.data) {
          setGroupDetails(res.data);
        }
      });

      const newUserId = payload.userId || payload.member?.userId;
      const myId = currentUserIdRef.current;
      if (!newUserId || newUserId === myId) return;

      // Automatically distribute our Sender Key (at iteration 0) to this new member!
      try {
        const mySK = await getStoredSenderKey(groupId, myId, myId);
        if (!mySK) return;

        const myPrivKey = await getUserPrivateKey(myId);
        const myPubKey = await getUserPublicKey(myId);
        if (!myPrivKey) return;

        const batchMap = await chatService.fetchBatchKeys([newUserId]);
        const newMemberPub = batchMap[newUserId]?.[0]?.publicKey;
        if (!newMemberPub) return;

        const chainKey = mySK.initialChainKey || mySK.chainKey;
        const wrapped = wrapSenderKeyForMember(chainKey, newMemberPub, myPrivKey);
        const dist = {
          recipientId: newUserId,
          encryptedKey: wrapped.encryptedKey,
          nonce: wrapped.nonce,
          iteration: 0,
          senderPublicKey: myPubKey,
          distributorId: myId,
        };

        socket.emit("group:sender_key_distribute", {
          groupId,
          distributions: [dist],
        });
        await groupService.distributeSenderKeys(groupId, [dist]);

        mySK.distributedTo = [...(mySK.distributedTo || []), newUserId];
        await storeSenderKey(groupId, myId, mySK, myId);
      } catch (distErr) {
        console.warn("[useGroupChat] Could not distribute sender key to newly joined member:", distErr);
      }
    };

    const handleSenderKeyRequested = async (data: any) => {
      if (data.groupId !== groupId) return;
      const requesterId = data.requesterId;
      const myId = currentUserIdRef.current;
      if (!requesterId) return;

      try {
        const mySK = await getStoredSenderKey(groupId, myId, myId);
        if (!mySK) return;

        const myPrivKey = await getUserPrivateKey(myId);
        const myPubKey = await getUserPublicKey(myId);
        if (!myPrivKey) return;

        const batchMap = await chatService.fetchBatchKeys([requesterId]);
        const keysList = batchMap[requesterId];
        // If requester is self, choose companion device public key different from myPubKey if available
        const requesterPub = Array.isArray(keysList)
          ? (requesterId === myId
              ? keysList.find((k: any) => k.publicKey !== myPubKey)?.publicKey || keysList[0]?.publicKey
              : keysList[0]?.publicKey)
          : (keysList as any)?.publicKey;
        if (!requesterPub) return;

        const chainKey = mySK.initialChainKey || mySK.chainKey;
        const wrapped = wrapSenderKeyForMember(chainKey, requesterPub, myPrivKey);
        const dist = {
          recipientId: requesterId,
          encryptedKey: wrapped.encryptedKey,
          nonce: wrapped.nonce,
          iteration: 0,
          senderPublicKey: myPubKey,
          distributorId: myId,
        };

        socket.emit("group:sender_key_distribute", {
          groupId,
          distributions: [dist],
        });
        await groupService.distributeSenderKeys(groupId, [dist]);

        mySK.distributedTo = [...(mySK.distributedTo || []), requesterId];
        await storeSenderKey(groupId, myId, mySK, myId);
      } catch (reqErr) {
        console.warn("[useGroupChat] Error answering sender key request:", reqErr);
      }
    };

    const handleSenderKeyReceived = async (payload: any) => {
      if (payload.groupId !== groupId) return;
      const effectiveUserId = currentUserIdRef.current || currentUserId;
      if (payload.recipientId && payload.recipientId !== effectiveUserId) return;
      try {
        const myPrivs = await getCandidatePrivateKeys(effectiveUserId);
        const senderPubs = await resolveUserPublicKeys(
          payload.distributorId || payload.senderId,
          payload.senderPublicKey
        );
        if (myPrivs.length === 0 || senderPubs.length === 0) return;

        let chainKey: string;
        try {
          chainKey = unwrapSenderKeyFromMember(
            payload.encryptedKey,
            payload.nonce,
            senderPubs,
            myPrivs
          );
        } catch (unwrapErr) {
          console.warn("[useGroupChat] Could not unwrap sender key:", unwrapErr);
          return;
        }

        const existingSk = await getStoredSenderKey(groupId, payload.senderId, effectiveUserId);
        await storeSenderKey(
          groupId,
          payload.senderId,
          {
            groupId,
            senderId: payload.senderId,
            chainKey,
            iteration: payload.iteration ?? 0,
            initialChainKey: existingSk?.initialChainKey || chainKey,
            senderKeyId: `sk_${payload.senderId}`,
            updatedAt: new Date().toISOString(),
          },
          effectiveUserId
        );

        // Re-decrypt any currently locked or blank messages in state from this sender
        const baseKey = existingSk?.initialChainKey || chainKey;
        setMessages((prev) => {
          let hasPending = false;
          for (const m of prev) {
            const rawM = m as any;
            const isPending = !m.text || m.text === "🔒 Encrypted group message" || m.text === "🔒 Encrypted message";
            const cText = m.ciphertext || rawM.ciphertext;
            if (m.senderId === payload.senderId && isPending && cText) {
              hasPending = true;
              break;
            }
          }
          if (!hasPending) return prev;

          return prev.map((m) => {
            const rawM = m as any;
            const isPending = !m.text || m.text === "🔒 Encrypted group message" || m.text === "🔒 Encrypted message";
            const cText = m.ciphertext || rawM.ciphertext;
            const nonce = m.nonce || rawM.nonce;
            const targetIter = m.senderKeyIteration ?? rawM.senderKeyIteration ?? 0;

            if (m.senderId === payload.senderId && isPending && cText && nonce) {
              try {
                const dec = decryptSenderMessageWithChainKey(
                  baseKey,
                  0,
                  targetIter,
                  cText,
                  nonce
                );
                const plain = parseEditedText(dec.plaintext).text;
                if (m.id) sentPlaintextCacheRef.current.set(m.id, plain);
                if (nonce) sentPlaintextCacheRef.current.set(nonce, plain);
                if (cText) sentPlaintextCacheRef.current.set(cText, plain);
                if (effectiveUserId) {
                  if (m.id) void storeDecryptedMessage(effectiveUserId, m.id, plain);
                  if (nonce) void storeDecryptedMessage(effectiveUserId, `nonce_${nonce}`, plain);
                  if (cText) void storeDecryptedMessage(effectiveUserId, `cipher_${cText}`, plain);
                }
                return { ...m, text: plain, ciphertext: cText, nonce };
              } catch (err) {
                console.warn("[useGroupChat] Re-decryption on sender key received failed:", err);
                return m;
              }
            }
            return m;
          });
        });
      } catch (err) {
        console.error("[useGroupChat] Error processing received sender key:", err);
      }
    };

    const handlePeerKeyUpdated = async (payload: {
      userId: string;
      deviceId?: string;
      registrationId?: string;
      publicKey: string;
    }) => {
      console.log("🔑 [useGroupChat] Received e2ee:peer_key_updated:", payload);
      const myId = currentUserIdRef.current;
      if (!payload?.userId || payload.userId === myId) return;

      // 1. Invalidate cached sender key received from this peer, as they've rotated
      try {
        await clearSenderKey(groupId, payload.userId, myId);
      } catch (err) {
        console.warn("[useGroupChat] Error clearing sender key for updated peer:", err);
      }

      // 2. Invalidate and re-distribute OUR sender key to this peer with their new public key
      try {
        const mySK = await getStoredSenderKey(groupId, myId, myId);
        if (mySK) {
          // Remove from distributedTo so we refresh and re-send to them
          mySK.distributedTo = (mySK.distributedTo || []).filter((id) => id !== payload.userId);

          const myPrivKey = await getUserPrivateKey(myId);
          if (myPrivKey && payload.publicKey) {
            const chainKey = mySK.initialChainKey || mySK.chainKey;
            const wrapped = wrapSenderKeyForMember(chainKey, payload.publicKey, myPrivKey);
            const dist = {
              recipientId: payload.userId,
              encryptedKey: wrapped.encryptedKey,
              nonce: wrapped.nonce,
              iteration: 0,
            };

            socket.emit("group:sender_key_distribute", {
              groupId,
              distributions: [dist],
            });
            await groupService.distributeSenderKeys(groupId, [dist]);

            mySK.distributedTo.push(payload.userId);
            await storeSenderKey(groupId, myId, mySK, myId);
            console.log(`[useGroupChat] Re-distributed sender key to updated peer ${payload.userId}`);
          } else {
            await storeSenderKey(groupId, myId, mySK, myId);
          }
        }
      } catch (distErr) {
        console.warn("[useGroupChat] Error re-distributing sender key:", distErr);
      }
    };

    const handleWindowPeerKeyUpdated = (evt: Event) => {
      const detail = (evt as CustomEvent).detail;
      if (detail) {
        handlePeerKeyUpdated(detail);
      }
    };
    window.addEventListener("e2ee:peer_key_updated", handleWindowPeerKeyUpdated);

    socket.on("group:receive_message", handleReceiveMessage);
    socket.on("group:message_status_update", handleStatusUpdate);
    socket.on("group:batch_status_update", handleBatchStatusUpdate);
    socket.on("group:pin_updated", handlePinUpdated);
    socket.on("group:poll_updated", handlePollUpdated);
    socket.on("group:settings_updated", handleSettingsUpdated);
    socket.on("group:info_updated", handleInfoUpdated);
    socket.on("group:role_updated", handleRoleUpdated);
    socket.on("group:message_unsent", handleMessageUnsent);
    socket.on("group:message_edited", handleMessageEdited);
    socket.on("group:request_rekey", handleRequestRekey);
    socket.on("group:key_rotated", handleKeyRotated);
    socket.on("group:member_removed", handleMemberRemoved);
    socket.on("group:member_left", handleMemberLeft);
    socket.on("group:member_added", handleMemberAdded);
    socket.on("group:sender_key_distribute", handleSenderKeyReceived);
    socket.on("group:sender_key_received", handleSenderKeyReceived);
    socket.on("group:sender_key_requested", handleSenderKeyRequested);
    socket.on("e2ee:peer_key_updated", handlePeerKeyUpdated);

    return () => {
      if (rekeyTimeoutRef.current) {
        clearTimeout(rekeyTimeoutRef.current);
        rekeyTimeoutRef.current = null;
      }
      socket.off("group:receive_message", handleReceiveMessage);
      socket.off("group:message_status_update", handleStatusUpdate);
      socket.off("group:batch_status_update", handleBatchStatusUpdate);
      socket.off("group:pin_updated", handlePinUpdated);
      socket.off("group:poll_updated", handlePollUpdated);
      socket.off("group:settings_updated", handleSettingsUpdated);
      socket.off("group:info_updated", handleInfoUpdated);
      socket.off("group:role_updated", handleRoleUpdated);
      socket.off("group:message_unsent", handleMessageUnsent);
      socket.off("group:message_edited", handleMessageEdited);
      socket.off("group:request_rekey", handleRequestRekey);
      socket.off("group:key_rotated", handleKeyRotated);
      socket.off("group:member_removed", handleMemberRemoved);
      socket.off("group:member_left", handleMemberLeft);
      socket.off("group:member_added", handleMemberAdded);
      socket.off("group:sender_key_distribute", handleSenderKeyReceived);
      socket.off("group:sender_key_received", handleSenderKeyReceived);
      socket.off("group:sender_key_requested", handleSenderKeyRequested);
      socket.off("e2ee:peer_key_updated", handlePeerKeyUpdated);
      window.removeEventListener("e2ee:peer_key_updated", handleWindowPeerKeyUpdated);
    };
  }, [socket, isConnected, groupId, performRekey]);

  // ── Mark Group Messages as Seen ────────────────────────────────────────────
  useEffect(() => {
    if (!socket || !isConnected || !groupId || !messages.length) return;

    const currentUser = currentUserIdRef.current;

    const checkAndMarkSeen = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }

      const unseen = messages.filter((m) => {
        if (
          m.senderId === currentUser ||
          m.id.startsWith("optimistic-") ||
          m.id.startsWith("sys-") ||
          m.id.startsWith("temp-") ||
          m.isSystem ||
          m.systemEventType
        ) return false;
        const myReceipt = m.receipts?.find((r) => r.userId === currentUser);
        return !myReceipt?.seenAt;
      });

      unseen.forEach((m) => {
        socket.emit("group:mark_seen", {
          groupId,
          messageId: m.id,
        });
      });
    };

    checkAndMarkSeen();
    const visibilityTimeout = setTimeout(checkAndMarkSeen, 300);

    window.addEventListener("focus", checkAndMarkSeen);
    window.addEventListener("click", checkAndMarkSeen);
    document.addEventListener("visibilitychange", checkAndMarkSeen);

    return () => {
      clearTimeout(visibilityTimeout);
      window.removeEventListener("focus", checkAndMarkSeen);
      window.removeEventListener("click", checkAndMarkSeen);
      document.removeEventListener("visibilitychange", checkAndMarkSeen);
    };
  }, [socket, isConnected, groupId, messages]);

  // ── Reactive Group Delivery Receipt Catch-Up (Batched & Deduplicated) ────
  useEffect(() => {
    if (!socket || !isConnected || !groupId || !messages.length) return;

    const currentUser = currentUserIdRef.current;
    const undelivered = messages.filter(
      (m) =>
        m.senderId !== currentUser &&
        !m.id.startsWith("optimistic-") &&
        !m.id.startsWith("sys-") &&
        !m.id.startsWith("temp-") &&
        !m.isSystem &&
        !m.systemEventType &&
        !markedDeliveredSetRef.current.has(m.id) &&
        (!m.receipts ||
          !m.receipts.some(
            (r: any) => r.userId === currentUser && r.deliveredAt
          ))
    );

    if (undelivered.length > 0) {
      const ids = undelivered.map((m) => m.id);
      ids.forEach((id) => markedDeliveredSetRef.current.add(id));
      socket.emit("group:mark_delivered_batch", {
        groupId,
        messageIds: ids,
      });
    }
  }, [socket, isConnected, groupId, messages]);

  // ── Actions ────────────────────────────────────────────────────────────────

  const sendMessage = useCallback(
    async (
      text: string,
      replyToId?: string | null,
      mediaUrl?: string | null,
      mediaType?: string | null,
      mentions?: string[] | null
    ) => {
      if (!socket || !isConnected) throw new Error("Socket disconnected");

      const gKey = groupKeyRef.current;
      const currentUserId = currentUserIdRef.current;
      let ciphertext: string | null = null;
      let nonce: string | null = null;
      let senderKeyIteration: number | null = null;
      let messageType: number = 7;

      // Optimistic message setup
      const optimisticId = `optimistic-${Date.now()}`;
      if (text && currentUserId) {
        sentPlaintextCacheRef.current.set(optimisticId, text);
        void storeDecryptedMessage(currentUserId, optimisticId, text);
      }

      let optimisticReplyTo: QuotedMessage | null = null;
      if (replyToId) {
        const quoted = messagesRef.current.find((m) => m.id === replyToId);
        if (quoted) {
          optimisticReplyTo = {
            id: quoted.id,
            senderId: quoted.senderId,
            senderName: quoted.senderId === currentUserId ? "You" : (quoted.sender?.profile?.displayName || "Member"),
            text: quoted.text,
            mediaUrl: quoted.mediaUrl || null,
            mediaType: quoted.mediaType || null,
          };
        }
      }

      const optimisticMsg: GroupMessage = {
        id: optimisticId,
        groupId,
        senderId: currentUserId,
        text: text || "",
        createdAt: new Date().toISOString(),
        mediaUrl: mediaUrl || undefined,
        mediaType: mediaType || undefined,
        replyToId: replyToId || null,
        replyTo: optimisticReplyTo,
        receipts: [],
        reactions: [],
        mentions: mentions || [],
      };
      setMessages((prev) => [...prev, optimisticMsg]);

      if (text && currentUserId) {
        // Priority 1: Encrypt with Symmetric Shared Group Key (gKey, messageType: 1)
        // This guarantees 100% multi-device synchronization parity with Android Mobile and all group members
        const activeGKey = gKey || (await ensureGroupKey(groupId, currentUserId));
        if (activeGKey) {
          try {
            const enc = await encryptGroupMessage(text, activeGKey);
            ciphertext = enc.ciphertext;
            nonce = enc.nonce;
            messageType = 1;
          } catch (encErr) {
            console.warn("[useGroupChat] Shared group key encryption failed, attempting sender key fallback:", encErr);
          }
        }

        // Priority 2: Signal Sender Key Protocol Fallback (if gKey was unavailable)
        if (!ciphertext) {
          try {
            let mySK = await getStoredSenderKey(groupId, currentUserId, currentUserId);
            const activeMyPubKey = await getUserPublicKey(currentUserId);
            const isKeyNew = !mySK || mySK.identityPublicKey !== activeMyPubKey;

            if (isKeyNew) {
              mySK = generateSenderKey(groupId, currentUserId);
              mySK.identityPublicKey = activeMyPubKey || undefined;
              mySK.distributedTo = [];
            }

            // Dynamic member check: ensure ALL current group members (including self-device) have this sender's key
            const membersRes = await groupService.fetchGroupMembers(groupId);
            const membersList = (membersRes.data as any)?.members || [];
            const targetMembers = membersList;

            const missingMembers = targetMembers.filter(
              (m: any) => !mySK!.distributedTo?.includes(m.userId)
            );

            if (missingMembers.length > 0) {
              const myPrivKey = await getUserPrivateKey(currentUserId);
              if (myPrivKey) {
                const memberUserIds = missingMembers.map((m: any) => m.userId);
                const batchMap = await chatService.fetchBatchKeys(memberUserIds);
                const distributions: any[] = [];
                const chainKeyToDistribute = mySK!.initialChainKey || mySK!.chainKey;

                const myPubKey = await getUserPublicKey(currentUserId);
                for (const m of missingMembers) {
                  const pubKey = batchMap[m.userId]?.[0]?.publicKey || m.publicKey || (m.userId === currentUserId ? myPubKey : null);
                  if (pubKey) {
                    const wrapped = wrapSenderKeyForMember(chainKeyToDistribute, pubKey, myPrivKey);
                    distributions.push({
                      recipientId: m.userId,
                      encryptedKey: wrapped.encryptedKey,
                      nonce: wrapped.nonce,
                      iteration: 0,
                      senderPublicKey: myPubKey,
                      distributorId: currentUserId,
                    });
                  }
                }

                if (distributions.length > 0) {
                  // Both emit over socket AND persist to REST API database table
                  socket.emit("group:sender_key_distribute", {
                    groupId,
                    distributions,
                  });
                  try {
                    await groupService.distributeSenderKeys(groupId, distributions);
                  } catch (distApiErr) {
                    console.warn("[useGroupChat] Failed to sync sender key distributions via REST:", distApiErr);
                  }
                  mySK!.distributedTo = [
                    ...(mySK!.distributedTo || []),
                    ...distributions.map((d) => d.recipientId),
                  ];
                }
              }
            }

            await storeSenderKey(groupId, currentUserId, mySK!, currentUserId);

            const enc = await encryptGroupSenderMessage(groupId, currentUserId, text, currentUserId);
            ciphertext = enc.ciphertext;
            nonce = enc.nonce;
            senderKeyIteration = enc.iteration;
            messageType = 7;
          } catch (skErr) {
            console.warn("[useGroupChat] Sender key encryption failed, falling back to shared group key:", skErr);
          }
        }

        // 3. Fallback to unencrypted text if no keys could be used
        if (!ciphertext && !gKey) {
          ciphertext = text;
          messageType = 1;
        }

        // Register ciphertext and nonce directly into sent message cache and IndexedDB
        if (nonce) {
          setMessages((prev) =>
            prev.map((m) => (m.id === optimisticId ? { ...m, nonce: nonce! } : m))
          );
          sentPlaintextCacheRef.current.set(nonce, text);
          void storeDecryptedMessage(currentUserId, `nonce_${nonce}`, text);
        }
        if (ciphertext) {
          sentPlaintextCacheRef.current.set(ciphertext, text);
          void storeDecryptedMessage(currentUserId, `cipher_${ciphertext}`, text);
        }
      }

      socket.emit(
        "group:send_message",
        {
          groupId,
          ciphertext,
          nonce,
          messageType: messageType || 7,
          senderKeyIteration,
          previewText: text ? text.substring(0, 100) : null,
          mediaUrl: mediaUrl || null,
          mediaType: mediaType || null,
          replyToId: replyToId || null,
          mentions: mentions || [],
        },
        (ack: any) => {
          if (ack?.success && ack?.messageId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === optimisticId
                  ? { ...m, id: ack.messageId, createdAt: ack.createdAt || m.createdAt }
                  : m
              )
            );
            if (text && currentUserId) {
              sentPlaintextCacheRef.current.set(ack.messageId, text);
              void storeDecryptedMessage(currentUserId, ack.messageId, text);
            }
          }
        }
      );
    },
    [socket, isConnected, groupId, currentUserId]
  );



  const pinMessage = useCallback(
    async (messageId: string, durationSeconds?: number) => {
      // Optimistic update
      const targetMsg = messages.find((m) => m.id === messageId);
      if (targetMsg) {
        setPinnedMessages((prev) => [
          {
            id: `opt-pin-${Date.now()}`,
            groupId,
            groupMessageId: messageId,
            pinnedBy: currentUserId,
            pinnedAt: new Date().toISOString(),
            expiresAt: durationSeconds ? new Date(Date.now() + durationSeconds * 1000).toISOString() : null,
            groupMessage: targetMsg as any,
          },
          ...prev.filter((p) => p.groupMessageId !== messageId),
        ]);
      }
      try {
        await groupService.pinMessage(groupId, messageId, durationSeconds);
        const pinsRes = await groupService.fetchPinnedMessages(groupId);
        if (pinsRes.success && pinsRes.data) {
          setPinnedMessages(pinsRes.data);
        }
      } catch (err) {
        // Revert on error
        const pinsRes = await groupService.fetchPinnedMessages(groupId);
        if (pinsRes.success && pinsRes.data) {
          setPinnedMessages(pinsRes.data);
        }
      }
    },
    [groupId, messages, currentUserId]
  );

  const unpinMessage = useCallback(
    async (messageId: string) => {
      // Optimistic update
      setPinnedMessages((prev) => prev.filter((p) => p.groupMessageId !== messageId));
      try {
        await groupService.unpinMessage(groupId, messageId);
        const pinsRes = await groupService.fetchPinnedMessages(groupId);
        if (pinsRes.success && pinsRes.data) {
          setPinnedMessages(pinsRes.data);
        }
      } catch (err) {
        // Revert on error
        const pinsRes = await groupService.fetchPinnedMessages(groupId);
        if (pinsRes.success && pinsRes.data) {
          setPinnedMessages(pinsRes.data);
        }
      }
    },
    [groupId]
  );

  const createPoll = useCallback(
    async (question: string, options: string[], allowMultiple: boolean) => {
      return groupService.createPoll(groupId, question, options, allowMultiple);
    },
    [groupId]
  );

  const votePoll = useCallback(
    async (optionId: string, allowMultiple: boolean) => {
      return groupService.votePoll(groupId, optionId, allowMultiple);
    },
    [groupId]
  );

  const unsendMessage = useCallback(
    async (messageId: string) => {
      return groupService.unsendMessage(groupId, messageId);
    },
    [groupId]
  );

  const editMessage = useCallback(
    async (messageId: string, newText: string) => {
      if (!socket || !isConnected || !groupId) return;
      const formattedText = `__EDITED__:${newText}`;
      const gKey = groupKeyRef.current;
      let ciphertext: string | null = null;
      let nonce: string | null = null;

      if (gKey) {
        try {
          const enc = await encryptGroupMessage(formattedText, gKey);
          ciphertext = enc.ciphertext;
          nonce = enc.nonce;
        } catch (encErr) {
          console.warn("[useGroupChat] Encrypting edited message failed, using plaintext fallback:", encErr);
          ciphertext = formattedText;
          nonce = null;
        }
      } else {
        ciphertext = formattedText;
        nonce = null;
      }

      sentPlaintextCacheRef.current.set(messageId, newText);
      if (nonce) sentPlaintextCacheRef.current.set(nonce, newText);
      if (ciphertext) sentPlaintextCacheRef.current.set(ciphertext, newText);

      const effectiveUserId = currentUserIdRef.current || currentUserId;
      if (effectiveUserId) {
        void storeDecryptedMessage(effectiveUserId, messageId, newText);
        if (nonce) void storeDecryptedMessage(effectiveUserId, `nonce_${nonce}`, newText);
        if (ciphertext) void storeDecryptedMessage(effectiveUserId, `cipher_${ciphertext}`, newText);
      }

      socket.emit("group:edit_message", { groupId, messageId, ciphertext, nonce });

      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, text: newText, isEdited: true } : m))
      );
    },
    [socket, isConnected, groupId, currentUserId]
  );

  const loadMoreMessages = useCallback(async () => {
    if (isLoadingMore || !hasMoreMessages || !groupId) return;
    const oldest = messagesRef.current.find((m) => !m.id.startsWith("optimistic-"));
    if (!oldest) return;

    setIsLoadingMore(true);
    try {
      const res = await groupService.fetchGroupMessages(groupId, oldest.id, 40);
      if (res.success && Array.isArray(res.data)) {
        if (res.data.length < 40) {
          setHasMoreMessages(false);
        }
        if (res.data.length === 0) return;

        const effectiveUserId = currentUserIdRef.current;
        const currentKey = groupKeyRef.current;
        const decryptedBatch: GroupMessage[] = [];

        for (const msg of res.data) {
          let text =
            (msg.id ? sentPlaintextCacheRef.current.get(msg.id) : null) ||
            (msg.nonce ? sentPlaintextCacheRef.current.get(msg.nonce) : null) ||
            (msg.ciphertext ? sentPlaintextCacheRef.current.get(msg.ciphertext) : null);

          if (!text && effectiveUserId) {
            if (msg.id) text = await getDecryptedMessage(effectiveUserId, msg.id);
            if (!text && msg.nonce) text = await getDecryptedMessage(effectiveUserId, `nonce_${msg.nonce}`);
            if (!text && msg.ciphertext) text = await getDecryptedMessage(effectiveUserId, `cipher_${msg.ciphertext}`);
          }

          // Fast-path / Fail-safe previewText recovery (for both self-sent and peer messages)
          if (!text || !isValidPlaintext(text)) {
            const preview =
              msg.previewText ||
              (msg.systemMetadata as any)?.previewText ||
              (msg as any).content ||
              msg.encryptedKeys?.previewText;
            if (preview && isValidPlaintext(preview)) {
              text = preview;
            }
          }

          if (text) {
            const parsed = parseEditedText(text).text;
            sentPlaintextCacheRef.current.set(msg.id, parsed);
            text = parsed;
          } else if (msg.ciphertext && msg.nonce && (msg.senderKeyIteration != null || msg.messageType === 7)) {
            // Priority: Sender Key Protocol Decryption for paginated history (both peers and multi-device self)
            try {
              const targetIter = msg.senderKeyIteration ?? 0;
              const decResult = await decryptGroupSenderMessage(
                groupId,
                msg.senderId,
                msg.ciphertext,
                msg.nonce,
                targetIter,
                effectiveUserId
              );
              text = parseEditedText(decResult.plaintext).text;
              if (text) {
                sentPlaintextCacheRef.current.set(msg.id, text);
                if (effectiveUserId) void storeDecryptedMessage(effectiveUserId, msg.id, text);
              }
            } catch {
              // Fail-safe: try replay derivation with initial chain key
              try {
                const storedSK = await getStoredSenderKey(groupId, msg.senderId, effectiveUserId);
                if (storedSK?.initialChainKey) {
                  const fallbackDec = decryptSenderMessageWithChainKey(
                    storedSK.initialChainKey,
                    0,
                    msg.senderKeyIteration ?? 0,
                    msg.ciphertext,
                    msg.nonce
                  );
                  text = parseEditedText(fallbackDec.plaintext).text;
                  if (text) {
                    sentPlaintextCacheRef.current.set(msg.id, text);
                    if (effectiveUserId) void storeDecryptedMessage(effectiveUserId, msg.id, text);
                  }
                }
              } catch {}
            }
          }

          // Universal fallback to symmetric group key
          if (!text && msg.ciphertext && msg.nonce && currentKey) {
            try {
              const dec = await decryptGroupMessage(msg.ciphertext, msg.nonce, currentKey);
              text = parseEditedText(dec).text;
              sentPlaintextCacheRef.current.set(msg.id, text);
              if (effectiveUserId) void storeDecryptedMessage(effectiveUserId, msg.id, text);
            } catch {
              const preview =
                msg.previewText ||
                (msg.systemMetadata as any)?.previewText ||
                (msg as any).content ||
                msg.encryptedKeys?.previewText;
              text = (preview && isValidPlaintext(preview)) ? preview : "🔒 Encrypted group message";
            }
          } else if (!text && msg.ciphertext && !msg.nonce) {
            text = parseEditedText(msg.ciphertext).text;
          }

          decryptedBatch.push({
            id: msg.id,
            groupId: msg.groupId,
            senderId: msg.senderId,
            text: text || (msg.ciphertext ? "🔒 Encrypted group message" : ""),
            isEdited: msg.isEdited ?? false,
            createdAt: msg.createdAt,
            mediaUrl: msg.mediaUrl,
            mediaType: msg.mediaType,
            sender: msg.sender,
            isDeleted: msg.isDeleted,
            deletedByAdmin: msg.deletedByAdmin,
            isSystem: msg.isSystem,
            systemEventType: msg.systemEventType,
            systemMetadata: msg.systemMetadata,
            replyToId: msg.replyToId ?? null,
            replyTo: msg.replyTo ? {
              id: msg.replyTo.id,
              senderId: msg.replyTo.senderId,
              senderName: msg.replyTo.sender?.profile?.displayName || "Member",
              text: msg.replyTo.text || "",
              mediaUrl: msg.replyTo.mediaUrl,
              mediaType: msg.replyTo.mediaType,
            } : null,
            receipts: msg.receipts || [],
            reactions: msg.reactions || [],
            poll: msg.poll || null,
            mentions: msg.mentions || [],
            previewText: (msg.previewText || (msg.systemMetadata as any)?.previewText) ?? null,
          });
        }

        decryptedBatch.sort(
          (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        );

        setMessages((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const newUnique = decryptedBatch.filter((m) => !existingIds.has(m.id));
          return [...newUnique, ...prev];
        });
      } else {
        setHasMoreMessages(false);
      }
    } catch (err) {
      console.error("[useGroupChat] Error loading more messages:", err);
    } finally {
      setIsLoadingMore(false);
    }
  }, [groupId, isLoadingMore, hasMoreMessages]);



  const myRole = groupDetails?.myRole || "MEMBER";
  const isOwner = myRole === "OWNER" || groupDetails?.createdBy === currentUserId;
  const isAdmin = myRole === "ADMIN" || isOwner;
  const isAnnouncementOnly = groupDetails?.sendMessagesScope === "ONLY_ADMINS" && !isAdmin;

  return {
    messages,
    pinnedMessages,
    groupDetails,
    myRole,
    isAdmin,
    isOwner,
    isAnnouncementOnly,
    typingText,
    isReady,
    error,
    isUploading,
    setIsUploading,
    hasMoreMessages,
    isLoadingMore,
    loadMoreMessages,
    sendMessage,
    startTyping,
    stopTyping,
    toggleReaction,
    pinMessage,
    unpinMessage,
    createPoll,
    votePoll,
    unsendMessage,
    editMessage,
    rekeyGroup: () => performRekey("manual rotation"),
    getGroupKey: () => groupKeyRef.current,
  };
};
