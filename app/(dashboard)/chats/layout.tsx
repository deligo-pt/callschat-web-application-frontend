"use client";

import { ExploreBusinessesModal } from "@/components/business/ExploreBusinessesModal";
import { BusinessFeaturesMenu } from "@/components/business/BusinessFeaturesMenu";
import { ActiveNowTray } from "@/components/chat/ActiveNowTray";
import { NewMessageModal } from "@/components/chat/NewMessageModal";
import { NotificationDropdown } from "@/components/notifications/NotificationDropdown";
import { useSocket } from "@/components/providers/SocketProvider";
import { usePresence } from "@/context/PresenceContext";
import { useUser } from "@/context/UserContext";
import { useContacts } from "@/context/ContactsContext";
import { resolveDisplayName } from "@/utils/resolveDisplayName";
import { cn } from "@/lib/utils";
import { chatService } from "@/services/chat.service";
import { groupService, GroupItem } from "@/services/group.service";
import notificationService from "@/services/notification.service";
import {
  getPeerConversations,
  getPeerIdForConversation,
  registerPeerConversation,
} from "@/utils/siblingConversations";
import { useGroupStore } from "@/hooks/useGroupStore";
import { decryptMessage, decryptGroupMessage } from "@/utils/crypto";
import { decryptGroupNotification } from "@/utils/notificationPreview";
import { getUserPrivateKey, getUserPublicKey, getDecryptedMessage, storeDecryptedMessage, getStoredGroupKey, getStoredSenderKey, storeSenderKey } from "@/utils/keyStore";
import { wrapSenderKeyForMember } from "@/utils/senderKeyEngine";
import { getOptimizedImageUrl } from "@/utils/image";
import { AvatarImage } from "@/components/ui/AvatarImage";
import { formatGroupPreviewText } from "@/lib/group-preview";
import { VerifiedBadge } from "@/components/ui/VerifiedBadge";
import { motion } from "framer-motion";
import { Building2, Heart, Megaphone, MessageSquare, Search, Trash2, UserPlus, Check, CheckCheck, Clock, MessageSquarePlus, X, Filter, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useCallback, useEffect, useState, useRef, useMemo } from "react";
import { announcementService } from "@/services/announcement.service";
import { ConversationContextMenu } from "@/components/chat/ConversationContextMenu";
import { ContactService } from "@/services/contact.service";
import { toast } from "sonner";

interface Conversation {
  id: string;
  updatedAt: string;
  otherUserId: string | null;
  otherUserName: string;
  otherUserAvatar: string | null;
  otherUserOnline: boolean;
  isVerified?: boolean;
  accountType?: string;
  isGroup?: boolean;
  isOfficial?: boolean;
  groupName?: string | null;
  groupAvatar?: string | null;
  memberCount?: number;
  myRole?: string;
  isMuted?: boolean;
  isFavourite?: boolean;
  context?: string;
  workspaceId?: string | null;
  unreadCount?: number;
  lastMessage: {
    id: string;
    senderId: string;
    senderName?: string | null;
    ciphertext: string | null;
    nonce: string | null;
    /** Set when the message belongs to a B2C support ticket (plaintext; no E2EE). */
    ticketId?: string | null;
    mediaType: string | null;
    mediaUrl?: string | null;
    isSystem?: boolean;
    systemEventType?: string | null;
    systemMetadata?: any;
    pollQuestion?: string | null;
    previewText?: string | null;
    messageType?: number | null;
    encryptedKeys?: any;
    isDeleted?: boolean;
    receipts?: Array<{ id?: string; userId: string; deliveredAt?: string | null; seenAt?: string | null }>;
    createdAt: string;
  } | null;
}

function ChatsLayoutContent({ children }: { children: React.ReactNode }) {
  const [searchQuery, setSearchQuery] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string>("");
  const [conversationToDelete, setConversationToDelete] = useState<string | null>(null);
  const [conversationToLeave, setConversationToLeave] = useState<string | null>(null);
  const [conversationToClear, setConversationToClear] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [favoriteUserIds, setFavoriteUserIds] = useState<Set<string>>(new Set());
  const [isExploreOpen, setIsExploreOpen] = useState(false);
  const [isNewMessageOpen, setIsNewMessageOpen] = useState(false);
  const [decryptedPreviews, setDecryptedPreviews] = useState<Record<string, string>>({});
  const decryptedPreviewsRef = useRef<Record<string, string>>({});
  useEffect(() => {
    decryptedPreviewsRef.current = decryptedPreviews;
  }, [decryptedPreviews]);
  const failedDecryptionsRef = useRef<Set<string>>(new Set());

  // Per-conversation typing state: set of conversationIds where someone is typing
  const [typingConvIds, setTypingConvIds] = useState<Set<string>>(new Set());
  // Tracks the last time the user read each conversation (persisted to localStorage)
  const [lastReadMap, setLastReadMap] = useState<Record<string, string>>({});
  // Real-time unread counts per conversation (incremented on new messages, cleared on seen)
  const [realtimeUnreadCounts, setRealtimeUnreadCounts] = useState<Record<string, number>>({});
  // Official Announcements state
  const [latestAnnouncement, setLatestAnnouncement] = useState<any>(null);
  const [unreadOfficialCount, setUnreadOfficialCount] = useState<number>(0);
  const pathname = usePathname();
  const router = useRouter();
  // Read the "view" query param once (frozen) — only needed to decide which sidebar to show.
  // Using useSearchParams() is SSR-safe; useState initializer freezes the value so
  // subsequent query-param changes (e.g. ?recipientId=xxx) don't re-render this layout.
  const searchParams = useSearchParams();

  // Real-time presence — comes from the global PresenceProvider.
  const { isUserOnline } = usePresence();
  const { currentMode } = useUser();
  const { getContact } = useContacts();
  const { socket } = useSocket();
  const currentUserIdRef = React.useRef(currentUserId);
  useEffect(() => { currentUserIdRef.current = currentUserId; }, [currentUserId]);
  const pathnameRef = React.useRef(pathname);
  useEffect(() => { pathnameRef.current = pathname; }, [pathname]);
  const getContactRef = React.useRef(getContact);
  useEffect(() => { getContactRef.current = getContact; }, [getContact]);
  const isUserOnlineRef = React.useRef(isUserOnline);
  useEffect(() => { isUserOnlineRef.current = isUserOnline; }, [isUserOnline]);
  const conversationsRef = React.useRef<Conversation[]>([]);
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);

  // Helpers to persist incoming 1:1 threads omitted by GET /conversations (e.g. PERSONAL <-> BUSINESS split)
  // Auto-prunes as soon as the backend returns the conversation in GET /conversations.
  const getUnlistedStorageKey = (uid: string) => `callschat_unlisted_convs_${uid}`;

  const loadUnlistedConversations = useCallback((uid: string): Conversation[] => {
    if (typeof window === "undefined" || !uid) return [];
    try {
      const raw = localStorage.getItem(getUnlistedStorageKey(uid));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as Conversation[]) : [];
    } catch {
      return [];
    }
  }, []);

  const saveUnlistedConversation = useCallback((uid: string, conv: Conversation) => {
    if (typeof window === "undefined" || !uid || !conv.id) return;
    try {
      const existing = loadUnlistedConversations(uid);
      const filtered = existing.filter((c) => c.id !== conv.id);
      const next = [conv, ...filtered].slice(0, 30);
      localStorage.setItem(getUnlistedStorageKey(uid), JSON.stringify(next));
      if (conv.otherUserId) {
        sessionStorage.setItem(`active_peer_${conv.id}`, conv.otherUserId);
        registerPeerConversation(uid, conv.otherUserId, conv.id);
      }
    } catch {
      // Ignore localStorage quota/security errors
    }
  }, [loadUnlistedConversations]);

  const pruneListedConversations = useCallback((uid: string, serverIds: Set<string>): Conversation[] => {
    const cached = loadUnlistedConversations(uid);
    if (cached.length === 0) return [];
    const remaining = cached.filter((c) => !serverIds.has(c.id));
    if (remaining.length !== cached.length && typeof window !== "undefined") {
      try {
        if (remaining.length === 0) {
          localStorage.removeItem(getUnlistedStorageKey(uid));
        } else {
          localStorage.setItem(getUnlistedStorageKey(uid), JSON.stringify(remaining));
        }
      } catch {
        // Ignore storage errors
      }
    }
    return remaining;
  }, [loadUnlistedConversations]);

  const basePath = pathname.startsWith("/business") ? "/business/chats" : "/chats";
  const isRootChatsPage = pathname === basePath;

  // Parse JWT to get current user ID
  const parseJwt = (token: string) => {
    try {
      const base64Url = token.split(".")[1];
      const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
      const jsonPayload = decodeURIComponent(
        window.atob(base64).split("").map((c) =>
          "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2)
        ).join("")
      );
      return JSON.parse(jsonPayload);
    } catch {
      return null;
    }
  };

  const fetchData = useCallback(async () => {
    try {
      const token = localStorage.getItem("accessToken");
      if (!token) {
        setIsLoading(false);
        return;
      }

      // Get current user ID from token
      const decoded = parseJwt(token);
      const myId = decoded?.sub || decoded?.id || "";
      setCurrentUserId(myId);

      // Fetch 1v1 conversations, groups, official announcements, and notifications in parallel
      const [convsRes, groupsRes, latestAnnRes, unreadAnnRes, notificationsRes] = await Promise.all([
        chatService.fetchMyConversations().catch(() => ({ success: false, data: [] })),
        groupService.fetchMyGroups().catch(() => ({ success: false, data: [] })),
        announcementService.getLatestAnnouncement().catch(() => ({ success: false, data: null })),
        announcementService.getUnreadCount().catch(() => ({ success: false, data: { unreadCount: 0 } })),
        notificationService.getNotifications(1, 50, "all").catch(() => null),
      ]);

      if (latestAnnRes?.success && latestAnnRes.data) {
        setLatestAnnouncement(latestAnnRes.data);
      }
      if (unreadAnnRes?.success && unreadAnnRes.data) {
        setUnreadOfficialCount(unreadAnnRes.data.unreadCount);
      }

      const directConvs: Conversation[] = (convsRes?.success && Array.isArray(convsRes?.data))
        ? convsRes.data.map((c: any) => ({
            ...c,
            isMuted: c.isMuted ?? false,
          }))
        : [];
      const groupConvs: Conversation[] = (groupsRes?.success && Array.isArray(groupsRes?.data))
        ? groupsRes.data.map((g: GroupItem) => {
            const lastActivity = g.lastMessage?.createdAt
              ? Math.max(new Date(g.updatedAt).getTime(), new Date(g.lastMessage.createdAt).getTime())
              : new Date(g.updatedAt).getTime();

            return {
              id: g.id,
              updatedAt: new Date(lastActivity).toISOString(),
              otherUserId: null,
              otherUserName: g.name,
              otherUserAvatar: g.avatarUrl,
              otherUserOnline: false,
              isGroup: true,
              groupName: g.name,
              groupAvatar: g.avatarUrl,
              memberCount: g.memberCount,
              myRole: g.myRole,
              isFavourite: g.isFavourite,
              isMuted: g.isMuted,
              context: (g as any).context,
              workspaceId: (g as any).workspaceId,
              lastMessage: g.lastMessage
                ? {
                    id: g.lastMessage.id,
                    senderId: g.lastMessage.senderId,
                    senderName: g.lastMessage.senderName,
                    ciphertext: g.lastMessage.ciphertext,
                    nonce: g.lastMessage.nonce,
                    mediaType: g.lastMessage.mediaType,
                    mediaUrl: g.lastMessage.mediaUrl,
                    isSystem: g.lastMessage.isSystem,
                    systemEventType: g.lastMessage.systemEventType,
                    systemMetadata: g.lastMessage.systemMetadata,
                    previewText: (g.lastMessage as any).previewText || (g.lastMessage.systemMetadata as any)?.previewText || null,
                    pollQuestion: g.lastMessage.pollQuestion,
                    receipts: g.lastMessage.receipts,
                    createdAt: g.lastMessage.createdAt,
                  }
                : null,
            };
          })
        : [];

      const groupIdSet = new Set<string>(groupConvs.map((g) => g.id));
      const serverIds = new Set<string>([
        ...directConvs.map((c) => c.id),
        ...groupIdSet,
      ]);

      // Register all listed non-workspace 1:1 conversations under their peerId
      if (myId) {
        for (const c of directConvs) {
          if (c.otherUserId && !c.workspaceId) {
            registerPeerConversation(myId, c.otherUserId, c.id);
          }
        }
      }

      // Discover unlisted 1:1 sibling threads from MESSAGE notifications (fresh sessions / cross-account split)
      interface NotificationSeed {
        routeId: string;
        issuerId: string | null;
        issuerName: string;
        issuerAvatar: string | null;
        unreadCount: number;
      }
      const notifSeeds = new Map<string, NotificationSeed>();
      const notifList = notificationsRes?.data?.notifications || [];
      for (const n of notifList) {
        if (n.type !== "MESSAGE" || !n.routeId) continue;
        if (groupIdSet.has(n.routeId)) continue;
        try {
          if (typeof window !== "undefined" && localStorage.getItem(`is_group_${n.routeId}`) === "true") {
            continue;
          }
        } catch {}

        const issuerId = n.issuerId || n.issuer?.id || null;
        if (myId && issuerId) {
          registerPeerConversation(myId, issuerId, n.routeId);
        }

        if (!serverIds.has(n.routeId)) {
          const existingSeed = notifSeeds.get(n.routeId);
          if (existingSeed) {
            if (!n.isRead) existingSeed.unreadCount += 1;
          } else if (notifSeeds.size < 10) {
            const contact = issuerId ? getContactRef.current(issuerId) : undefined;
            const resolved = issuerId
              ? resolveDisplayName(
                  {
                    userId: issuerId,
                    phone: contact?.phoneNumber,
                    profileDisplayName:
                      contact?.customName ||
                      contact?.displayName ||
                      n.issuer?.profile?.displayName ||
                      n.issuer?.profile?.username,
                  },
                  contact
                )
              : null;
            notifSeeds.set(n.routeId, {
              routeId: n.routeId,
              issuerId,
              issuerName: resolved?.title || n.issuer?.profile?.displayName || "Chat",
              issuerAvatar: contact?.avatarUrl || n.issuer?.profile?.avatarUrl || null,
              unreadCount: n.isRead ? 0 : 1,
            });
          }
        }
      }

      const notifUnlistedConvs: Conversation[] = [];
      if (notifSeeds.size > 0) {
        const seedEntries = Array.from(notifSeeds.values());
        const latestResults = await Promise.all(
          seedEntries.map((s) => chatService.fetchHistory(s.routeId, undefined, 1).catch(() => null))
        );
        seedEntries.forEach((seed, idx) => {
          const res = latestResults[idx];
          const rawMsgs = res?.success && res?.data
            ? (Array.isArray(res.data) ? res.data : res.data.messages)
            : null;
          const latestMsg = Array.isArray(rawMsgs) && rawMsgs.length > 0 ? rawMsgs[0] : null;
          if (!latestMsg || latestMsg.ticketId) return;
          const synthesized: Conversation = {
            id: seed.routeId,
            updatedAt: latestMsg.createdAt || new Date().toISOString(),
            otherUserId: seed.issuerId,
            otherUserName: seed.issuerName,
            otherUserAvatar: seed.issuerAvatar,
            otherUserOnline: seed.issuerId ? isUserOnlineRef.current(seed.issuerId) : false,
            unreadCount: seed.unreadCount,
            lastMessage: {
              id: latestMsg.id,
              senderId: latestMsg.senderId || seed.issuerId || "",
              ciphertext: latestMsg.ciphertext || null,
              nonce: latestMsg.nonce || null,
              mediaType: latestMsg.mediaType || null,
              mediaUrl: latestMsg.mediaUrl || null,
              previewText:
                latestMsg.previewText || (latestMsg.encryptedKeys as any)?.previewText || null,
              messageType: latestMsg.messageType ?? 2,
              encryptedKeys: latestMsg.encryptedKeys || null,
              isDeleted: Boolean(latestMsg.isDeleted),
              receipts: latestMsg.receipts || [],
              createdAt: latestMsg.createdAt || new Date().toISOString(),
            },
          };
          notifUnlistedConvs.push(synthesized);
          if (myId) {
            saveUnlistedConversation(myId, synthesized);
          }
        });
      }

      const cachedUnlisted = myId ? pruneListedConversations(myId, serverIds) : [];
      const unlistedById = new Map<string, Conversation>();
      for (const c of cachedUnlisted) {
        unlistedById.set(c.id, c);
      }
      for (const c of notifUnlistedConvs) {
        unlistedById.set(c.id, c);
      }

      // Merge unlisted sibling 1:1 threads sharing the same peer into the primary listed row
      const primaryByPeerId = new Map<string, Conversation>();
      const clonedDirectConvs = directConvs.map((c) => ({ ...c }));
      for (const c of clonedDirectConvs) {
        if (c.otherUserId && !c.workspaceId && !primaryByPeerId.has(c.otherUserId)) {
          primaryByPeerId.set(c.otherUserId, c);
        }
      }

      const standaloneUnlisted: Conversation[] = [];
      for (const unlisted of unlistedById.values()) {
        const primary =
          unlisted.otherUserId && !unlisted.workspaceId
            ? primaryByPeerId.get(unlisted.otherUserId)
            : undefined;
        if (primary && unlisted.otherUserId) {
          if (myId) {
            registerPeerConversation(myId, unlisted.otherUserId, unlisted.id);
          }
          if (
            unlisted.lastMessage &&
            new Date(unlisted.updatedAt).getTime() > new Date(primary.updatedAt).getTime()
          ) {
            primary.lastMessage = unlisted.lastMessage;
            primary.updatedAt = unlisted.updatedAt;
          }
          primary.unreadCount = (primary.unreadCount || 0) + (unlisted.unreadCount || 0);
        } else {
          standaloneUnlisted.push(unlisted);
        }
      }

      const merged = [...clonedDirectConvs, ...groupConvs, ...standaloneUnlisted].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      );

      // ── IndexedDB Fast Seed for Decrypted Previews ──
      // Before setting conversations, check IndexedDB cache for already-decrypted
      // messages so there is ZERO flash of "Encrypted message" on initial render.
      if (myId) {
        const cachedMap: Record<string, string> = {};
        for (const c of merged) {
          const msg = c.lastMessage;
          if (!msg) continue;
          let plain: string | null = null;
          if (msg.nonce) {
            plain = await getDecryptedMessage(myId, `nonce_${msg.nonce}`);
          }
          if (!plain && msg.id) {
            plain = await getDecryptedMessage(myId, msg.id);
          }
          if (!plain && (msg.previewText || msg.encryptedKeys?.previewText)) {
            plain = msg.previewText || msg.encryptedKeys?.previewText;
          }
          if (!plain && msg.ticketId && msg.ciphertext) {
            plain = msg.ciphertext;
          }
          if (plain) {
            cachedMap[c.id] = plain;
            if (msg.id) cachedMap[msg.id] = plain;
          }
        }
        if (Object.keys(cachedMap).length > 0) {
          setDecryptedPreviews((prev) => ({ ...prev, ...cachedMap }));
        }
      }

      setConversations(merged);
    } catch (error) {
      console.error("Failed to fetch chat data", error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();

    const handleWorkspaceChange = () => {
      setIsLoading(true);
      fetchData();
    };
    const handleKeysRestored = () => {
      console.log("[ChatsLayout] Detected e2ee:keys_restored event, re-fetching conversation list...");
      fetchData();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("workspaceModeChanged", handleWorkspaceChange);
      window.addEventListener("e2ee:keys_restored", handleKeysRestored);
      return () => {
        window.removeEventListener("workspaceModeChanged", handleWorkspaceChange);
        window.removeEventListener("e2ee:keys_restored", handleKeysRestored);
      };
    }
  }, [fetchData, currentMode]);

  useEffect(() => {
    const handleDecrypted = (e: any) => {
      const { messageId, conversationId, text } = e.detail || {};
      if (conversationId && text) {
        setDecryptedPreviews((prev) => ({
          ...prev,
          [conversationId]: text,
          ...(messageId ? { [messageId]: text } : {}),
        }));
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("chat:message_decrypted", handleDecrypted);
      return () => window.removeEventListener("chat:message_decrypted", handleDecrypted);
    }
  }, []);

  // Real-time socket listener for official broadcasts
  useEffect(() => {
    if (!socket) return;
    const handleNewAnnouncement = (ann: any) => {
      setLatestAnnouncement(ann);
      setUnreadOfficialCount((prev) => prev + 1);
    };
    socket.on("announcement:new", handleNewAnnouncement);
    return () => {
      socket.off("announcement:new", handleNewAnnouncement);
    };
  }, [socket]);

  // Clear unread count when opening official channel
  useEffect(() => {
    if (pathname === "/chats/official" || pathname === `${basePath}/official`) {
      setUnreadOfficialCount(0);
    }
  }, [pathname, basePath]);

  // Load the last-read timestamps from localStorage so unread badges survive page refreshes.
  const pathnameConvSegment =
    pathname.split('/chats/')[1]?.split('?')[0] ||
    pathname.split('/groups/')[1]?.split('?')[0] ||
    '';
  const prevConvSegmentRef = React.useRef('');
  useEffect(() => {
    try {
      const raw = localStorage.getItem("lastReadMap");
      if (raw) setLastReadMap(JSON.parse(raw));
    } catch {
      // ignore parse errors
    }
    // Clear the real-time badge for the currently active conversation/group and its peer siblings
    if (pathnameConvSegment) {
      const myId = currentUserIdRef.current;
      const peerId = myId ? getPeerIdForConversation(myId, pathnameConvSegment) : null;
      const peerConvIds = myId && peerId ? getPeerConversations(myId, peerId) : [pathnameConvSegment];
      setRealtimeUnreadCounts((prev) => {
        const next = { ...prev, [pathnameConvSegment]: 0 };
        for (const cid of peerConvIds) {
          next[cid] = 0;
        }
        return next;
      });
    }
    const prevSegment = prevConvSegmentRef.current;
    prevConvSegmentRef.current = pathnameConvSegment;
    if (pathnameConvSegment !== prevSegment) {
      fetchData();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathnameConvSegment]);

  // Subscribe socket to all active conversation and group rooms so real-time updates reach the sidebar
  useEffect(() => {
    if (!socket || conversations.length === 0) return;
    conversations.forEach((conv) => {
      if (conv.isOfficial) return;
      if (conv.isGroup) {
        socket.emit("group:join_room", { groupId: conv.id });
      } else {
        socket.emit("chat:join_room", { conversationId: conv.id });
      }
    });
  }, [socket, conversations]);

  // Listen for real-time incoming or sent messages to auto-update the most recent message in the sidebar
  useEffect(() => {
    if (!socket) return;

    const handleNewMessage = (payload: any) => {
      // Update the last message in the conversation list in-place (no full refetch)
      const convId = payload.conversationId;
      if (!convId) {
        fetchData();
        return;
      }

      // Increment real-time unread count if not currently viewing this conversation or its peer sibling
      const activeConvId = pathnameRef.current.split('/chats/')[1]?.split('?')[0];
      const senderId = payload.senderId || payload.sender?.id;
      const myId = currentUserIdRef.current;
      const activePeerId =
        activeConvId && myId ? getPeerIdForConversation(myId, activeConvId) : null;
      const activePeerConvIds =
        activePeerId && myId ? getPeerConversations(myId, activePeerId) : [];
      const isViewingPeer = Boolean(
        activeConvId &&
          (activeConvId === convId ||
            activePeerConvIds.includes(convId) ||
            (senderId && activePeerId === senderId))
      );
      if (senderId && senderId !== myId && !isViewingPeer) {
        const directMatch = conversationsRef.current.find((c) => c.id === convId);
        const peerMatch =
          !directMatch && !payload.ticketId
            ? conversationsRef.current.find(
                (c) => !c.isGroup && !c.isOfficial && !c.workspaceId && c.otherUserId === senderId
              )
            : undefined;
        const badgeConvId = directMatch?.id || peerMatch?.id || convId;
        setRealtimeUnreadCounts((prev) => ({
          ...prev,
          [badgeConvId]: (prev[badgeConvId] || 0) + 1,
        }));
      }

      const incomingLastMessage = {
        id: payload.id || '',
        senderId: senderId || '',
        ciphertext: payload.ciphertext || null,
        nonce: payload.nonce || null,
        mediaType: payload.mediaType || null,
        mediaUrl: payload.mediaUrl || null,
        previewText: payload.previewText || (payload.encryptedKeys as any)?.previewText || null,
        messageType: payload.messageType ?? 2,
        encryptedKeys: payload.encryptedKeys || null,
        isDeleted: false,
        receipts: payload.receipts || [],
        createdAt: payload.createdAt || new Date().toISOString(),
      };

      // Update the last message inline, or merge/surface unlisted incoming 1:1 thread immediately
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === convId);
        if (idx === -1) {
          const myId = currentUserIdRef.current;
          // If this is an incoming 1:1 message for a thread omitted by GET /conversations:
          if (!payload.ticketId && senderId && senderId !== myId) {
            const peerIdx = prev.findIndex(
              (c) => !c.isGroup && !c.isOfficial && !c.workspaceId && c.otherUserId === senderId
            );
            if (peerIdx !== -1) {
              if (myId) {
                registerPeerConversation(myId, senderId, convId);
              }
              const updated = [...prev];
              const existingPeerConv = updated[peerIdx];
              updated[peerIdx] = {
                ...existingPeerConv,
                updatedAt: incomingLastMessage.createdAt,
                lastMessage: incomingLastMessage,
              };
              const [moved] = updated.splice(peerIdx, 1);
              return [moved, ...updated];
            }

            const contact = getContactRef.current(senderId);
            const resolved = resolveDisplayName(
              {
                userId: senderId,
                phone: contact?.phoneNumber,
                profileDisplayName:
                  contact?.customName ||
                  contact?.displayName ||
                  payload.sender?.profile?.displayName ||
                  payload.sender?.profile?.username,
              },
              contact
            );
            const synthesizedConv: Conversation = {
              id: convId,
              updatedAt: incomingLastMessage.createdAt,
              otherUserId: senderId,
              otherUserName: resolved.title || payload.sender?.profile?.displayName || "Chat",
              otherUserAvatar: contact?.avatarUrl || payload.sender?.profile?.avatarUrl || null,
              otherUserOnline: isUserOnlineRef.current(senderId),
              isVerified: Boolean(contact?.isVerified),
              accountType: (contact as any)?.accountType || "USER",
              lastMessage: incomingLastMessage,
            };
            if (myId) {
              saveUnlistedConversation(myId, synthesizedConv);
            }
            fetchData();
            return [synthesizedConv, ...prev];
          }
          // New conversation — do a full refetch
          fetchData();
          return prev;
        }
        const updated = [...prev];
        const nextConv: Conversation = {
          ...updated[idx],
          updatedAt: incomingLastMessage.createdAt,
          lastMessage: incomingLastMessage,
        };
        updated[idx] = nextConv;
        const myId = currentUserIdRef.current;
        if (myId && loadUnlistedConversations(myId).some((c) => c.id === convId)) {
          saveUnlistedConversation(myId, nextConv);
        }
        // Move to top (WhatsApp behaviour: most recent conversation floats up)
        const [moved] = updated.splice(idx, 1);
        return [moved, ...updated];
      });

      // ── Inline realtime preview decryption ──────────────────────────────
      // Immediately decrypt the incoming message text so the sidebar preview
      // never shows "🔒 Encrypted message" — exactly like WhatsApp Web.
      if (!payload.mediaType && payload.ciphertext) {
        (async () => {
          const myId = currentUserIdRef.current;
          if (!myId) return;
          const msgId = payload.id;
          const msgNonce = payload.nonce;

          // 1. Check IndexedDB persistent cache first (instant — no crypto)
          let plain: string | null = null;
          let cameFromPreview = false;
          if (msgId) plain = await getDecryptedMessage(myId, msgId);
          if (!plain && msgNonce) plain = await getDecryptedMessage(myId, `nonce_${msgNonce}`);

          // 2. Use previewText if the sender attached one (fast UI preview only — NEVER persist to IndexedDB)
          const preview = payload.previewText || (payload.encryptedKeys as any)?.previewText;
          if (!plain && preview) {
            plain = preview;
            cameFromPreview = true;
          }

          // 3. Full pairwise decryption (online, uses fetched peer key)
          if (!plain && msgNonce) {
            try {
              const myPrivKey = await getUserPrivateKey(myId);
              const myPubKey = await getUserPublicKey(myId);
              if (myPrivKey) {
                const senderId = payload.senderId || payload.sender?.id;
                const targetUserId =
                  senderId === myId ? null : senderId;
                if (targetUserId) {
                  const res = await chatService.fetchRecipientKey(targetUserId);
                  let peerKeys: string[] = [];
                  if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
                    peerKeys = res.data.map((d: { publicKey: string }) => d.publicKey);
                  } else if (res?.success && res?.data?.publicKey) {
                    peerKeys = [res.data.publicKey];
                  }
                  for (const k of peerKeys) {
                    try {
                      plain = await decryptMessage(payload.ciphertext, msgNonce, k, myPrivKey);
                      if (plain) break;
                    } catch {}
                  }
                  // Own-key fallback (key rotation recovery)
                  if (!plain && myPubKey) {
                    try {
                      plain = await decryptMessage(payload.ciphertext, msgNonce, myPubKey, myPrivKey);
                    } catch {}
                  }
                }
              }
            } catch {}
          }

          // 4. Persist to IndexedDB ONLY when truly decrypted (never cache truncated 100-char previewText)
          if (plain) {
            if (!cameFromPreview) {
              if (msgId) void storeDecryptedMessage(myId, msgId, plain);
              if (msgNonce) void storeDecryptedMessage(myId, `nonce_${msgNonce}`, plain);
            }
            setDecryptedPreviews((prev) => ({
              ...prev,
              ...(msgId ? { [msgId]: plain! } : {}),
              [convId]: plain!,
            }));
          }
        })();
      }
    };

    const handleConversationSeen = (payload: any) => {
      // If the current user is the one who saw messages, clear their unread count for that conv
      const convId = payload.conversationId;
      if (!convId) return;

      // Clear unread badge if it's the current user reading OR if we just read it
      if (payload.userId === currentUserIdRef.current) {
        const myId = currentUserIdRef.current;
        const peerId = myId ? getPeerIdForConversation(myId, convId) : null;
        const peerConvIds = myId && peerId ? getPeerConversations(myId, peerId) : [convId];
        setRealtimeUnreadCounts((prev) => {
          const next: Record<string, number> = { ...prev, [convId]: 0 };
          for (const cid of peerConvIds) {
            next[cid] = 0;
          }
          return next;
        });
        // Also update lastReadMap so hasUnread returns false
        const now = new Date().toISOString();
        setLastReadMap((prev) => {
          const next: Record<string, string> = { ...prev, [convId]: now };
          for (const cid of peerConvIds) {
            next[cid] = now;
          }
          return next;
        });
      } else {
        // Opposing user saw our messages — update outgoing lastMessage receipts to SEEN
        setConversations((prev) => {
          const idx = prev.findIndex((c) => c.id === convId);
          if (idx === -1) return prev;

          const conv = prev[idx];
          if (!conv.lastMessage || conv.lastMessage.senderId !== currentUserIdRef.current) {
            return prev;
          }

          const now = new Date().toISOString();
          const receipts = [...(conv.lastMessage.receipts || [])];
          const rIdx = receipts.findIndex((r) => r.userId === payload.userId);
          if (rIdx !== -1) {
            receipts[rIdx] = {
              ...receipts[rIdx],
              deliveredAt: receipts[rIdx].deliveredAt || now,
              seenAt: now,
            };
          } else {
            receipts.push({
              id: Math.random().toString(),
              userId: payload.userId,
              deliveredAt: now,
              seenAt: now,
            });
          }

          const updated = [...prev];
          updated[idx] = {
            ...conv,
            lastMessage: {
              ...conv.lastMessage,
              receipts,
            },
          };
          return updated;
        });
      }
    };

    const handleStatusUpdate = (payload: any) => {
      const convId = payload.conversationId;
      if (!convId) return;

      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === convId);
        if (idx === -1) return prev;

        const conv = prev[idx];
        if (!conv.lastMessage || (payload.messageId && conv.lastMessage.id !== payload.messageId)) {
          return prev;
        }

        const newDeliveredAt =
          payload.status === "DELIVERED"
            ? payload.timestamp
            : payload.status === "SEEN" && payload.deliveredAt
            ? payload.deliveredAt
            : payload.status === "SEEN"
            ? payload.timestamp
            : null;
        const newSeenAt = payload.status === "SEEN" ? payload.timestamp : null;

        const receipts = [...(conv.lastMessage.receipts || [])];
        const rIdx = receipts.findIndex((r) => r.userId === payload.userId);
        if (rIdx !== -1) {
          receipts[rIdx] = {
            ...receipts[rIdx],
            deliveredAt: newDeliveredAt ?? receipts[rIdx].deliveredAt,
            seenAt: newSeenAt ?? receipts[rIdx].seenAt,
          };
        } else {
          receipts.push({
            id: Math.random().toString(),
            userId: payload.userId,
            deliveredAt: newDeliveredAt,
            seenAt: newSeenAt,
          });
        }

        const updated = [...prev];
        updated[idx] = {
          ...conv,
          lastMessage: {
            ...conv.lastMessage,
            receipts,
          },
        };
        return updated;
      });
    };

    // Also re-fetch when a message is unsent so the sidebar falls back
    const handleUnsent = () => { fetchData(); };

    const handleGroupMessage = (payload: any) => {
      const groupId = payload.groupId;
      if (!groupId) {
        fetchData();
        return;
      }

      // Increment real-time unread count if not currently viewing this group AND not from self-device
      const activeGroupId = pathnameRef.current.split('/groups/')[1]?.split('?')[0];
      const senderId = payload.senderId || payload.sender?.id;
      const isSelfDevice = payload.isSelfDevice || senderId === currentUserIdRef.current;
      if (!isSelfDevice && activeGroupId !== groupId) {
        setRealtimeUnreadCounts((prev) => ({
          ...prev,
          [groupId]: (prev[groupId] || 0) + 1,
        }));
      }

      const lastMsgObj = {
        id: payload.id || '',
        senderId: senderId || '',
        senderName: payload.sender?.profile?.displayName || payload.sender?.profile?.username || null,
        ciphertext: payload.ciphertext || null,
        nonce: payload.nonce || null,
        mediaType: payload.mediaType || null,
        mediaUrl: payload.mediaUrl || null,
        isDeleted: false,
        createdAt: payload.createdAt || new Date().toISOString(),
      };

      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === groupId);
        if (idx === -1) {
          fetchData();
          return prev;
        }
        const updated = [...prev];
        const existing = updated[idx];
        updated[idx] = {
          ...existing,
          updatedAt: payload.createdAt || new Date().toISOString(),
          lastMessage: lastMsgObj,
        };
        const [moved] = updated.splice(idx, 1);
        return [moved, ...updated];
      });

      // Synchronize useGroupStore so other group views stay up to date
      useGroupStore.getState().updateGroupMessageTimestamp(
        groupId,
        payload.text || payload.content || payload.message,
        lastMsgObj
      );

      // Proactively mark delivered in background so sender receives double ticks
      if (socket && payload.id && payload.senderId && payload.senderId !== currentUserIdRef.current) {
        socket.emit("group:mark_delivered", {
          groupId,
          messageId: payload.id,
        });
      }

      if (payload.text || payload.content || payload.message) {
        const text = payload.text || payload.content || payload.message;
        setDecryptedPreviews((prev) => ({
          ...prev,
          ...(payload.id ? { [payload.id]: text } : {}),
          [groupId]: text,
        }));
      } else if (!payload.mediaType && payload.ciphertext) {
        (async () => {
          const myId = currentUserIdRef.current;
          if (!myId) return;
          try {
            const plain = await decryptGroupNotification(payload, myId);
            if (plain && !plain.startsWith("🔒")) {
              setDecryptedPreviews((prev) => ({
                ...prev,
                ...(payload.id ? { [payload.id]: plain } : {}),
                [groupId]: plain,
              }));
            }
          } catch {}
        })();
      }
    };

    const handleTypingStart = (payload: { conversationId: string; userId: string }) => {
      setTypingConvIds((prev) => {
        const next = new Set(prev);
        next.add(payload.conversationId);
        return next;
      });
    };

    const handleTypingStop = (payload: { conversationId: string; userId: string }) => {
      setTypingConvIds((prev) => {
        const next = new Set(prev);
        next.delete(payload.conversationId);
        return next;
      });
    };

    socket.on("chat:receive_message", handleNewMessage);
    socket.on("group:receive_message", handleGroupMessage);
    socket.on("chat:message_unsent", handleUnsent);
    socket.on("chat:message_status_update", handleStatusUpdate);
    socket.on("chat:conversation_status_update", handleConversationSeen);
    socket.on("chat:typing_start", handleTypingStart);
    socket.on("chat:typing_stop", handleTypingStop);

    return () => {
      socket.off("chat:receive_message", handleNewMessage);
      socket.off("group:receive_message", handleGroupMessage);
      socket.off("chat:message_unsent", handleUnsent);
      socket.off("chat:message_status_update", handleStatusUpdate);
      socket.off("chat:conversation_status_update", handleConversationSeen);
      socket.off("chat:typing_start", handleTypingStart);
      socket.off("chat:typing_stop", handleTypingStop);
    };
  }, [socket, fetchData]);

  // Listen for ephemeral conversation auto-deletion so the sidebar removes
  // the dead conversation without requiring a page refresh.
  useEffect(() => {
    if (!socket) return;

    const handleAutoDeleted = (payload: { conversationId: string }) => {
      setConversations((prev) => prev.filter((c) => c.id !== payload.conversationId));
      // If the user is currently in this conversation, the child page will
      // redirect them — no action needed here.
    };

    socket.on("chat:conversation_auto_deleted", handleAutoDeleted);
    return () => {
      socket.off("chat:conversation_auto_deleted", handleAutoDeleted);
    };
  }, [socket]);

  // Global background responder for sender key requests and member additions across any group the user belongs to
  useEffect(() => {
    if (!socket || !currentUserId) return;

    const handleGlobalSenderKeyRequested = async (data: any) => {
      const { groupId, requesterId } = data || {};
      if (!groupId || !requesterId || requesterId === currentUserId) return;

      try {
        const mySK = await getStoredSenderKey(groupId, currentUserId, currentUserId);
        if (!mySK) return;

        const myPrivKey = await getUserPrivateKey(currentUserId);
        const myPubKey = await getUserPublicKey(currentUserId);
        if (!myPrivKey) return;

        const batchMap = await chatService.fetchBatchKeys([requesterId]);
        const requesterPub = batchMap[requesterId]?.[0]?.publicKey;
        if (!requesterPub) return;

        const chainKey = mySK.initialChainKey || mySK.chainKey;
        const wrapped = wrapSenderKeyForMember(chainKey, requesterPub, myPrivKey);
        const dist = {
          recipientId: requesterId,
          encryptedKey: wrapped.encryptedKey,
          nonce: wrapped.nonce,
          iteration: 0,
          senderPublicKey: myPubKey,
          distributorId: currentUserId,
        };

        socket.emit("group:sender_key_distribute", {
          groupId,
          distributions: [dist],
        });
        await groupService.distributeSenderKeys(groupId, [dist]);
        mySK.distributedTo = [...(mySK.distributedTo || []), requesterId];
        await storeSenderKey(groupId, currentUserId, mySK, currentUserId);
      } catch (err) {
        // ignore background key response failure
      }
    };

    const handleGlobalMemberAdded = async (data: any) => {
      const { groupId, userId } = data || {};
      if (!groupId || !userId || userId === currentUserId) return;

      try {
        const mySK = await getStoredSenderKey(groupId, currentUserId, currentUserId);
        if (!mySK) return;

        const myPrivKey = await getUserPrivateKey(currentUserId);
        const myPubKey = await getUserPublicKey(currentUserId);
        if (!myPrivKey) return;

        const batchMap = await chatService.fetchBatchKeys([userId]);
        const targetPub = batchMap[userId]?.[0]?.publicKey;
        if (!targetPub) return;

        const chainKey = mySK.initialChainKey || mySK.chainKey;
        const wrapped = wrapSenderKeyForMember(chainKey, targetPub, myPrivKey);
        const dist = {
          recipientId: userId,
          encryptedKey: wrapped.encryptedKey,
          nonce: wrapped.nonce,
          iteration: 0,
          senderPublicKey: myPubKey,
          distributorId: currentUserId,
        };

        socket.emit("group:sender_key_distribute", {
          groupId,
          distributions: [dist],
        });
        await groupService.distributeSenderKeys(groupId, [dist]);
        mySK.distributedTo = [...(mySK.distributedTo || []), userId];
        await storeSenderKey(groupId, currentUserId, mySK, currentUserId);
      } catch (err) {
        // ignore background key response failure
      }
    };

    socket.on("group:sender_key_requested", handleGlobalSenderKeyRequested);
    socket.on("group:member_added", handleGlobalMemberAdded);

    return () => {
      socket.off("group:sender_key_requested", handleGlobalSenderKeyRequested);
      socket.off("group:member_added", handleGlobalMemberAdded);
    };
  }, [socket, currentUserId]);

  /**
   * Returns the unread count for a conversation.
   * Uses real-time tracking first, falls back to API-provided count.
   */
  const getUnreadCount = useCallback((conv: Conversation): number => {
    if (conv.isOfficial) return unreadOfficialCount;
    if (!conv.lastMessage) return 0;
    if (conv.lastMessage.senderId === currentUserId) return 0;

    // Prefer real-time count if available
    const rtCount = realtimeUnreadCounts[conv.id];
    if (rtCount !== undefined) return rtCount;

    // Validate against lastReadMap: if already read, return 0
    const lastReadAt = lastReadMap[conv.id];
    if (lastReadAt && new Date(conv.lastMessage.createdAt) <= new Date(lastReadAt)) return 0;

    // Check message receipts: if seen by current user, return 0
    const myReceipt = conv.lastMessage.receipts?.find((r) => r.userId === currentUserId);
    if (myReceipt?.seenAt) return 0;

    // Fall back to API count if provided and > 0, otherwise count as at least 1 unread message
    const apiCount = conv.unreadCount || 0;
    return apiCount > 0 ? apiCount : 1;
  }, [currentUserId, lastReadMap, realtimeUnreadCounts, unreadOfficialCount]);

  /**
   * Returns true when the conversation has an unread last message.
   */
  const hasUnread = useCallback((conv: Conversation): boolean => {
    if (conv.isOfficial) return unreadOfficialCount > 0;
    return getUnreadCount(conv) > 0;
  }, [getUnreadCount, unreadOfficialCount]);

  // Sync API unread counts into realtimeUnreadCounts on initial load
  useEffect(() => {
    if (conversations.length === 0) return;
    setRealtimeUnreadCounts((prev) => {
      const merged = { ...prev };
      for (const conv of conversations) {
        // Only initialise from API if we don't already have a real-time value
        if (merged[conv.id] === undefined && conv.unreadCount !== undefined) {
          const lastReadAt = lastReadMap[conv.id];
          if (!lastReadAt || !conv.lastMessage || new Date(conv.lastMessage.createdAt) > new Date(lastReadAt)) {
            merged[conv.id] = conv.unreadCount;
          } else {
            merged[conv.id] = 0;
          }
        }
      }
      return merged;
    });
  }, [conversations, lastReadMap]);




  // Load favorite contacts so direct conversations accurately show isFavourite
  useEffect(() => {
    const loadFavorites = async () => {
      try {
        const res = await ContactService.fetchContacts();
        const list = Array.isArray(res) ? res : (res as any)?.data || [];
        const favs = new Set<string>();
        list.forEach((c: any) => {
          if (c.isFavourite) {
            const uid = c.userId || c.contact?.userId || c.addresseeId;
            if (uid) favs.add(uid);
          }
        });
        setFavoriteUserIds(favs);
      } catch {}
    };
    loadFavorites();

    const handleUpdate = () => { loadFavorites(); };
    window.addEventListener("contactsUpdated", handleUpdate);
    return () => window.removeEventListener("contactsUpdated", handleUpdate);
  }, []);

  const handleToggleRead = (conv: Conversation) => {
    if (conv.isOfficial) {
      if (unreadOfficialCount > 0) {
        setUnreadOfficialCount(0);
        void announcementService.markAllAsRead().catch(() => {});
      } else {
        setUnreadOfficialCount(1);
      }
      return;
    }

    const isCurrentlyUnread = hasUnread(conv);
    if (isCurrentlyUnread) {
      setRealtimeUnreadCounts((prev) => ({ ...prev, [conv.id]: 0 }));
      const now = new Date().toISOString();
      setLastReadMap((prev) => {
        const next = { ...prev, [conv.id]: now };
        try { localStorage.setItem("lastReadMap", JSON.stringify(next)); } catch {}
        return next;
      });
      void chatService.markConversationAsRead(conv.id);
    } else {
      setRealtimeUnreadCounts((prev) => ({ ...prev, [conv.id]: 1 }));
      setLastReadMap((prev) => {
        const next = { ...prev };
        delete next[conv.id];
        try { localStorage.setItem("lastReadMap", JSON.stringify(next)); } catch {}
        return next;
      });
    }
  };

  const handleToggleMute = async (conv: Conversation) => {
    const newMuted = !conv.isMuted;
    try {
      if (conv.isGroup) {
        const res = await groupService.toggleMute(conv.id, newMuted);
        if (res.success) {
          setConversations((prev) =>
            prev.map((c) => (c.id === conv.id ? { ...c, isMuted: newMuted } : c))
          );
          toast.success(newMuted ? "Group notifications muted" : "Group notifications unmuted");
        }
      } else {
        await chatService.muteConversation(conv.id, newMuted);
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, isMuted: newMuted } : c))
        );
        toast.success(newMuted ? "Notifications muted" : "Notifications unmuted");
      }
    } catch {
      toast.error("Failed to update notification settings");
    }
  };

  const handleToggleFavourite = async (conv: Conversation) => {
    if (conv.isGroup) {
      const currentFav = !!conv.isFavourite;
      try {
        const res = await groupService.toggleFavourite(conv.id, !currentFav);
        if (res.success) {
          setConversations((prev) =>
            prev.map((c) => (c.id === conv.id ? { ...c, isFavourite: !currentFav } : c))
          );
          useGroupStore.getState().toggleFavouriteInStore(conv.id, !currentFav);
          toast.success(!currentFav ? "Added to favorites" : "Removed from favorites");
        }
      } catch {
        toast.error("Failed to update favorite status");
      }
    } else if (conv.otherUserId) {
      const isFav = favoriteUserIds.has(conv.otherUserId);
      try {
        await ContactService.toggleFavouriteByUser(conv.otherUserId, !isFav);
        setFavoriteUserIds((prev) => {
          const next = new Set(prev);
          if (isFav) next.delete(conv.otherUserId!);
          else next.add(conv.otherUserId!);
          return next;
        });
        window.dispatchEvent(new CustomEvent("contactsUpdated"));
        toast.success(!isFav ? "Added to favorites" : "Removed from favorites");
      } catch {
        toast.error("Failed to update favorite status");
      }
    }
  };

  const handleLeaveGroup = async (groupId: string) => {
    setIsLeaving(true);
    try {
      const res = await groupService.removeMember(groupId, currentUserId);
      if (res.success) {
        setConversations((prev) => prev.filter((c) => c.id !== groupId));
        if (pathname === `${basePath}/${groupId}` || pathname === `/groups/${groupId}`) {
          router.push(basePath);
        }
        toast.success("Left group successfully");
      } else {
        toast.error(res.error || "Failed to leave group");
      }
    } catch (err) {
      console.error("Failed to leave group", err);
      toast.error("Failed to leave group");
    } finally {
      setIsLeaving(false);
      setConversationToLeave(null);
    }
  };

  const handleClearChat = async (conversationId: string) => {
    setIsClearing(true);
    try {
      await chatService.clearChat(conversationId);
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, lastMessage: null } : c))
      );
      toast.success("Chat history cleared");
    } catch (err) {
      console.error("Failed to clear chat", err);
      toast.error("Failed to clear chat");
    } finally {
      setIsClearing(false);
      setConversationToClear(null);
    }
  };

  const handleDeleteConversation = async (conversationId: string) => {
    setIsDeleting(true);
    try {
      const token = localStorage.getItem("accessToken");
      if (!token) return;
      const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:8000/api/v1";
      const targetConv = conversations.find((c) => c.id === conversationId);
      const isGroup = targetConv?.isGroup;

      const endpoint = isGroup
        ? `${baseUrl}/groups/${conversationId}`
        : `${baseUrl}/conversations/${conversationId}`;

      const res = await fetch(endpoint, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await res.json();
      if (data.success) {
        setConversations(prev => prev.filter(c => c.id !== conversationId));
        if (pathname === `${basePath}/${conversationId}` || pathname === `/groups/${conversationId}`) {
          router.push(basePath);
        }
        toast.success(isGroup ? "Group deleted" : "Conversation deleted");
      }
    } catch (err) {
      console.error("Failed to delete conversation", err);
      toast.error("Failed to delete conversation");
    } finally {
      setIsDeleting(false);
      setConversationToDelete(null);
    }
  };

  // --- Decrypt Last Messages ---
  useEffect(() => {
    const decryptPreviews = async () => {
      if (!currentUserId || conversations.length === 0) return;

      const myPrivateKey = await getUserPrivateKey(currentUserId);
      if (!myPrivateKey) return;
      const myPublicKey = await getUserPublicKey(currentUserId);

      const newPreviews = { ...decryptedPreviewsRef.current };
      let hasChanges = false;
      const pubKeyCache: Record<string, string> = {};

      for (const conv of conversations) {
        const msg = conv.lastMessage;
        if (!msg) {
          if (newPreviews[conv.id]) {
            delete newPreviews[conv.id];
            hasChanges = true;
          }
          continue;
        }
        if (newPreviews[msg.id]) {
          if (newPreviews[conv.id] !== newPreviews[msg.id]) {
            newPreviews[conv.id] = newPreviews[msg.id];
            hasChanges = true;
          }
          continue;
        }
        if (msg.mediaType) continue; // Media handled differently

        // Group message decryption
        if (conv.isGroup) {
          let cachedText: string | null = null;
          if (msg.id) cachedText = await getDecryptedMessage(currentUserId, msg.id);
          if (!cachedText && msg.nonce) cachedText = await getDecryptedMessage(currentUserId, `nonce_${msg.nonce}`);
          if (cachedText) {
            newPreviews[msg.id] = cachedText;
            newPreviews[conv.id] = cachedText;
            hasChanges = true;
            continue;
          }
          if (msg.ciphertext && !msg.nonce) {
            newPreviews[msg.id] = msg.ciphertext;
            newPreviews[conv.id] = msg.ciphertext;
            hasChanges = true;
            continue;
          }
          // Try decrypting with stored group key if present, or decryptGroupNotification
          try {
            const storedKey = await getStoredGroupKey(conv.id, currentUserId);
            if (storedKey && msg.ciphertext && msg.nonce) {
              const text = await decryptGroupMessage(msg.ciphertext, msg.nonce, storedKey);
              if (text) {
                void storeDecryptedMessage(currentUserId, msg.id, text);
                newPreviews[msg.id] = text;
                newPreviews[conv.id] = text;
                hasChanges = true;
                continue;
              }
            } else if (msg.ciphertext) {
              const text = await decryptGroupNotification({ ...msg, groupId: conv.id }, currentUserId);
              if (text && !text.startsWith("🔒")) {
                void storeDecryptedMessage(currentUserId, msg.id, text);
                newPreviews[msg.id] = text;
                newPreviews[conv.id] = text;
                hasChanges = true;
                continue;
              }
            }
          } catch {
            failedDecryptionsRef.current.add(msg.id);
            failedDecryptionsRef.current.add(conv.id);
          }
          continue;
        }

        // B2C support conversations: messages are stored as plaintext.
        const isBizConv =
          msg.ticketId ||
          conv.workspaceId ||
          !conv.otherUserId;

        if (isBizConv) {
          if (msg.ticketId && msg.ciphertext) {
            newPreviews[msg.id] = msg.ciphertext;
            newPreviews[conv.id] = msg.ciphertext;
            hasChanges = true;
          }
          continue;
        }

        // Personal E2EE conversation
        if (!msg.ciphertext) continue;

        try {
          // 1. IndexedDB fast path
          let cachedText: string | null = null;
          if (msg.id) cachedText = await getDecryptedMessage(currentUserId, msg.id);
          if (!cachedText && msg.nonce) cachedText = await getDecryptedMessage(currentUserId, `nonce_${msg.nonce}`);

          // 2. Check previewText
          const preview = (msg as any).previewText || ((msg as any).encryptedKeys as any)?.previewText;
          if (!cachedText && preview) {
            cachedText = preview;
          }

          if (cachedText) {
            newPreviews[msg.id] = cachedText;
            newPreviews[conv.id] = cachedText;
            hasChanges = true;
            continue;
          }

          // Libsignal messages have no nonce — do not attempt legacy pairwise decryptMessage
          if (!msg.nonce) {
            continue;
          }

          const targetUserId = msg.senderId === currentUserId ? conv.otherUserId : msg.senderId;
          if (!targetUserId) continue;

          let pubKeyToUse = pubKeyCache[targetUserId];
          if (!pubKeyToUse) {
            const res = await chatService.fetchRecipientKey(targetUserId);
            if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
              pubKeyToUse = res.data[0].publicKey;
            } else if (res?.success && res?.data?.publicKey) {
              pubKeyToUse = res.data.publicKey;
            }
            if (pubKeyToUse) {
              pubKeyCache[targetUserId] = pubKeyToUse;
            }
          }

          if (pubKeyToUse) {
            const text = await decryptMessage(msg.ciphertext, msg.nonce!, pubKeyToUse, myPrivateKey);
            void storeDecryptedMessage(currentUserId, msg.id, text);
            if (msg.nonce) void storeDecryptedMessage(currentUserId, `nonce_${msg.nonce}`, text);
            newPreviews[msg.id] = text;
            newPreviews[conv.id] = text;
            hasChanges = true;
          }
        } catch {
          // Decryption failed — mark as failed so placeholder is shown ONLY after attempting
          failedDecryptionsRef.current.add(msg.id);
          failedDecryptionsRef.current.add(conv.id);
        }
      }

      if (hasChanges) {
        setDecryptedPreviews(newPreviews);
      }
    };

    decryptPreviews();
  }, [conversations, currentUserId]);

  const formatTime = (dateStr: string) => {
    const d = new Date(dateStr);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  const getLastMessagePreview = (conv: Conversation) => {
    // ── Official announcements use announcement preview ───────────────
    if (conv.isOfficial) {
      if (conv.lastMessage?.mediaType === "video") return "🎥 Video";
      if (conv.lastMessage?.mediaType === "image") return "📷 Photo";
      return conv.lastMessage?.previewText || latestAnnouncement?.title || "Official platform announcements & updates";
    }

    // ── Typing indicator takes highest priority (WhatsApp behaviour) ──
    if (typingConvIds.has(conv.id)) {
      return "typing…";
    }

    const msg = conv.lastMessage;
    if (!msg) return conv.isGroup ? "Group created" : "No messages yet";

    // ── Groups use WhatsApp-standard formatter ───────────────────────
    if (conv.isGroup) {
      const cached = decryptedPreviews[conv.id] || (msg.id ? decryptedPreviews[msg.id] : null) || (msg as any).previewText;
      const formatted = formatGroupPreviewText(msg, currentUserId, cached);
      return formatted.isSystemEvent
        ? formatted.previewText
        : `${formatted.senderPrefix}${formatted.previewText}`;
    }

    const isMe = msg.senderId === currentUserId;
    const youPrefix = isMe ? "You: " : "";

    // ── Media-type previews ──────────────────────────────────────────
    if (msg.mediaType === "image" || msg.mediaType?.startsWith("image")) return `${youPrefix}📷 Photo`;
    if (msg.mediaType === "video" || msg.mediaType?.startsWith("video")) return `${youPrefix}🎥 Video`;
    if (msg.mediaType === "audio" || msg.mediaType?.startsWith("audio")) return `${youPrefix}🎤 Voice message`;
    if (
      msg.mediaType === "document" ||
      msg.mediaType === "file" ||
      msg.mediaType === "raw" ||
      (msg.mediaUrl &&
        !msg.mediaType?.startsWith("image") &&
        !msg.mediaType?.startsWith("video") &&
        !msg.mediaType?.startsWith("audio") &&
        msg.mediaType !== "link" &&
        msg.mediaType !== "call")
    ) {
      const raw =
        msg.mediaUrl && !msg.mediaUrl.startsWith("blob:")
          ? decodeURIComponent(msg.mediaUrl.split("/").pop()?.split("?")[0] || "")
          : "";
      const clean = raw.replace(/^\d{10,14}_(?:[a-zA-Z0-9]{6,10}_)?/, "");
      return `${youPrefix}📄 ${clean ? (clean.length > 25 ? `${clean.slice(0, 22)}...` : clean) : "Document"}`;
    }

    if (msg.mediaType === "call") {
      if (msg.mediaUrl) {
        try {
          const payload = JSON.parse(msg.mediaUrl);
          return payload.type === "VIDEO" ? `${youPrefix}📹 Video call` : `${youPrefix}📞 Audio call`;
        } catch (e) {
          // Fallback if parsing fails
        }
      }
      return `${youPrefix}📞 Call`;
    }

    // ── Text previews ────────────────────────────────────────────────
    let textToPreview = "";
    const preview = (msg as any).previewText || ((msg as any).encryptedKeys as any)?.previewText;
    if (decryptedPreviews[conv.id]) {
      textToPreview = decryptedPreviews[conv.id];
    } else if (msg.id && decryptedPreviews[msg.id]) {
      textToPreview = decryptedPreviews[msg.id];
    } else if (preview) {
      textToPreview = preview;
    } else if (msg.ticketId && msg.ciphertext) {
      textToPreview = msg.ciphertext;
    } else if (failedDecryptionsRef.current.has(msg.id) || failedDecryptionsRef.current.has(conv.id)) {
      return `${youPrefix}🔒 Encrypted message`;
    } else if (msg.ciphertext) {
      return `${youPrefix}🔒 Encrypted message`;
    } else {
      // Not yet decrypted / in flight: return empty string to prevent the flash!
      return "";
    }

    if (textToPreview.startsWith("__PIN_EVENT__:")) {
      try {
        const payload = JSON.parse(textToPreview.substring("__PIN_EVENT__:".length));
        const name = isMe ? "You" : (conv.otherUserName || payload.pinnerName || "Someone");
        const action = payload.action === "pin" ? "pinned" : "unpinned";
        return `📌 ${name} ${action} a message`;
      } catch (e) {
        return "📌 Pinned a message";
      }
    }

    if (textToPreview.startsWith("__EDITED__:")) {
      textToPreview = textToPreview.substring("__EDITED__:".length);
    }

    const truncated = textToPreview.length > 50 ? textToPreview.substring(0, 50) + "..." : textToPreview;
    return `${youPrefix}${truncated}`;
  };

  const [chatFilter, setChatFilter] = useState<"all" | "unread" | "groups" | "business">("all");

  const officialConversation = useMemo<Conversation>(() => {
    // If an announcement exists, use its published/created date.
    // If no announcement exists yet, fallback to epoch so it naturally stays below active chats
    // until a new broadcast arrives (which then updates its timestamp and floats it to the top).
    const timestamp =
      latestAnnouncement?.publishedAt ||
      latestAnnouncement?.createdAt ||
      "1970-01-01T00:00:00.000Z";

    return {
      id: "official",
      updatedAt: timestamp,
      otherUserId: null,
      otherUserName: "CallsChat Official",
      otherUserAvatar: null,
      otherUserOnline: false,
      isOfficial: true,
      isVerified: true,
      accountType: "BUSINESS",
      unreadCount: unreadOfficialCount,
      lastMessage: {
        id: latestAnnouncement?.id || "official-latest",
        senderId: "system",
        senderName: "CallsChat Official",
        ciphertext: null,
        nonce: null,
        previewText:
          latestAnnouncement?.title ||
          "Official platform announcements & updates",
        mediaType:
          latestAnnouncement?.mediaType === "VIDEO"
            ? "video"
            : latestAnnouncement?.mediaType === "IMAGE"
            ? "image"
            : null,
        mediaUrl: latestAnnouncement?.mediaUrl || null,
        createdAt: timestamp,
      },
    };
  }, [latestAnnouncement, unreadOfficialCount]);

  const allConversations = useMemo<Conversation[]>(() => {
    const list = [...conversations, officialConversation];
    return list.sort((a, b) => {
      const timeA = new Date(
        a.lastMessage?.createdAt || a.updatedAt
      ).getTime();
      const timeB = new Date(
        b.lastMessage?.createdAt || b.updatedAt
      ).getTime();
      return timeB - timeA;
    });
  }, [conversations, officialConversation]);

  const filteredConversations = useMemo(() => {
    return allConversations.filter((c) => {
      const nameToMatch = c.isOfficial
        ? `CallsChat Official ${c.lastMessage?.previewText || ""}`
        : c.isGroup
        ? c.groupName || ""
        : c.otherUserName;

      const matchesSearch = nameToMatch
        .toLowerCase()
        .includes(searchQuery.toLowerCase());
      if (!matchesSearch) return false;

      if (chatFilter === "unread") return hasUnread(c);
      if (chatFilter === "groups") return !c.isOfficial && !!c.isGroup;
      if (chatFilter === "business") {
        const contact = c.otherUserId ? getContact(c.otherUserId) : null;
        const isBiz =
          c.accountType === "BUSINESS" ||
          (contact as any)?.accountType === "BUSINESS" ||
          Boolean(c.workspaceId) ||
          c.context === "BUSINESS" ||
          Boolean((c as any).businessHandle);
        return !c.isOfficial && (
          (!c.isGroup && isBiz) ||
          (!!c.isGroup && (c.context === "BUSINESS" || Boolean(c.workspaceId)))
        );
      }
      return true;
    });
  }, [allConversations, searchQuery, chatFilter, hasUnread, getContact]);

  const getPreviewStatusIcon = (conv: Conversation) => {
    if (!conv.lastMessage || conv.lastMessage.senderId !== currentUserId) return null;
    const msg = conv.lastMessage;
    if (msg.isSystem || msg.systemEventType) return null;

    if (msg.id.startsWith("optimistic-") && (!msg.receipts || msg.receipts.length === 0)) {
      return <Clock className="h-3.5 w-3.5 shrink-0 text-[#8696A0] animate-pulse inline-block mr-1" />;
    }
    const recipientReceipts = (msg.receipts || []).filter((r) => r.userId !== currentUserId);
    const targetReceipts = recipientReceipts.length > 0 ? recipientReceipts : (msg.receipts || []);
    if (targetReceipts.some((r) => r.seenAt)) {
      return <CheckCheck className="h-3.5 w-3.5 shrink-0 text-[#53BDEB] inline-block mr-1" strokeWidth={2.2} />;
    }
    if (targetReceipts.some((r) => r.deliveredAt)) {
      return <CheckCheck className="h-3.5 w-3.5 shrink-0 text-[#8696A0] inline-block mr-1" strokeWidth={2.2} />;
    }
    return <Check className="h-3.5 w-3.5 shrink-0 text-[#8696A0] inline-block mr-1" strokeWidth={2.2} />;
  };

  return (
    <div className="flex h-full w-full min-w-0 overflow-hidden bg-[#F8FAFC] dark:bg-[#0C1317]">
      {/* Sidebar */}
      <div
        className={cn(
          "flex h-full w-full flex-col border-r border-[#E2E8F0] dark:border-[#222D34] bg-white dark:bg-[#111B21] lg:w-[380px] xl:w-[420px] shrink-0 transition-all z-10",
          !isRootChatsPage && "hidden lg:flex"
        )}
      >
        {/* Header Area */}
        <div className="flex flex-col px-4 pt-5 pb-3 border-b border-[#F0F2F5] dark:border-[#202C33]">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h1 className="text-[20px] font-extrabold tracking-tight text-[#111B21] dark:text-[#E9EDEF]">
                    Chats
                  </h1>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setIsNewMessageOpen(true)}
                    title="New conversation"
                    className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:text-[#00A884] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
                    aria-label="New chat"
                  >
                    <MessageSquarePlus className="h-5 w-5" />
                  </button>

                  <Link 
                    href="/chats/favorites" 
                    title="Favorites" 
                    className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:text-red-500 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
                    aria-label="Favorites"
                  >
                    <Heart className="h-4.5 w-4.5" />
                  </Link>

                  <NotificationDropdown />
                </div>
              </div>

              {/* Search Bar */}
              <div className="mt-3 relative flex items-center">
                <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8696A0]" />
                <input
                  type="text"
                  placeholder="Search or start new chat"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-9 w-full rounded-lg bg-[#F0F2F5] dark:bg-[#202C33] pl-9 pr-8 text-[13.5px] font-normal text-[#111B21] dark:text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none focus:ring-1 focus:ring-[#00A884] border border-transparent transition-all"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8696A0] hover:text-[#111B21] dark:hover:text-white rounded-full transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Quick Filter Chips */}
              <div className="flex items-center gap-1.5 mt-2.5 overflow-x-auto scrollbar-none pb-0.5">
                <button
                  type="button"
                  onClick={() => setChatFilter("all")}
                  className={cn(
                    "rounded-full px-3 py-1 text-[12px] font-semibold transition-all shrink-0",
                    chatFilter === "all"
                      ? "bg-[#00A884]/15 text-[#008069] dark:text-[#00A884]"
                      : "bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:bg-[#E2E8F0] dark:hover:bg-[#2A3942]"
                  )}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setChatFilter("unread")}
                  className={cn(
                    "rounded-full px-3 py-1 text-[12px] font-semibold transition-all shrink-0 flex items-center gap-1",
                    chatFilter === "unread"
                      ? "bg-[#00A884]/15 text-[#008069] dark:text-[#00A884]"
                      : "bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:bg-[#E2E8F0] dark:hover:bg-[#2A3942]"
                  )}
                >
                  Unread
                </button>
                <button
                  type="button"
                  onClick={() => setChatFilter("groups")}
                  className={cn(
                    "rounded-full px-3 py-1 text-[12px] font-semibold transition-all shrink-0 flex items-center gap-1",
                    chatFilter === "groups"
                      ? "bg-[#00A884]/15 text-[#008069] dark:text-[#00A884]"
                      : "bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:bg-[#E2E8F0] dark:hover:bg-[#2A3942]"
                  )}
                >
                  <Users className="h-3 w-3" />
                  <span>Groups</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChatFilter("business")}
                  className={cn(
                    "rounded-full px-3 py-1 text-[12px] font-semibold transition-all shrink-0 flex items-center gap-1",
                    chatFilter === "business"
                      ? "bg-[#00A884]/15 text-[#008069] dark:text-[#00A884]"
                      : "bg-[#F0F2F5] dark:bg-[#202C33] text-[#54656F] dark:text-[#8696A0] hover:bg-[#E2E8F0] dark:hover:bg-[#2A3942]"
                  )}
                >
                  Businesses
                </button>
                {currentMode !== "BUSINESS" && (
                  <button
                    type="button"
                    onClick={() => setIsExploreOpen(true)}
                    className="rounded-full px-2.5 py-1 text-[12px] font-semibold text-[#00A884] hover:bg-[#00A884]/10 transition-all shrink-0 flex items-center gap-1 ml-auto"
                    title="Explore Official Businesses"
                  >
                    <Building2 className="h-3 w-3" />
                    <span>Explore</span>
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable List Area */}
            <div className="flex-1 overflow-y-auto pb-20 custom-scrollbar md:pb-4">
              {/* Active Now Section */}
              <ActiveNowTray />

              {/* Conversations List */}
              <div className="mt-2">
                {isLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="h-6 w-6 animate-spin rounded-full border-2 border-[#00A884] border-t-transparent" />
                  </div>
                ) : filteredConversations.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
                    <div className="h-12 w-12 rounded-full bg-[#F0F2F5] dark:bg-[#202C33] flex items-center justify-center mb-3 text-[#8696A0]">
                      <MessageSquare className="h-6 w-6" />
                    </div>
                    <h3 className="text-[15px] font-bold text-[#111B21] dark:text-[#E9EDEF] mb-1">
                      {searchQuery
                        ? "No conversations found"
                        : chatFilter === "unread"
                        ? "No unread messages"
                        : chatFilter === "groups"
                        ? "No groups found"
                        : chatFilter === "business"
                        ? "No business chats yet"
                        : "No conversations yet"}
                    </h3>
                    <p className="text-[12.5px] font-normal text-[#54656F] dark:text-[#8696A0] max-w-[240px] leading-relaxed mb-5">
                      {searchQuery
                        ? "Try searching for another name or keyword"
                        : chatFilter === "unread"
                        ? "You are all caught up! No unread messages."
                        : chatFilter === "groups"
                        ? "Create or join a group to start group discussions."
                        : chatFilter === "business"
                        ? "Connect with verified businesses or explore official services."
                        : "Connect and start encrypted chatting with your friends or team."}
                    </p>
                    {!searchQuery && (
                      chatFilter === "business" ? (
                        <button
                          type="button"
                          onClick={() => setIsExploreOpen(true)}
                          className="flex items-center justify-center gap-2 rounded-full bg-[#00A884] hover:bg-[#008069] px-5 py-2 text-[12.5px] font-bold text-white transition-all shadow-xs"
                        >
                          <Building2 className="h-4 w-4" />
                          Explore Businesses
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsNewMessageOpen(true)}
                          className="flex items-center justify-center gap-2 rounded-full bg-[#00A884] hover:bg-[#008069] px-5 py-2 text-[12.5px] font-bold text-white transition-all shadow-xs"
                        >
                          <MessageSquarePlus className="h-4 w-4" />
                          Start a Chat
                        </button>
                      )
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col divide-y divide-[#F0F2F5] dark:divide-[#202C33]">
                    {filteredConversations.map((conv, index) => {
                      const isOfficial = !!conv.isOfficial;
                      const isGroup = !isOfficial && !!conv.isGroup;
                      const hasValidPeer = !isOfficial && conv.otherUserId && conv.otherUserId !== "null" && conv.otherUserId !== "undefined";
                      const chatHref = isOfficial
                        ? (pathname.startsWith("/business") ? "/business/chats/official" : "/chats/official")
                        : isGroup
                        ? `${basePath}/${conv.id}?type=group`
                        : hasValidPeer
                        ? `${basePath}/${conv.id}?recipientId=${conv.otherUserId}`
                        : `${basePath}/${conv.id}`;
                      const isActive = isOfficial
                        ? (pathname === "/chats/official" || pathname === `${basePath}/official`)
                        : pathname === `${basePath}/${conv.id}`;

                      const contact = (!isOfficial && conv.otherUserId) ? getContact(conv.otherUserId) : undefined;
                      const resolved = !isOfficial && !isGroup && conv.otherUserId ? resolveDisplayName(
                        {
                          userId: conv.otherUserId,
                          phone: contact?.phoneNumber,
                          profileDisplayName: contact?.displayName || conv.otherUserName,
                        },
                        contact
                      ) : null;
                      const displayName = isOfficial
                        ? "CallsChat Official"
                        : isGroup
                        ? (conv.groupName || "Group")
                        : (resolved?.title || conv.otherUserName);
                      const rawAvatar = isOfficial
                        ? null
                        : isGroup
                        ? conv.groupAvatar
                        : (contact?.avatarUrl || conv.otherUserAvatar);
                      const avatarUrl = rawAvatar ? getOptimizedImageUrl(rawAvatar, 96, 96) : null;
                      const isVerified = isOfficial || (!isGroup && Boolean(conv.isVerified || contact?.isVerified));
                      const accountType = isOfficial
                        ? "BUSINESS"
                        : conv.accountType || (contact as any)?.accountType || (conv.workspaceId ? "BUSINESS" : "USER");

                      const isOnline = !isOfficial && !isGroup && (isUserOnline(conv.otherUserId ?? "") || conv.otherUserOnline);
                      const isTyping = !isOfficial && typingConvIds.has(conv.id);
                      const isFav = !isOfficial && (isGroup
                        ? !!conv.isFavourite
                        : (conv.otherUserId ? favoriteUserIds.has(conv.otherUserId) : false));

                      return (
                        <motion.div
                          key={conv.id}
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: index * 0.02 }}
                          className="relative"
                        >
                          <ConversationContextMenu
                            isGroup={isGroup}
                            myRole={conv.myRole}
                            isMuted={conv.isMuted}
                            isFavourite={isFav}
                            hasUnread={hasUnread(conv)}
                            onToggleRead={() => handleToggleRead(conv)}
                            onToggleMute={!isOfficial ? () => handleToggleMute(conv) : undefined}
                            onToggleFavourite={!isOfficial ? () => handleToggleFavourite(conv) : undefined}
                            onClearChat={!isOfficial && !isGroup ? () => setConversationToClear(conv.id) : undefined}
                            onLeaveGroup={!isOfficial && isGroup ? () => setConversationToLeave(conv.id) : undefined}
                            onDelete={!isOfficial ? () => setConversationToDelete(conv.id) : undefined}
                          >
                          <Link
                            href={chatHref}
                            prefetch={false}
                            className={cn(
                              "flex w-full items-center gap-3.5 px-4 py-3 transition-colors relative",
                              isActive
                                ? "bg-[#F0F2F5] dark:bg-[#202C33] before:absolute before:left-0 before:top-2 before:bottom-2 before:w-1 before:rounded-r-full before:bg-[#00A884]"
                                : "hover:bg-[#F8FAFC] dark:hover:bg-[#182229]/60"
                            )}
                          >
                            {/* Avatar or Official Megaphone Icon */}
                            <div className="relative shrink-0">
                              {isOfficial ? (
                                <div className="h-12 w-12 rounded-full overflow-hidden bg-gradient-to-tr from-[#00A884] to-[#128C7E] shadow-xs flex items-center justify-center text-white">
                                  <Megaphone className="h-5 w-5 text-white" />
                                </div>
                              ) : (
                                <>
                                  <AvatarImage
                                    src={avatarUrl}
                                    alt={displayName}
                                    size={48}
                                    isGroup={isGroup}
                                    className="shadow-xs"
                                  />
                                  {isOnline && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute bottom-0 right-0 h-3.5 w-3.5 rounded-full bg-[#25D366] border-2 border-white dark:border-[#111B21] shadow-xs"
                                    />
                                  )}
                                </>
                              )}
                            </div>

                            {/* Content */}
                            <div className="flex flex-1 flex-col items-start overflow-hidden min-w-0">
                              <div className="flex w-full items-center justify-between gap-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <h3 className={cn(
                                    "text-[15px] truncate leading-snug",
                                    hasUnread(conv) && !isActive
                                      ? "font-bold text-[#111B21] dark:text-[#E9EDEF]"
                                      : "font-semibold text-[#111B21] dark:text-[#E9EDEF]"
                                  )}>
                                    {displayName}
                                  </h3>
                                  {(isOfficial || (!isGroup && isVerified)) && (
                                    <VerifiedBadge
                                      type={accountType === "BUSINESS" ? "BUSINESS" : "USER"}
                                      size="xs"
                                      showTooltip={false}
                                    />
                                  )}
                                  {isGroup && (
                                    <span className="shrink-0 text-[10.5px] font-medium bg-[#00A884]/10 dark:bg-[#00A884]/20 text-[#008069] dark:text-[#00A884] px-1.5 py-0.2 rounded-full">
                                      Group
                                    </span>
                                  )}
                                </div>
                                <span className={cn(
                                  "text-[11.5px] font-normal shrink-0",
                                  hasUnread(conv) && !isActive
                                    ? "font-bold text-[#25D366]"
                                    : "text-[#667781] dark:text-[#8696A0]"
                                )}>
                                  {conv.lastMessage ? formatTime(conv.lastMessage.createdAt) : formatTime(conv.updatedAt)}
                                </span>
                              </div>

                              <div className="flex w-full items-center justify-between gap-2 mt-0.5">
                                <p className={cn(
                                  "truncate text-left text-[13px] leading-tight flex-1 min-w-0 flex items-center",
                                  hasUnread(conv) && !isActive
                                    ? "font-semibold text-[#111B21] dark:text-[#E9EDEF]"
                                    : "font-normal text-[#54656F] dark:text-[#8696A0]"
                                )}>
                                  {(() => {
                                    if (isTyping) {
                                      return (
                                        <span className="text-[#00A884] font-semibold italic flex items-center gap-1">
                                          <span>typing...</span>
                                        </span>
                                      );
                                    }
                                    const preview = getLastMessagePreview(conv);
                                    return (
                                      <span className="truncate flex items-center">
                                        {getPreviewStatusIcon(conv)}
                                        <span className="truncate">{preview}</span>
                                      </span>
                                    );
                                  })()}
                                </p>

                                {/* Unread count badge */}
                                {!isActive && hasUnread(conv) ? (
                                  <div className="flex h-[19px] min-w-[19px] shrink-0 items-center justify-center rounded-full bg-[#25D366] px-1.5 text-[11px] font-bold text-white shadow-xs">
                                    {(() => {
                                      const count = getUnreadCount(conv);
                                      return count > 99 ? "99+" : count > 0 ? count : "●";
                                    })()}
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </Link>

                          </ConversationContextMenu>
                        </motion.div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
      </div>

      {/* Main Content Area */}
      <div
        className={cn(
          "flex-1 min-w-0 flex-col h-full bg-[#F8FAFC] dark:bg-[#0C1317]",
          isRootChatsPage ? "hidden lg:flex" : "flex"
        )}
      >
        {children}
      </div>

      {/* Delete Confirmation Modal */}
      {conversationToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 p-6 shadow-2xl"
          >
            <h2 className="text-[18px] font-bold text-[#111B21] dark:text-[#E9EDEF] mb-2">
              {conversations.find((c) => c.id === conversationToDelete)?.isGroup ? "Delete Group" : "Delete Conversation"}
            </h2>
            <p className="text-[14px] font-medium text-[#54656F] dark:text-[#8696A0] mb-6">
              {conversations.find((c) => c.id === conversationToDelete)?.isGroup
                ? "Are you sure you want to delete this group? All group data and messages will be permanently deleted."
                : "Are you sure you want to delete this conversation? This action cannot be undone."}
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConversationToDelete(null)}
                className="flex-1 rounded-xl bg-[#F0F2F5] dark:bg-[#182229] py-3 text-[14px] font-bold text-[#111B21] dark:text-[#E9EDEF] transition-colors hover:bg-[#E9EDEF] dark:hover:bg-[#222D34] cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isDeleting}
                onClick={() => handleDeleteConversation(conversationToDelete)}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-red-500 py-3 text-[14px] font-bold text-white transition-colors hover:bg-red-600 disabled:opacity-70 cursor-pointer"
              >
                {isDeleting ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : (
                  "Delete"
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Leave Group Confirmation Modal */}
      {conversationToLeave && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 p-6 shadow-2xl"
          >
            <h2 className="text-[18px] font-bold text-[#111B21] dark:text-[#E9EDEF] mb-2">
              Leave Group
            </h2>
            <p className="text-[14px] font-medium text-[#54656F] dark:text-[#8696A0] mb-6">
              Are you sure you want to leave this group? You will need an invite link to rejoin.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConversationToLeave(null)}
                className="flex-1 rounded-xl bg-[#F0F2F5] dark:bg-[#182229] py-3 text-[14px] font-bold text-[#111B21] dark:text-[#E9EDEF] transition-colors hover:bg-[#E9EDEF] dark:hover:bg-[#222D34] cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isLeaving}
                onClick={() => handleLeaveGroup(conversationToLeave)}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-red-500 py-3 text-[14px] font-bold text-white transition-colors hover:bg-red-600 disabled:opacity-70 cursor-pointer"
              >
                {isLeaving ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : (
                  "Leave"
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Clear Chat Confirmation Modal */}
      {conversationToClear && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 p-6 shadow-2xl"
          >
            <h2 className="text-[18px] font-bold text-[#111B21] dark:text-[#E9EDEF] mb-2">
              Clear Chat
            </h2>
            <p className="text-[14px] font-medium text-[#54656F] dark:text-[#8696A0] mb-6">
              Are you sure you want to clear this chat history? Messages will be cleared from your view.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setConversationToClear(null)}
                className="flex-1 rounded-xl bg-[#F0F2F5] dark:bg-[#182229] py-3 text-[14px] font-bold text-[#111B21] dark:text-[#E9EDEF] transition-colors hover:bg-[#E9EDEF] dark:hover:bg-[#222D34] cursor-pointer"
              >
                Cancel
              </button>
              <button
                disabled={isClearing}
                onClick={() => handleClearChat(conversationToClear)}
                className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-red-500 py-3 text-[14px] font-bold text-white transition-colors hover:bg-red-600 disabled:opacity-70 cursor-pointer"
              >
                {isClearing ? (
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                ) : (
                  "Clear"
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      <ExploreBusinessesModal isOpen={isExploreOpen} onClose={() => setIsExploreOpen(false)} />

      {/* New Message / Business Discovery Command Palette */}
      <NewMessageModal isOpen={isNewMessageOpen} onClose={() => setIsNewMessageOpen(false)} />
    </div>
  );
}

export default function ChatsLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="h-full w-full bg-[#F8FAFC] dark:bg-[#0C1317]"></div>}>
      <ChatsLayoutContent>{children}</ChatsLayoutContent>
    </Suspense>
  );
}
