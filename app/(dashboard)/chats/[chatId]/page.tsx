"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useParams, useSearchParams, useRouter, usePathname } from "next/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useChat, QuotedMessage } from "@/hooks/useChat";
import {
  Send,
  ArrowLeft,
  Loader2,
  Lock,
  MoreVertical,
  Phone,
  Video,
  Building2,
  CheckCircle2,
  ShieldCheck,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { chatService } from "@/services/chat.service";
import { groupService } from "@/services/group.service";
import { GroupChatView } from "@/components/group/GroupChatView";
import { OfficialAnnouncementChatView } from "@/components/chat/OfficialAnnouncementChatView";
import { CustomerService } from "@/services/customer-support.service";
import { ContactService } from "@/services/contact.service";
import { useContacts } from "@/context/ContactsContext";
import { resolveDisplayName } from "@/utils/resolveDisplayName";
import { useCallContext } from "@/components/providers/CallContext";
import { ChatOptionsMenu } from "@/components/chat/ChatOptionsMenu";
import { MessageBubble } from "@/components/chat/MessageBubble";
import { ChatDateDivider } from "@/components/chat/ChatDateDivider";
import { isSameDay, formatMessageDateDivider } from "@/utils/dateFormatter";
import { ChatInput } from "@/components/chat/ChatInput";
import { MediaGallery } from "@/components/chat/MediaGallery";
import { MediaPreviewModal } from "@/components/chat/MediaPreviewModal";
import { TypingIndicator } from "@/components/chat/TypingIndicator";
import { ContactProfileModal } from "@/components/chat/ContactProfileModal";
import { SecurityCodeModal } from "@/components/chat/SecurityCodeModal";
import { Images } from "lucide-react";
import { usePresence } from "@/context/PresenceContext";
import { toast } from "sonner";
import { useSocket } from "@/components/providers/SocketProvider";
import { isMessageExpired } from "@/components/chat/DisappearingMessagesModal";
import { getOptimizedImageUrl } from "@/utils/image";
import { AvatarImage } from "@/components/ui/AvatarImage";
import { VerifiedBadge } from "@/components/ui/VerifiedBadge";

function parseJwt(token: string) {
  try {
    const base64Url = token.split(".")[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      window
        .atob(base64)
        .split("")
        .map(function (c) {
          return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
        })
        .join(""),
    );
    return JSON.parse(jsonPayload);
  } catch (e) {
    return null;
  }
}

interface UserProfile {
  id: string;
  name: string;
  avatarUrl: string;
  isOnline: boolean;
  phone?: string;
  isVerified?: boolean;
  accountType?: string;
}

// ---------------------------------------------------------------------------
// Business Header
// Shown when the chat is a B2C support thread (bizHandle param present).
// ---------------------------------------------------------------------------
function BusinessChatHeader({
  bizName,
  bizHandle,
  bizVerified,
  onBack,
  recipientId,
  recipient,
  initiateCall,
  blockStatus,
}: {
  bizName: string;
  bizHandle: string;
  bizVerified: boolean;
  onBack: () => void;
  recipientId?: string;
  recipient?: UserProfile | null;
  initiateCall?: any;
  blockStatus?: any;
}) {
  return (
    <div className="flex items-center justify-between gap-2 bg-white/95 dark:bg-[#202C33]/95 backdrop-blur-md px-4 py-2.5 border-b border-[#E2E8F0] dark:border-[#222D34] shadow-xs z-20 shrink-0 text-[#111B21] dark:text-[#E9EDEF]">
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <button
          onClick={onBack}
          className="lg:hidden shrink-0 rounded-full p-2 transition-colors hover:bg-black/5 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]"
          aria-label="Back"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2} />
        </button>

        {/* Business Avatar */}
        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#00A884]/15 dark:bg-[#00A884]/20 border border-[#00A884]/20">
          <Building2 className="h-5 w-5 text-[#00A884]" strokeWidth={2} />
        </div>

        {/* Details */}
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-[16px] font-semibold text-[#111B21] dark:text-[#E9EDEF] tracking-tight truncate">
              {bizName}
            </h2>
            {bizVerified && (
              <VerifiedBadge type="BUSINESS" size="sm" />
            )}
          </div>
          <span className="text-[11.5px] font-medium text-[#667781] dark:text-[#8696A0] truncate">
            @{bizHandle} · Official Business
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {recipientId && initiateCall && (
          <>
            <button
              onClick={() =>
                initiateCall(
                  recipientId,
                  "VIDEO",
                  bizName || recipient?.name,
                  recipient?.avatarUrl,
                )
              }
              disabled={blockStatus?.isBlocked}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50"
              title="Video call"
            >
              <Video className="h-4.5 w-4.5" strokeWidth={1.8} />
            </button>
            <button
              onClick={() =>
                initiateCall(
                  recipientId,
                  "AUDIO",
                  bizName || recipient?.name,
                  recipient?.avatarUrl,
                )
              }
              disabled={blockStatus?.isBlocked}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50"
              title="Audio call"
            >
              <Phone className="h-4.5 w-4.5" strokeWidth={1.8} />
            </button>
          </>
        )}
        <div className="flex items-center gap-1 rounded-full bg-[#00A884]/10 dark:bg-[#00A884]/15 px-2.5 py-1 ml-1 text-[#008069] dark:text-[#00A884]">
          <Lock className="h-3 w-3" />
          <span className="text-[11px] font-semibold">
            Secure
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat Room Page
// ---------------------------------------------------------------------------

function ChatRouter() {
  const params = useParams();
  const searchParams = useSearchParams();
  const conversationId = params?.chatId as string;
  const pathname = usePathname();
  const basePath = pathname?.startsWith("/business") ? "/business/chats" : "/chats";
  const typeParam = searchParams.get("type");
  const rawRecipientId = searchParams.get("recipientId");
  const recipientIdFromQuery = rawRecipientId && rawRecipientId !== "null" && rawRecipientId !== "undefined" ? rawRecipientId : null;
  const bizHandle = searchParams.get("bizHandle");

  const [isGroup, setIsGroup] = useState<boolean>(() => {
    if (typeParam === "group") return true;
    return false;
  });

  useEffect(() => {
    if (typeParam === "group") {
      setIsGroup(true);
      if (typeof window !== "undefined" && conversationId) {
        localStorage.setItem(`is_group_${conversationId}`, "true");
      }
      return;
    }
    if (typeof window !== "undefined" && conversationId) {
      const cached = localStorage.getItem(`is_group_${conversationId}`);
      if (cached === "true") {
        setIsGroup(true);
        return;
      }
    }
    // Auto-detect if this ID belongs to a group when recipientId and bizHandle are absent
    if (!recipientIdFromQuery && !bizHandle && conversationId) {
      groupService.fetchGroupDetails(conversationId).then((res) => {
        if (res?.success && res?.data) {
          setIsGroup(true);
          if (typeof window !== "undefined") {
            localStorage.setItem(`is_group_${conversationId}`, "true");
          }
        } else {
          if (typeof window !== "undefined") {
            localStorage.setItem(`is_group_${conversationId}`, "false");
          }
        }
      }).catch(() => {});
    }
  }, [conversationId, recipientIdFromQuery, bizHandle, typeParam]);

  if (conversationId === "official") {
    return <OfficialAnnouncementChatView />;
  }

  if (isGroup) {
    return <GroupChatView groupId={conversationId} backUrl={basePath} />;
  }

  return <ChatRoomPageContent />;
}

export default function ChatRoomPage() {
  return (
    <React.Suspense fallback={<div className="flex h-full w-full items-center justify-center bg-[#F8FAFC] dark:bg-[#0C1317]"><Loader2 className="h-8 w-8 animate-spin text-[#3B58F5]" /></div>}>
      <ChatRouter />
    </React.Suspense>
  );
}

function ChatRoomPageContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const basePath = pathname.startsWith("/business") ? "/business/chats" : "/chats";
  const { initiateCall } = useCallContext();
  const { isUserOnline } = usePresence();
  const { contacts, getContact, refetchContacts } = useContacts();

  // The route param is the CONVERSATION ID
  const conversationId = params.chatId as string;

  // Read query params via useState initializer functions — this is SSR-safe
  // (useSearchParams() is consistent between server and client) and the values
  // are frozen after the first render (useState init only runs once), so
  // subsequent re-renders triggered by useSearchParams() won't re-initialize
  // the component or cause cascading state changes.
  const [recipientIdFromQuery] = useState(() => {
    const r = searchParams.get("recipientId");
    return r && r !== "null" && r !== "undefined" ? r : "";
  });

  // ── B2C Bridge params ──────────────────────────────────────────────────────
  // When a user clicks a business in NewMessageModal, these params are set.
  const [bizHandle] = useState(() => searchParams.get("bizHandle") || "");
  const [bizName] = useState(() => searchParams.get("bizName") || "");
  const [bizVerified] = useState(() => searchParams.get("bizVerified") === "true");
  const [isBizChat, setIsBizChat] = useState<boolean>(!!bizHandle);

  // ── State ──────────────────────────────────────────────────────────────────
  const [currentUserId, setCurrentUserId] = useState<string>("");
  const [recipientId, setRecipientId] = useState<string>(() => {
    return recipientIdFromQuery || "";
  });
  const [isInitializing, setIsInitializing] = useState(true);
  const [recipient, setRecipient] = useState<UserProfile | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [isContactProfileOpen, setIsContactProfileOpen] = useState(false);
  const [isSecurityCodeOpen, setIsSecurityCodeOpen] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const [isRecipientInContacts, setIsRecipientInContacts] = useState(true);
  const [isAddingContact, setIsAddingContact] = useState(false);
  const [isAddContactDismissed, setIsAddContactDismissed] = useState(false);

  useEffect(() => {
    setIsMounted(true);
    if (!recipientId && conversationId && typeof window !== "undefined") {
      try {
        const cached = sessionStorage.getItem(`active_peer_${conversationId}`);
        if (cached && cached !== "null" && cached !== "undefined") {
          setRecipientId(cached);
        }
      } catch {}
    }
  }, [conversationId, recipientId]);

  useEffect(() => {
    if (recipientId && recipientId !== "null" && recipientId !== "undefined" && typeof window !== "undefined" && conversationId) {
      try {
        sessionStorage.setItem(`active_peer_${conversationId}`, recipientId);
      } catch {}
    }
  }, [conversationId, recipientId]);

  // B2C: track whether we know the bizHandle for this conversation
  // (needed to route ALL subsequent messages through contactBusiness REST API).
  const [resolvedBizHandle, setResolvedBizHandle] = useState<string>(bizHandle);
  const bizHandleRef = useRef<string>(bizHandle);
  const [isSendingFirstBizMessage, setIsSendingFirstBizMessage] =
    useState(false);
  // bizTicketCreated is kept for the welcome-banner hide logic
  const [bizTicketCreated, setBizTicketCreated] = useState(false);
  const [blockStatus, setBlockStatus] = useState<{
    isBlocked: boolean;
    isBlockedByMe: boolean;
    hasBlockedMe: boolean;
  } | null>(null);

  // ── Disappearing Messages ──────────────────────────────────────────────────
  // Stored as seconds (null = off). Loaded from the conversation metadata and
  // kept in sync with the other participant via socket events.
  const [disappearAfterSeconds, setDisappearAfterSeconds] = useState<number | null>(null);
  // Ticker: forces a re-render every second so expired messages vanish in real-time.
  const [tick, setTick] = useState(0);

  const [isMuted, setIsMuted] = useState(false);
  const [replyingTo, setReplyingTo] = useState<QuotedMessage | null>(null);

  // Clipboard Paste & Drag-and-Drop Media states
  const [pastedMediaFile, setPastedMediaFile] = useState<File | null>(null);
  const [pastedMediaCaption, setPastedMediaCaption] = useState<string>("");
  const [isMediaPreviewOpen, setIsMediaPreviewOpen] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const parentRef = useRef<HTMLDivElement>(null);

  // ── Initialization ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!conversationId) return;

    const init = async () => {
      try {
        let myUserId = "";
        const token = localStorage.getItem("accessToken");
        if (token) {
          const decoded = parseJwt(token);
          if (decoded) {
            myUserId = decoded.sub || decoded.id || "";
            setCurrentUserId(myUserId);
          }
        }

        // B2C threads: no need to resolve recipient — the header handles display.
        if (isBizChat) {
          setIsInitializing(false);
          return;
        }

        let finalRecipientId = recipientIdFromQuery;

        try {
          const convsRes = await chatService.fetchMyConversations();
          if (convsRes?.success && Array.isArray(convsRes?.data)) {
            const conv = convsRes.data.find(
              (c: any) => c.id === conversationId,
            );
            
            // Load the disappear setting unconditionally if the conversation is found
            if (conv) {
              setIsMuted(conv.isMuted || false);
              let timer = conv.disappearAfterSeconds !== undefined ? conv.disappearAfterSeconds : null;
              if (!conv.workspaceId && !conv.groupId && typeof window !== "undefined") {
                const stored = localStorage.getItem("callschat_default_disappear_seconds");
                if (stored && stored !== "null" && stored !== "0") {
                  const parsed = parseInt(stored, 10);
                  if (!isNaN(parsed) && parsed > 0 && timer !== parsed) {
                    timer = parsed;
                    void chatService.setDisappearSettings(conv.id, parsed).catch(() => {});
                  }
                }
              }
              setDisappearAfterSeconds(timer);
            }

            if (
              conv?.workspaceId ||
              conv?.lastMessage?.ticketId ||
              (conv && !conv.otherUserId) // B2C where I am the business
            ) {
              setIsBizChat(true);
              const handle =
                conv?.businessHandle || conv?.otherUserHandle || "";
              if (handle) {
                setResolvedBizHandle(handle);
                bizHandleRef.current = handle;
              }
              setBizTicketCreated(true);
            }
            
            if (conv?.otherUserId) {
              finalRecipientId = conv.otherUserId;
              setRecipientId(finalRecipientId);
              if (typeof window !== "undefined" && conversationId) {
                try {
                  sessionStorage.setItem(`active_peer_${conversationId}`, finalRecipientId);
                } catch {}
              }

              const contact = getContact(conv.otherUserId);
              const resolved = resolveDisplayName(
                {
                  userId: conv.otherUserId,
                  phone: contact?.phoneNumber,
                  profileDisplayName: contact?.customName || contact?.displayName || conv.otherUserName,
                },
                contact
              );

              setIsRecipientInContacts(Boolean(contact || resolved.isSaved));

              const recipientName = resolved.title || conv.otherUserName || "Unknown";
              const isVerifiedPeer = Boolean((conv as any).isVerified || contact?.isVerified);
              const peerAccountType = (conv as any).accountType || (contact as any)?.accountType || "USER";

              setRecipient({
                id: conv.otherUserId,
                name: recipientName,
                avatarUrl:
                  conv.otherUserAvatar ||
                  contact?.avatarUrl ||
                  `https://ui-avatars.com/api/?name=${encodeURIComponent(recipientName)}&background=F4F6FC&color=3B58F5`,
                isOnline: conv.otherUserOnline || false,
                isVerified: isVerifiedPeer,
                accountType: peerAccountType,
                phone: contact?.phoneNumber || undefined,
              });
              setIsInitializing(false);
              return;
            }
          }
        } catch {
          // fall through to fallback contact lookup if fetchMyConversations fails
        }

        let cachedUnlistedName = "";
        let cachedUnlistedAvatar = "";
        if (!finalRecipientId && typeof window !== "undefined" && conversationId) {
          try {
            const cachedPeer = sessionStorage.getItem(`active_peer_${conversationId}`);
            if (cachedPeer && cachedPeer !== "null" && cachedPeer !== "undefined") {
              finalRecipientId = cachedPeer;
            }
            if (myUserId) {
              const rawUnlisted = sessionStorage.getItem(`callschat_unlisted_convs_${myUserId}`);
              if (rawUnlisted) {
                const parsed = JSON.parse(rawUnlisted);
                if (Array.isArray(parsed)) {
                  const match = parsed.find((c: { id?: string }) => c?.id === conversationId);
                  if (match) {
                    if (!finalRecipientId && match.otherUserId) {
                      finalRecipientId = match.otherUserId;
                    }
                    if (match.otherUserName) cachedUnlistedName = match.otherUserName;
                    if (match.otherUserAvatar) cachedUnlistedAvatar = match.otherUserAvatar;
                  }
                }
              }
            }
          } catch {}
        }

        if (finalRecipientId && finalRecipientId !== "null" && finalRecipientId !== "undefined") {
          setRecipientId(finalRecipientId);
          if (typeof window !== "undefined" && conversationId) {
            try {
              sessionStorage.setItem(`active_peer_${conversationId}`, finalRecipientId);
            } catch {}
          }

          const contact = getContact(finalRecipientId);
          const resolved = resolveDisplayName(
            {
              userId: finalRecipientId,
              phone: contact?.phoneNumber,
              profileDisplayName: contact?.customName || contact?.displayName || cachedUnlistedName || undefined,
            },
            contact
          );

          setIsRecipientInContacts(Boolean(contact || resolved.isSaved));

          const displayName = resolved.title || cachedUnlistedName || "Chat";
          const isVerifiedPeer = Boolean(contact?.isVerified);
          const peerAccountType = (contact as any)?.accountType || "USER";

          setRecipient({
            id: finalRecipientId,
            name: displayName,
            avatarUrl:
              contact?.avatarUrl ||
              cachedUnlistedAvatar ||
              `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=F4F6FC&color=3B58F5`,
            isOnline: false,
            isVerified: isVerifiedPeer,
            accountType: peerAccountType,
            phone: contact?.phoneNumber || undefined,
          });

          // Fetch block status
          try {
            const baseUrl =
              process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:8000/api/v1";
            const token = localStorage.getItem("accessToken");
            const blockRes = await fetch(
              `${baseUrl}/user/block/${finalRecipientId}/status`,
              {
                headers: { Authorization: `Bearer ${token}` },
              },
            );
            const blockData = await blockRes.json();
            if (blockData.success) {
              setBlockStatus(blockData.data);
            }
          } catch (e) {
            console.error("Failed to fetch block status", e);
          }
        }
      } catch (err) {
        console.error("Failed to initialize chat room", err);
      } finally {
        setIsInitializing(false);
      }
    };

    init();
  }, [conversationId, recipientIdFromQuery, isBizChat]);

  // ── Reactive Contact & Recipient Sync ─────────────────────────────────────
  // Reactively re-evaluates contact status and display name when ContactsContext
  // finishes loading or updating asynchronously over the network.
  useEffect(() => {
    if (!recipientId || isBizChat) return;

    const contact = getContact(recipientId);
    // A user is a saved contact if a formal contact record exists (not a synthetic direct conversation)
    const isSaved = Boolean(contact && (!contact.id || !contact.id.startsWith("conv_")));

    setIsRecipientInContacts(isSaved);

    if (contact) {
      const resolved = resolveDisplayName(
        {
          userId: recipientId,
          phone: contact.phoneNumber,
          profileDisplayName: contact.customName || contact.displayName || recipient?.name?.replace(/^~/, ""),
        },
        contact
      );

      setRecipient((prev) => {
        const newName = resolved.title || prev?.name || contact.customName || contact.displayName || "Unknown";
        const newVerified = Boolean(contact.isVerified || prev?.isVerified);
        const newAccountType = (contact as any).accountType || prev?.accountType;
        if (
          prev &&
          prev.name === newName &&
          prev.phone === contact.phoneNumber &&
          (prev.avatarUrl === contact.avatarUrl || !contact.avatarUrl) &&
          prev.isVerified === newVerified &&
          prev.accountType === newAccountType
        ) {
          return prev;
        }
        if (!prev) {
          return {
            id: recipientId,
            name: newName,
            phone: contact.phoneNumber || undefined,
            avatarUrl: contact.avatarUrl || `https://ui-avatars.com/api/?name=${encodeURIComponent(newName)}&background=F4F6FC&color=3B58F5`,
            isOnline: false,
            isVerified: newVerified,
            accountType: newAccountType,
          };
        }
        return {
          ...prev,
          name: newName,
          phone: contact.phoneNumber || prev.phone,
          avatarUrl: contact.avatarUrl || prev.avatarUrl,
          isVerified: newVerified,
          accountType: newAccountType,
        };
      });
    }
  }, [recipientId, contacts, getContact, isBizChat, recipient?.name]);

  const {
    messages,
    sendMessage,
    editMessage,
    toggleReaction,
    pinnedMessages,
    pinMessage,
    clearMessages,
    isReady,
    isUploading,
    unsendMessage,
    typingUsers,
    handleTyping,
    requestManualResend,
    recipientPublicKey,
    loadMoreMessages,
    hasMoreMessages,
    isLoadingMore,
    isLoadingHistory,
    historyError,
    siblingConversationIds,
    retryMessage,
  } = useChat(conversationId, currentUserId, recipientId, isBizChat);

  // ── Fallback Peer Resolution from Message History ────────────────────────
  // When an unlisted or direct-URL thread is opened without ?recipientId=,
  // derive the peer's userId and profile metadata from loaded messages or receipts.
  useEffect(() => {
    if (isBizChat || !currentUserId) return;

    const peerMsg = messages.find(
      (m) => m.senderId && m.senderId !== currentUserId && m.senderId !== "system" && !m.isSystem
    );
    const receiptPeerId =
      !peerMsg?.senderId
        ? messages
            .flatMap((m) => m.receipts || [])
            .find((r) => r.userId && r.userId !== currentUserId)?.userId || ""
        : "";
    const derivedPeerId = recipientId || peerMsg?.senderId || receiptPeerId;

    if (!derivedPeerId) return;

    if (!recipientId) {
      setRecipientId(derivedPeerId);
      if (typeof window !== "undefined" && conversationId) {
        try {
          sessionStorage.setItem(`active_peer_${conversationId}`, derivedPeerId);
        } catch {}
      }
    }

    const contact = getContact(derivedPeerId);
    const senderName = peerMsg?.sender?.displayName || peerMsg?.sender?.username || undefined;
    const resolved = resolveDisplayName(
      {
        userId: derivedPeerId,
        phone: contact?.phoneNumber,
        profileDisplayName: contact?.customName || contact?.displayName || senderName,
      },
      contact
    );
    const displayName = resolved.title || senderName || "Chat";
    const resolvedAvatar =
      contact?.avatarUrl ||
      peerMsg?.sender?.avatarUrl ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=F4F6FC&color=3B58F5`;
    const isVerifiedPeer = Boolean(contact?.isVerified || peerMsg?.sender?.isVerified);
    const peerAccountType =
      (contact as any)?.accountType || peerMsg?.sender?.accountType || "USER";

    setRecipient((prev) => {
      if (prev && prev.name && prev.name !== "Chat" && prev.name !== "Unknown") {
        return prev;
      }
      return {
        id: derivedPeerId,
        name: displayName,
        avatarUrl: resolvedAvatar,
        isOnline: prev?.isOnline ?? false,
        isVerified: isVerifiedPeer,
        accountType: peerAccountType,
        phone: contact?.phoneNumber || prev?.phone,
      };
    });
  }, [recipientId, messages, currentUserId, isBizChat, conversationId, getContact]);

  // ── Disappear ticker ─────────────────────────────────────────────────────
  // Runs every second ONLY when there are active disappearing messages so timers
  // are re-evaluated without forcing continuous re-renders on regular chats.
  useEffect(() => {
    const hasDisappearing =
      disappearAfterSeconds !== null ||
      messages.some((m) => m.disappearAfterSeconds != null);

    if (!hasDisappearing) return;

    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [disappearAfterSeconds, messages]);

  // ── Socket: listen for real-time disappear setting changes ───────────────
  const { socket } = useSocket();
  useEffect(() => {
    if (!socket) return;
    const handler = (payload: { conversationId: string; disappearAfterSeconds: number | null }) => {
      if (payload.conversationId === conversationId) {
        setDisappearAfterSeconds(payload.disappearAfterSeconds);
      }
    };
    socket.on("chat:disappear_updated", handler);
    return () => { socket.off("chat:disappear_updated", handler); };
  }, [socket, conversationId]);

  // ── Virtualization & Visible Message Computation ──────────────────────────
  const visibleMsgs = useMemo(() => {
    return messages.filter((msg) => {
      const timer = (msg as any).disappearAfterSeconds ?? disappearAfterSeconds;
      return !isMessageExpired(msg.createdAt, timer);
    });
  }, [messages, disappearAfterSeconds, tick]);

  const rowVirtualizer = useVirtualizer({
    count: visibleMsgs.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 72,
    overscan: 8,
  });

  const isAtBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const isPaginatingRef = useRef(false);
  const prevScrollHeightRef = useRef(0);

  const handleScroll = useCallback(() => {
    if (!parentRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = parentRef.current;
    isAtBottomRef.current = scrollHeight - scrollTop - clientHeight < 120;

    // Trigger loading older messages when user scrolls near the top
    if (scrollTop < 80 && hasMoreMessages && !isLoadingMore && !isPaginatingRef.current) {
      isPaginatingRef.current = true;
      prevScrollHeightRef.current = scrollHeight;
      loadMoreMessages().finally(() => {
        isPaginatingRef.current = false;
      });
    }
  }, [hasMoreMessages, isLoadingMore, loadMoreMessages]);

  const scrollToBottom = useCallback(
    (behavior: "smooth" | "auto" = "smooth") => {
      if (visibleMsgs.length > 0) {
        rowVirtualizer.scrollToIndex(visibleMsgs.length - 1, { align: "end", behavior });
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior });
      }
    },
    [visibleMsgs.length, rowVirtualizer]
  );

  const scrollToMessage = useCallback(
    (messageId: string) => {
      const targetIdx = visibleMsgs.findIndex((m) => m.id === messageId);
      if (targetIdx !== -1) {
        rowVirtualizer.scrollToIndex(targetIdx, { align: "center", behavior: "smooth" });
        setTimeout(() => {
          const el = document.getElementById(`msg-${messageId}`);
          if (el) {
            el.classList.remove("highlight-pulse");
            void el.offsetWidth; // trigger reflow
            el.classList.add("highlight-pulse");
            setTimeout(() => el.classList.remove("highlight-pulse"), 2500);
          }
        }, 200);
      } else {
        toast.info("Original message is further up in history");
      }
    },
    [visibleMsgs, rowVirtualizer]
  );

  useEffect(() => {
    if (visibleMsgs.length === 0) return;
    const isInitial = prevCountRef.current === 0;

    if (isPaginatingRef.current) {
      if (parentRef.current && prevScrollHeightRef.current > 0) {
        const heightDiff = parentRef.current.scrollHeight - prevScrollHeightRef.current;
        parentRef.current.scrollTop = heightDiff;
        prevScrollHeightRef.current = 0;
      }
      isPaginatingRef.current = false;
      prevCountRef.current = visibleMsgs.length;
      return;
    }

    prevCountRef.current = visibleMsgs.length;

    if (isInitial || isAtBottomRef.current) {
      requestAnimationFrame(() => {
        rowVirtualizer.scrollToIndex(visibleMsgs.length - 1, {
          align: "end",
          behavior: isInitial ? "auto" : "smooth",
        });
      });
    }
  }, [visibleMsgs.length, rowVirtualizer]);

  useEffect(() => {
    if (messages.length > 0) {
      setBizTicketCreated(true);
    }
  }, [messages.length]);

  const siblingConvIdsKey = siblingConversationIds.join(",");

  // Mark conversation (and any peer sibling threads) as read
  useEffect(() => {
    if (!conversationId) return;
    const now = new Date().toISOString();
    const sibIds = siblingConvIdsKey ? siblingConvIdsKey.split(",").filter(Boolean) : [];
    const targetIds = [conversationId, ...sibIds];
    try {
      const raw = localStorage.getItem("lastReadMap");
      const map: Record<string, string> = raw ? JSON.parse(raw) : {};
      for (const cid of targetIds) {
        map[cid] = now;
      }
      localStorage.setItem("lastReadMap", JSON.stringify(map));
    } catch {
      // ignore
    }
    for (const cid of targetIds) {
      void chatService.markConversationAsRead(cid);
    }
  }, [conversationId, siblingConvIdsKey]);

  const handleAddContact = async () => {
    if (!recipientId) return;
    try {
      setIsAddingContact(true);
      await ContactService.addMutualContact(recipientId);
      setIsRecipientInContacts(true);
      await refetchContacts();
      toast.success("Added to contacts");
    } catch (err: any) {
      if (err?.response?.status === 409) {
        setIsRecipientInContacts(true);
        await refetchContacts();
        toast.info("User is already in your contacts");
      } else {
        toast.error("Failed to add contact");
      }
    } finally {
      setIsAddingContact(false);
    }
  };

  // ── Send Handler ──────────────────────────────────────────────────────────
  /**
   * For B2C chats, ALL messages go through CustomerService.contactBusiness
   * (which correctly links ticketId, stores plaintext, and emits NEW_TICKET_MESSAGE
   * so the business inbox receives them in real-time).
   *
   * The generic chat:send_message WebSocket path MUST NOT be used for B2C
   * because it creates messages without ticketId, which are invisible to the
   * business inbox and may inadvertently encrypt the payload.
   */
  const handleSend = async (text: string, file: File | null) => {
    if (!currentUserId) return;

    const effectiveBizHandle = resolvedBizHandle || bizHandleRef.current;

    if (
      isBizChat &&
      effectiveBizHandle &&
      effectiveBizHandle.length >= 2 &&
      text.trim()
    ) {
      // B2C path: always use the REST API, regardless of whether the ticket
      // was already created. contactBusiness handles both new and existing tickets.
      setIsSendingFirstBizMessage(true);
      try {
        const res = await CustomerService.contactBusiness(
          effectiveBizHandle,
          text.trim(),
        );
        if (res.success) {
          setBizTicketCreated(true);
        } else {
          toast.error("Failed to send message to business.");
        }
      } catch (err: any) {
        toast.error(
          err?.response?.data?.error?.message || "Failed to send message.",
        );
      } finally {
        setIsSendingFirstBizMessage(false);
      }
      return;
    }

    // Personal P2P DM path — encrypted WebSocket channel.
    const currentReply = replyingTo;
    setReplyingTo(null);
    sendMessage(text, currentUserId, file, false, currentReply);
  };

  // Handle global paste for media (e.g. screenshots, copied photos, files)
  useEffect(() => {
    const handleWindowPaste = (e: ClipboardEvent) => {
      // Don't intercept if user is typing in another modal/search dialog
      const activeEl = document.activeElement;
      if (
        activeEl &&
        (activeEl.closest("[role='dialog']") ||
          (activeEl.tagName === "INPUT" && (activeEl as HTMLInputElement).type === "text")) &&
        !isMediaPreviewOpen
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            if (file.size > 25 * 1024 * 1024) {
              toast.error("File size exceeds the 25MB maximum limit.");
              return;
            }
            setPastedMediaFile(file);
            setPastedMediaCaption("");
            setIsMediaPreviewOpen(true);
            return;
          }
        }
      }
    };

    window.addEventListener("paste", handleWindowPaste);
    return () => window.removeEventListener("paste", handleWindowPaste);
  }, [isMediaPreviewOpen]);

  const handleMediaSelectFromInput = (file: File, initialCaption?: string) => {
    setPastedMediaFile(file);
    setPastedMediaCaption(initialCaption || "");
    setIsMediaPreviewOpen(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDraggingFile) setIsDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingFile(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      if (file.size > 25 * 1024 * 1024) {
        toast.error("File size exceeds the 25MB maximum limit.");
        return;
      }
      setPastedMediaFile(file);
      setPastedMediaCaption("");
      setIsMediaPreviewOpen(true);
    }
  };

  if (!conversationId) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#F8FAFC] dark:bg-[#0C1317]">
        <Loader2 className="h-8 w-8 animate-spin text-[#3B58F5]" />
      </div>
    );
  }

  return (
    <div
      className="flex h-full w-full min-w-0 flex-col bg-[#F8FAFC] dark:bg-[#0C1317] relative overflow-hidden"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Drag & drop overlay */}
      {isDraggingFile && (
        <div className="absolute inset-0 z-50 bg-[#00A884]/20 backdrop-blur-xs flex flex-col items-center justify-center border-2 border-dashed border-[#00A884] rounded-2xl pointer-events-none transition-all">
          <div className="bg-white dark:bg-[#111b21] p-6 rounded-2xl shadow-2xl flex flex-col items-center gap-3 animate-in zoom-in-95">
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-950/60 flex items-center justify-center text-[#00A884]">
              <Images className="w-7 h-7" />
            </div>
            <p className="font-semibold text-gray-800 dark:text-gray-100 text-sm">Drop file to send to chat</p>
            <p className="text-xs text-gray-500">Photos, videos, or documents</p>
          </div>
        </div>
      )}

      {/* ── Header ──────────────────────────────────────────────────────── */}
      {isBizChat ? (
        <BusinessChatHeader
          bizName={bizName || bizHandle || recipient?.name || "Unknown"}
          bizHandle={bizHandle || resolvedBizHandle}
          bizVerified={bizVerified}
          onBack={() => router.push(basePath)}
          recipientId={recipientId}
          recipient={recipient}
          initiateCall={initiateCall}
          blockStatus={blockStatus}
        />
      ) : (
        <div className="flex items-center justify-between gap-2 bg-white/95 dark:bg-[#202C33]/95 backdrop-blur-md px-4 py-2.5 border-b border-[#E2E8F0] dark:border-[#222D34] shadow-xs z-20 shrink-0 text-[#111B21] dark:text-[#E9EDEF]">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Link
              href={basePath}
              className="lg:hidden shrink-0 rounded-full p-2 transition-colors hover:bg-black/5 dark:hover:bg-white/10 text-[#54656F] dark:text-[#8696A0]"
              aria-label="Back"
            >
              <ArrowLeft className="h-5 w-5" strokeWidth={2} />
            </Link>
            <div 
              className="flex items-center gap-3 cursor-pointer group min-w-0 flex-1"
              onClick={() => setIsContactProfileOpen(true)}
            >
              <div className="relative shrink-0">
                {isInitializing && !recipient ? (
                  <div className="h-10 w-10 rounded-full bg-[#E2E8F0] dark:bg-[#2A3942] animate-pulse" />
                ) : (
                  <AvatarImage
                    src={recipient?.avatarUrl ? getOptimizedImageUrl(recipient.avatarUrl, 80, 80) : null}
                    alt={recipient?.name || "Chat"}
                    size={40}
                    className="shadow-xs"
                  />
                )}
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <h2 className="text-[16px] font-semibold text-[#111B21] dark:text-[#E9EDEF] tracking-tight group-hover:text-[#00A884] transition-colors truncate">
                    {recipient?.name || (isInitializing ? "Loading..." : "Chat")}
                  </h2>
                  {recipient?.isVerified && (
                    <VerifiedBadge
                      type={recipient?.accountType === "BUSINESS" ? "BUSINESS" : "USER"}
                      size="sm"
                    />
                  )}
                </div>
                {isInitializing ? (
                  <span className="text-[11.5px] font-normal text-[#667781] dark:text-[#8696A0]">
                    Connecting...
                  </span>
                ) : blockStatus?.isBlocked ? (
                  <span className="text-[11.5px] font-normal text-[#667781] dark:text-[#8696A0]">Offline</span>
                ) : (isMounted && isUserOnline(recipientId)) || recipient?.isOnline ? (
                  <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#00A884]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#25D366] animate-pulse" />
                    Active now
                  </span>
                ) : (
                  <span className="text-[11.5px] font-normal text-[#667781] dark:text-[#8696A0]">
                    Offline
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={() =>
                recipientId &&
                initiateCall(
                  recipientId,
                  "VIDEO",
                  recipient?.name,
                  recipient?.avatarUrl,
                )
              }
              disabled={!isMounted || !recipientId || blockStatus?.isBlocked}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50"
              title="Video call"
            >
              <Video className="h-4.5 w-4.5" strokeWidth={1.8} />
            </button>
            <button
              onClick={() =>
                recipientId &&
                initiateCall(
                  recipientId,
                  "AUDIO",
                  recipient?.name,
                  recipient?.avatarUrl,
                )
              }
              disabled={!isMounted || !recipientId || blockStatus?.isBlocked}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50"
              title="Audio call"
            >
              <Phone className="h-4.5 w-4.5" strokeWidth={1.8} />
            </button>
            {isMounted && recipientId && (
              <ChatOptionsMenu
                conversationId={conversationId}
                peerId={recipientId}
                onMediaInfoClick={() => setGalleryOpen(true)}
                onClearSuccess={clearMessages}
                blockStatus={blockStatus}
                setBlockStatus={setBlockStatus}
                disappearAfterSeconds={disappearAfterSeconds}
                onDisappearUpdated={setDisappearAfterSeconds}
                onViewContact={() => setIsContactProfileOpen(true)}
                onSecurityCodeClick={() => setIsSecurityCodeOpen(true)}
                isMuted={isMuted}
                onMuteToggle={setIsMuted}
              />
            )}
          </div>
        </div>
      )}

      {/* ── B2C Welcome Banner ────────────────────────────────────────────── */}
      {isBizChat && !bizTicketCreated && messages.length === 0 && (
        <div className="shrink-0 border-b border-[#E2E8F0] dark:border-[#222D34] bg-white dark:bg-[#182229] px-4 py-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#00A884]/15 border border-[#00A884]/20">
              <Building2 className="h-4.5 w-4.5 text-[#00A884]" />
            </div>
            <div>
              <p className="text-[13px] font-bold text-[#111B21] dark:text-[#E9EDEF]">
                You're chatting with {bizName || bizHandle}
              </p>
              <p className="text-[12px] text-[#667781] dark:text-[#8696A0] mt-0.5">
                Send your first message to open a support ticket. A team member will reply soon.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ── Ephemeral Banner ──────────────────────────────────────────────── */}
      {!isBizChat && (disappearAfterSeconds || messages.some((m) => (m as any).disappearAfterSeconds)) && (
        <div className="shrink-0 border-b border-purple-200/60 dark:border-purple-900/40 bg-purple-50/80 dark:bg-purple-950/20 px-4 py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-[14px]" role="img" aria-label="timer">⏱️</span>
            <span className="text-[12px] font-bold text-purple-700 dark:text-purple-300">
              Disappearing messages
            </span>
            {disappearAfterSeconds && (
              <>
                <span className="text-[11px] font-medium text-purple-400">·</span>
                <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300">
                  {disappearAfterSeconds === 86400
                    ? "24 hours"
                    : disappearAfterSeconds === 604800
                      ? "7 days"
                      : disappearAfterSeconds === 2592000
                        ? "90 days"
                        : `${disappearAfterSeconds}s`}
                </span>
              </>
            )}
          </div>
          <span className="text-[11px] font-medium text-purple-500">
            Auto-delete active
          </span>
        </div>
      )}

      {/* ── Add to Contact Banner ──────────────────────────────────────────── */}
      {!isBizChat && Boolean(recipientId) && !isRecipientInContacts && !isAddContactDismissed && !isInitializing && !blockStatus?.isBlocked && (
        <div className="shrink-0 border-b border-[#E2E8F0] dark:border-[#222D34] bg-white dark:bg-[#182229] px-4 py-2.5 flex items-center justify-between gap-3 shadow-2xs z-10">
          <div className="flex flex-col">
            <span className="text-[12.5px] font-semibold text-[#111B21] dark:text-[#E9EDEF]">
              Know {recipient?.name || "this user"}? Add to contacts.
            </span>
            <span className="text-[11px] text-[#667781] dark:text-[#8696A0]">
              Save this contact to find them easily in chats and calls.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleAddContact}
              disabled={isAddingContact}
              className="shrink-0 rounded-full bg-[#00A884] hover:bg-[#008069] px-3.5 py-1 text-xs font-bold text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
            >
              {isAddingContact ? (
                <span className="flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> Adding...
                </span>
              ) : (
                "Add Contact"
              )}
            </button>
            <button
              onClick={() => setIsAddContactDismissed(true)}
              aria-label="Dismiss banner"
              className="p-1 rounded-full text-[#667781] hover:text-[#111B21] dark:text-[#8696A0] dark:hover:text-[#E9EDEF] hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Pinned Messages Banner */}
      {pinnedMessages && pinnedMessages.length > 0 && (
        <div className="bg-[#FFF8E7] dark:bg-[#202C33] border-b border-[#FFE8A3]/70 dark:border-[#2A3942] px-4 py-2 flex items-center justify-between shrink-0 shadow-2xs transition-all duration-200 z-10">
          <div 
            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer group/pin"
            onClick={() => {
              const targetId = pinnedMessages[0]?.messageId;
              if (targetId) {
                const el = document.getElementById(`msg-${targetId}`);
                if (el) {
                  el.scrollIntoView({ behavior: "smooth", block: "center" });
                  el.classList.add("bg-yellow-100/60", "transition-colors", "duration-500");
                  setTimeout(() => el.classList.remove("bg-yellow-100/60"), 2000);
                } else {
                  toast.info("Pinned message is further up in chat history");
                }
              }
            }}
          >
            <div className="w-7 h-7 rounded-full bg-[#00A884]/15 flex items-center justify-center shrink-0 text-[#00A884] group-hover/pin:bg-[#00A884]/25 transition-colors">
              <Pin className="w-3.5 h-3.5 rotate-45" />
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-[#008069] dark:text-[#00A884] tracking-wide uppercase">
                  Pinned Message {pinnedMessages.length > 1 ? `(1 of ${pinnedMessages.length})` : ""}
                </span>
                {pinnedMessages[0]?.pinnedUntil && (
                  <span className="text-[10px] font-medium text-[#8696A0]">
                    · Expires {new Date(pinnedMessages[0].pinnedUntil).toLocaleDateString()}
                  </span>
                )}
              </div>
              <p className="text-[13px] font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                {pinnedMessages[0]?.previewText || pinnedMessages[0]?.originalMessage?.text || (
                  pinnedMessages[0]?.previewMedia ? `📷 ${pinnedMessages[0].previewMedia}` : "Pinned attachment"
                )}
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-1 shrink-0 ml-2">
            <button
              type="button"
              onClick={() => pinMessage(pinnedMessages[0].messageId, "unpin", undefined, undefined, undefined, "You")}
              className="p-1 rounded-full hover:bg-red-100/80 dark:hover:bg-red-950/40 text-[#8696A0] hover:text-red-600 transition-colors cursor-pointer"
              title="Unpin message"
            >
              <PinOff className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Messages ─────────────────────────────────────────────────────── */}
      <div
        ref={parentRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-5 pr-4 sm:pr-6 chat-canvas-bg custom-scrollbar relative"
      >
        {isLoadingMore && (
          <div className="flex items-center justify-center py-2 shrink-0">
            <Loader2 className="h-5 w-5 animate-spin text-[#00A884]" />
          </div>
        )}
        {visibleMsgs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full z-10 text-[#8F95B2]">
            {isLoadingHistory || (!isReady && !isBizChat) ? (
              <div className="flex flex-col items-center gap-2.5 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-[#00A884]" />
                <span className="text-[12.5px] font-medium text-[#667781] dark:text-[#8696A0]">
                  Loading messages...
                </span>
              </div>
            ) : historyError ? (
              <div className="flex flex-col items-center gap-3 text-center max-w-xs bg-white/90 dark:bg-[#182229] border border-[#E2E8F0] dark:border-[#2A3942] rounded-2xl px-5 py-4 shadow-xs">
                <p className="text-[13px] font-medium text-[#54656F] dark:text-[#8696A0]">
                  {historyError}
                </p>
                <Link
                  href={basePath}
                  className="rounded-full bg-[#00A884] hover:bg-[#008069] px-4 py-1.5 text-xs font-semibold text-white transition-colors"
                >
                  Back to Chats
                </Link>
              </div>
            ) : disappearAfterSeconds ? (
              <div className="flex flex-col items-center gap-3 text-center max-w-[280px]">
                <div className="text-4xl animate-bounce">🔥</div>
                <div className="bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-900/40 rounded-2xl px-5 py-4 text-center shadow-xs">
                  <p className="text-[13px] font-bold text-purple-700 dark:text-purple-300 mb-1">
                    Ephemeral Chat Active
                  </p>
                  <p className="text-[11px] font-medium text-purple-500 leading-relaxed">
                    Messages in this conversation disappear automatically. Send your first secret message.
                  </p>
                </div>
              </div>
            ) : (
              <div className="bg-[#FFF8C6] dark:bg-[#182229] text-[#54656F] dark:text-[#8696A0] text-xs px-4 py-2 rounded-lg text-center shadow-2xs max-w-sm border border-[#FFE8A3]/40 dark:border-white/5 mx-auto">
                <Lock className="inline-block h-3 w-3 mr-1 mb-0.5 text-[#00A884]" />
                {isBizChat
                  ? "Your messages to this business are private and secure."
                  : "Messages are end-to-end encrypted. No one outside of this chat, not even CallsChat, can read or listen to them."}
              </div>
            )}
          </div>
        ) : (
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              width: "100%",
              position: "relative",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const msg = visibleMsgs[virtualRow.index];
              const index = virtualRow.index;
              const prevMsg = index > 0 ? visibleMsgs[index - 1] : null;
              const isFirstOfDay =
                !prevMsg || !isSameDay(prevMsg.createdAt, msg.createdAt);
              const isMe = msg.senderId === currentUserId;
              const showTail =
                index === 0 || isFirstOfDay || prevMsg?.senderId !== msg.senderId;
              const isPinned = pinnedMessages?.some((p: any) => p.messageId === msg.id);

              return (
                <div
                  key={virtualRow.key}
                  ref={rowVirtualizer.measureElement}
                  data-index={virtualRow.index}
                  className="pb-2.5"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                >
                  {isFirstOfDay && (
                    <ChatDateDivider label={formatMessageDateDivider(msg.createdAt)} />
                  )}
                  <MessageBubble
                    msg={msg}
                    isMe={isMe}
                    showTail={showTail}
                    peerId={recipientId}
                    peerName={isBizChat ? bizName : recipient?.name}
                    peerAvatar={isBizChat ? undefined : recipient?.avatarUrl}
                    onOpenSecurityCode={() => setIsSecurityCodeOpen(true)}
                    onManualResend={(msgId) => requestManualResend(msgId)}
                    onRetry={(msgId) => retryMessage(msgId)}
                    disappearAfterSeconds={(msg as any).disappearAfterSeconds ?? disappearAfterSeconds ?? null}
                    onEdit={(msgId, newText) => editMessage(msgId, newText)}
                    isPinned={isPinned}
                    onPin={(dur, previewText, previewMedia) =>
                      pinMessage(
                        msg.id,
                        "pin",
                        dur,
                        previewText || msg.text,
                        previewMedia || msg.mediaType || undefined,
                        "You"
                      )
                    }
                    onUnpin={() =>
                      pinMessage(
                        msg.id,
                        "unpin",
                        undefined,
                        undefined,
                        undefined,
                        "You"
                      )
                    }
                    onUnsend={unsendMessage}
                    onReact={(mId, emoji) => toggleReaction(mId, emoji)}
                    onReply={(m) =>
                      setReplyingTo({
                        id: m.id,
                        senderId: m.senderId,
                        senderName:
                          m.senderId === currentUserId
                            ? "You"
                            : isBizChat
                            ? bizName
                            : recipient?.name || "Contact",
                        text: m.text,
                        mediaUrl: m.mediaUrl,
                        mediaType: m.mediaType,
                      })
                    }
                    onScrollToMessage={scrollToMessage}
                    currentUserId={currentUserId}
                  />
                </div>
              );
            })}
          </div>
        )}
        
        {typingUsers.size > 0 && (
          <TypingIndicator
            name={
              isBizChat
                ? bizName || bizHandle || "Support"
                : recipient?.name || "User"
            }
            avatarUrl={isBizChat ? undefined : recipient?.avatarUrl}
          />
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* ── Input ────────────────────────────────────────────────────────── */}
      {blockStatus?.isBlocked ? (
        <div className="shrink-0 p-4 bg-white border-t border-[#EEF2FF] text-center text-[#6B7A99] font-medium">
          {blockStatus.isBlockedByMe
            ? "You have blocked this contact."
            : "You cannot reply to this conversation."}
        </div>
      ) : (
        <ChatInput
          onSend={handleSend}
          isReady={isBizChat ? true : isReady}
          isUploading={isSendingFirstBizMessage}
          onTyping={handleTyping}
          replyingTo={replyingTo}
          onCancelReply={() => setReplyingTo(null)}
          onMediaSelect={handleMediaSelectFromInput}
        />
      )}

      {/* WhatsApp-style Media Preview Modal for Pasted or Attached Media */}
      <MediaPreviewModal
        isOpen={isMediaPreviewOpen}
        file={pastedMediaFile}
        initialCaption={pastedMediaCaption}
        isUploading={isSendingFirstBizMessage}
        replyingTo={replyingTo}
        onClose={() => {
          setIsMediaPreviewOpen(false);
          setPastedMediaFile(null);
          setPastedMediaCaption("");
        }}
        onSend={(file, caption) => {
          setIsMediaPreviewOpen(false);
          setPastedMediaFile(null);
          setPastedMediaCaption("");
          void handleSend(caption, file);
        }}
      />

      {/* ── Media Gallery ─────────────────────────────────────────────────── */}
      {!isBizChat && (
        <MediaGallery
          conversationId={conversationId}
          open={galleryOpen}
          onOpenChange={setGalleryOpen}
        />
      )}

      {/* ── Contact Profile Modal ─────────────────────────────────────────── */}
      {!isBizChat && recipient && (
        <ContactProfileModal
          isOpen={isContactProfileOpen}
          onClose={() => setIsContactProfileOpen(false)}
          peerId={recipient.id}
          name={recipient.name}
          avatarUrl={recipient.avatarUrl}
          isOnline={recipient.isOnline}
          phone={recipient.phone}
          isVerified={recipient.isVerified}
          accountType={recipient.accountType}
          isBlocked={blockStatus?.isBlocked}
          isBlockedByMe={blockStatus?.isBlockedByMe}
          onOpenSecurityCode={() => setIsSecurityCodeOpen(true)}
          onBlockUser={async () => {
             // This leverages the logic in ChatActionModals if we wanted, but since it's separate, 
             // we'll just toggle it here, or we can use the same state.
             // But actually, ChatActionModals handles blocking via setIsBlockUserOpen.
             // We can just rely on the ChatOptionsMenu's block/unblock for now, or implement a quick toggle here:
             try {
                const token = localStorage.getItem("accessToken");
                const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:8000/api/v1";
                if (blockStatus?.isBlockedByMe) {
                  await fetch(`${baseUrl}/user/block/${recipient.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
                  toast.success("Contact unblocked successfully.");
                } else {
                  await fetch(`${baseUrl}/user/block/${recipient.id}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
                  toast.success("Contact blocked successfully.");
                }
                setBlockStatus(prev => prev ? { ...prev, isBlockedByMe: !prev.isBlockedByMe, isBlocked: !prev.isBlockedByMe || prev.hasBlockedMe } : { isBlocked: true, isBlockedByMe: true, hasBlockedMe: false });
             } catch (e: any) {
                toast.error("Failed to update block status.");
             }
          }}
        />
      )}

      {/* ── Security Code (Safety Number) Modal ────────────────────────────── */}
      {!isBizChat && recipient && (
        <SecurityCodeModal
          isOpen={isSecurityCodeOpen}
          onClose={() => setIsSecurityCodeOpen(false)}
          peerId={recipient.id}
          peerName={recipient.name}
          peerAvatar={recipient.avatarUrl}
          peerPublicKey={recipientPublicKey || undefined}
        />
      )}
    </div>
  );
}
