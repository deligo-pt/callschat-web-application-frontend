import React, { useState, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { getOptimizedImageUrl, getRawMediaUrl } from "@/utils/image";
import { VoiceMessagePlayer } from "./VoiceMessagePlayer";
import { VerifiedBadge } from "@/components/ui/VerifiedBadge";
import { formatFullDateTime } from "@/utils/dateFormatter";
import { useContacts } from "@/context/ContactsContext";
import { resolveDisplayName } from "@/utils/resolveDisplayName";
import {
  Phone,
  Video,
  PhoneMissed,
  PhoneIncoming,
  PhoneOutgoing,
  Loader2,
  FileText,
  Download,
  MoreHorizontal,
  Edit2,
  Pin,
  PinOff,
  Clock,
  Trash2,
  Check,
  CheckCheck,
  Reply,
  Camera,
  Mic,
  Copy,
  ChevronDown,
  ShieldAlert,
  AlertCircle,
  Lock,
  RotateCw,
  Smile,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuLabel,
} from "@/components/ui/context-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { useCallContext } from "@/components/providers/CallContext";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
const LONG_MESSAGE_CHAR_LIMIT = 700;
const LONG_MESSAGE_LINE_LIMIT = 12;

const resolveDocumentFileName = (
  mediaUrl?: string | null,
  explicitFileName?: string | null
): string => {
  if (explicitFileName && explicitFileName.trim()) {
    return explicitFileName.trim();
  }
  if (!mediaUrl || mediaUrl.startsWith("blob:")) {
    return "Document";
  }
  const rawSegment = mediaUrl.split("/").pop()?.split("?")[0] || "";
  if (!rawSegment) return "Document";
  let decoded = rawSegment;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    decoded = rawSegment;
  }
  const cleaned = decoded.replace(/^\d{13}_[a-zA-Z0-9]{6,10}_/, "");
  return cleaned || decoded || "Document";
};

const formatDocumentFileSize = (bytes?: number | null): string | null => {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getCollapsedPreview = (text: string): { isLong: boolean; collapsedText: string } => {
  const lines = text.split("\n");
  const isLong = text.length > LONG_MESSAGE_CHAR_LIMIT || lines.length > LONG_MESSAGE_LINE_LIMIT;
  if (!isLong) {
    return { isLong: false, collapsedText: text };
  }
  let truncated =
    lines.length > LONG_MESSAGE_LINE_LIMIT
      ? lines.slice(0, LONG_MESSAGE_LINE_LIMIT).join("\n")
      : text;
  if (truncated.length > LONG_MESSAGE_CHAR_LIMIT) {
    const slice = truncated.slice(0, LONG_MESSAGE_CHAR_LIMIT);
    const lastSpace = Math.max(slice.lastIndexOf(" "), slice.lastIndexOf("\n"));
    truncated =
      lastSpace > LONG_MESSAGE_CHAR_LIMIT - 40 ? slice.slice(0, lastSpace) : slice;
  }
  return { isLong: true, collapsedText: `${truncated.trimEnd()}…` };
};

const formatTextWithLinks = (text: string) => {
  const urlRegex = /(https?:\/\/[^\s]+)/g;
  return text.split(urlRegex).map((part, i) => {
    if (part.match(urlRegex)) {
      return (
        <a 
          key={i} 
          href={part} 
          target="_blank" 
          rel="noopener noreferrer" 
          className="underline underline-offset-2 hover:opacity-80 transition-opacity"
          onClick={(e) => e.stopPropagation()}
        >
          {part}
        </a>
      );
    }
    return part;
  });
};

interface MessageBubbleProps {
  msg: {
    id: string;
    senderId: string;
    text: string;
    createdAt: string;
    mediaUrl?: string;
    mediaType?: string | null;
    isEdited?: boolean;
    isDeleted?: boolean;
    sender?: {
      id?: string;
      isVerified?: boolean;
      accountType?: string;
      profile?: {
        displayName?: string;
        avatarUrl?: string;
      };
      businessProfile?: {
        companyName?: string;
        isVerified?: boolean;
      };
    };
    senderName?: string;
    isVerified?: boolean;
    accountType?: string;
    replyToId?: string | null;
    replyTo?: {
      id: string;
      senderId: string;
      senderName?: string;
      text: string;
      mediaUrl?: string | null;
      mediaType?: string | null;
      sender?: {
        id?: string;
        isVerified?: boolean;
        accountType?: string;
      };
      isVerified?: boolean;
      accountType?: string;
    } | null;
    receipts?: {
      id: string;
      userId: string;
      deliveredAt: string | null;
      seenAt: string | null;
    }[];
    reactions?: Array<{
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
    }>;
    isSystem?: boolean;
    systemType?: string;
    isRetryExpired?: boolean;
    status?: string;
    uploadProgress?: number;
    uploadError?: string | null;
    fileName?: string | null;
    fileSize?: number | null;
  };
  isMe: boolean;
  showTail: boolean;
  peerId?: string;
  peerName?: string;
  peerAvatar?: string;
  onEdit?: (messageId: string, newText: string) => void;
  isPinned?: boolean;
  onPin?: (durationSeconds?: number, previewText?: string, previewMedia?: string) => void;
  onUnpin?: () => void;
  onUnsend?: (messageId: string) => void;
  onReply?: (msg: any) => void;
  onReact?: (messageId: string, emoji: string) => void;
  onScrollToMessage?: (messageId: string) => void;
  onOpenSecurityCode?: () => void;
  onManualResend?: (messageId: string) => void;
  onRetry?: (messageId: string) => void;
  /** Per-message disappear timer in seconds, or null if not set. */
  disappearAfterSeconds?: number | null;
  currentUserId?: string;
}

export function MessageBubble({
  msg,
  isMe,
  showTail,
  peerId,
  peerName,
  peerAvatar,
  onEdit,
  isPinned,
  onPin,
  onUnpin,
  onUnsend,
  onReply,
  onReact,
  onScrollToMessage,
  onOpenSecurityCode,
  onManualResend,
  onRetry,
  disappearAfterSeconds,
  currentUserId,
}: MessageBubbleProps) {
  // Render system notification bubble (e.g. WhatsApp-style Safety Number change notice)
  if (msg.isSystem) {
    return (
      <div className="flex justify-center my-3 px-4 w-full">
        <div
          onClick={onOpenSecurityCode}
          className="flex items-center gap-2 max-w-md px-4 py-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/50 text-amber-900 dark:text-amber-200 text-xs text-center cursor-pointer hover:bg-amber-100 dark:hover:bg-amber-950/60 transition-colors shadow-2xs group"
        >
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 group-hover:scale-110 transition-transform" />
          <span className="leading-relaxed">{msg.text}</span>
        </div>
      </div>
    );
  }

  const { initiateCall } = useCallContext();
  const [isEditing, setIsEditing] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!isEditing) return;
    const rafId = requestAnimationFrame(() => {
      const el = editTextareaRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [isEditing]);

  const previewCandidate = (msg as any).previewText || (msg as any).rawEncryptedKeys?.previewText;
  const hasValidPreview =
    previewCandidate &&
    typeof previewCandidate === "string" &&
    !previewCandidate.includes("Waiting for this message") &&
    !previewCandidate.includes("Message sent before key update");

  const effectiveDisplayText =
    isMe && (msg.text?.includes("Waiting for this message") || msg.text?.includes("Message sent before key update")) && hasValidPreview
      ? previewCandidate
      : isMe && msg.text?.includes("Waiting for this message")
      ? "🔒 Message sent before key update"
      : msg.text;

  const { getContact } = useContacts();
  const [editText, setEditText] = useState(effectiveDisplayText);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const reactionPickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showReactionPicker) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (reactionPickerRef.current && !reactionPickerRef.current.contains(e.target as Node)) {
        setShowReactionPicker(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showReactionPicker]);

  // ── Grouped Reactions Summary ─────────────────────────────────────────────
  const reactionCounts: { [emoji: string]: number } = {};
  (msg.reactions || []).forEach((r) => {
    reactionCounts[r.emoji] = (reactionCounts[r.emoji] || 0) + 1;
  });
  const hasReactions = Object.keys(reactionCounts).length > 0;
  const myReaction = (msg.reactions || []).find((r) => r.userId === currentUserId);

  // Live countdown in seconds remaining (null = not disappearing)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const getMessageStatus = () => {
    if (msg.status === "WAITING_FOR_PEER_KEY") {
      return "WAITING_FOR_PEER_KEY";
    }
    if (msg.status === "FAILED") {
      return "FAILED";
    }
    if (msg.id.startsWith("optimistic-") && (!msg.receipts || msg.receipts.length === 0)) {
      return "SENDING";
    }
    if (!msg.receipts || msg.receipts.length === 0) return "SENT";
    const recipientReceipts = msg.receipts.filter((r) => r.userId !== msg.senderId);
    const targetReceipts = recipientReceipts.length > 0 ? recipientReceipts : msg.receipts;
    if (targetReceipts.some((r) => r.seenAt)) return "SEEN";
    if (targetReceipts.some((r) => r.deliveredAt)) return "DELIVERED";
    return "SENT";
  };
  const status = getMessageStatus();

  useEffect(() => {
    if (!disappearAfterSeconds) {
      setSecondsLeft(null);
      return;
    }
    const expiresAt = new Date(msg.createdAt).getTime() + disappearAfterSeconds * 1000;
    const calc = () => {
      const remaining = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      setSecondsLeft(remaining);
    };
    calc();
    const id = setInterval(calc, 1000);
    return () => clearInterval(id);
  }, [disappearAfterSeconds, msg.createdAt]);

  /** Format remaining seconds into a human-readable WhatsApp-style label. */
  const formatCountdown = (secs: number): string => {
    if (secs <= 0) return "0s";
    const d = Math.floor(secs / 86400);
    const h = Math.floor((secs % 86400) / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
    if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
    if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
    return `${s}s`;
  };

  if (msg.text && msg.text.startsWith("__PIN_EVENT__:")) {
    try {
      const payload = JSON.parse(msg.text.substring("__PIN_EVENT__:".length));
      if (payload && payload.action) {
        const isPin = payload.action === "pin";
        return (
          <div className="flex justify-center my-3 w-full">
            <div className="bg-[#F8FAFC] border border-[#E2E8F0] px-3.5 py-1.5 rounded-full text-[12px] font-medium text-[#64748B] flex items-center gap-1.5 shadow-xs">
              <Pin className="w-3.5 h-3.5 text-[#3B58F5] shrink-0" />
              <span>
                <strong className="font-semibold text-[#334155]">{payload.pinnerName || "You"}</strong>{" "}
                {isPin ? "pinned" : "unpinned"} a message
              </span>
            </div>
          </div>
        );
      }
    } catch (e) {}
    return null;
  }

  const formatTime = (dateString: string) => {
    const d = new Date(dateString);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  };

  if (msg.isDeleted) {
    return (
      <div className={cn("flex w-full z-10 my-1 group/bubble relative items-center", isMe ? "justify-end" : "justify-start")}>
        <div className={cn("flex flex-col max-w-[75%]", isMe ? "items-end" : "items-start")}>
          <div
            className={cn(
              "px-4 py-2.5 text-[14px] italic rounded-[16px] border",
              isMe
                ? "rounded-br-[4px] text-[#54656F] bg-[#E7F8F0] border-[#C6EEDB] dark:text-[#A3B8B2] dark:bg-[#005C4B]/35 dark:border-[#005C4B]/60"
                : "rounded-bl-[4px] text-[#667781] bg-[#F8FAFC] border-[#E2E8F0] dark:text-[#8696A0] dark:bg-[#202C33]/85 dark:border-[#2A3942]"
            )}
          >
            🚫 This message was deleted
          </div>
          <div
            className={cn(
              "flex items-center gap-1 mt-1 px-1 text-[11px] font-medium text-[#667781] dark:text-[#8696A0]",
              isMe ? "justify-end" : "justify-start"
            )}
          >
            <span title={formatFullDateTime(msg.createdAt)}>
              {formatTime(msg.createdAt)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  const renderOptionsMenu = () => {
    if (msg.id.startsWith("optimistic-") || msg.isDeleted || (!msg.text && !msg.mediaUrl) || msg.text?.startsWith("__PIN_EVENT__:")) return null;
    return (
      <div
        className={cn(
          "flex items-center gap-1 opacity-0 group-hover/bubble:opacity-100 focus-within:opacity-100 transition-opacity self-center px-1 sm:px-1.5 shrink-0 z-20",
          isMe ? "order-first" : "order-last"
        )}
      >
        {/* Quick React Button */}
        <div className="relative hidden sm:block" ref={reactionPickerRef}>
          <button
            type="button"
            onClick={() => setShowReactionPicker((p) => !p)}
            className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-[#E9EDEF] transition-colors shadow-xs bg-white/90 dark:bg-[#202C33] border border-slate-200/80 dark:border-white/10 cursor-pointer"
            title="React"
            aria-label="React"
          >
            <Smile className="w-4 h-4" />
          </button>

          {/* Floating Reaction Bar */}
          {showReactionPicker && (
            <div
              className={cn(
                "absolute bottom-full mb-2 flex items-center gap-1 p-1 bg-white dark:bg-[#233138] rounded-full shadow-2xl border border-black/10 dark:border-white/10 z-50 animate-in zoom-in-95 duration-100",
                isMe ? "right-0" : "left-0"
              )}
            >
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact?.(msg.id, emoji);
                    setShowReactionPicker(false);
                  }}
                  className={cn(
                    "p-1.5 text-base hover:scale-125 transition-transform cursor-pointer rounded-full select-none",
                    myReaction?.emoji === emoji && "bg-black/10 dark:bg-white/15"
                  )}
                  title={`React with ${emoji}`}
                  aria-label={`React with ${emoji}`}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onReply?.(msg)}
          className="hidden sm:inline-flex p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-[#E9EDEF] transition-colors shadow-xs bg-white/90 dark:bg-[#202C33] border border-slate-200/80 dark:border-white/10 cursor-pointer"
          title="Reply"
        >
          <Reply className="w-4 h-4" />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-white/10 text-slate-400 hover:text-slate-700 dark:hover:text-[#E9EDEF] transition-colors shadow-xs bg-white/90 dark:bg-[#202C33] border border-slate-200/80 dark:border-white/10 cursor-pointer"
              title="Message options"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align={isMe ? "end" : "start"}
            className="w-52 bg-white dark:bg-[#233138] p-1.5 rounded-[16px] shadow-2xl border border-black/5 dark:border-white/10 z-50 text-[#111B21] dark:text-[#E9EDEF]"
          >
            <DropdownMenuSub>
              <DropdownMenuSubTrigger className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer">
                <Smile className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>React</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="bg-white dark:bg-[#233138] rounded-full shadow-2xl border border-black/10 dark:border-white/10 p-1 flex items-center gap-1">
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onReact?.(msg.id, emoji)}
                    className="p-1.5 text-base hover:scale-125 transition-transform cursor-pointer rounded-full select-none"
                    title={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem
              onClick={() => onReply?.(msg)}
              className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
            >
              <Reply className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
              <span>Reply</span>
            </DropdownMenuItem>

            {effectiveDisplayText && (
              <DropdownMenuItem
                onClick={() => {
                  navigator.clipboard.writeText(effectiveDisplayText);
                  toast.success("Copied to clipboard");
                }}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <Copy className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Copy</span>
              </DropdownMenuItem>
            )}

            {!isPinned ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer">
                  <Pin className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                  <span>Pin</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-48 bg-white dark:bg-[#233138] rounded-[16px] shadow-2xl border border-black/5 dark:border-white/10 p-1.5">
                  <DropdownMenuLabel className="text-[11px] font-semibold text-[#54656F] dark:text-[#8696A0] px-3 py-1">
                    Choose duration
                  </DropdownMenuLabel>
                  <DropdownMenuItem
                    onClick={() => onPin?.(86400, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 24 hours</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => onPin?.(604800, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 7 days</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => onPin?.(2592000, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 30 days</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="my-1 bg-slate-100 dark:bg-white/10" />
                  <DropdownMenuItem
                    onClick={() => onPin?.(undefined, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Pin className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>Until unpinned</span>
                  </DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : (
              <DropdownMenuItem
                onClick={() => onUnpin?.()}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <PinOff className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Unpin message</span>
              </DropdownMenuItem>
            )}

            {isMe && effectiveDisplayText && (
              <DropdownMenuItem
                onClick={() => {
                  setEditText(effectiveDisplayText);
                  setIsEditing(true);
                }}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <Edit2 className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Edit message</span>
              </DropdownMenuItem>
            )}

            {isMe && (
              <>
                <DropdownMenuSeparator className="my-1 bg-slate-100 dark:bg-white/10" />
                <DropdownMenuItem
                  onClick={() => setIsDeleteConfirmOpen(true)}
                  className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-red-600 dark:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 text-red-500" />
                  <span>Delete</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  };

  if (msg.mediaType === "call" && msg.mediaUrl) {
    let callData: {
      callId: string;
      type: "AUDIO" | "VIDEO";
      status: string;
      durationSeconds: number;
      failureReason?: string;
    } | null = null;
    try {
      callData = JSON.parse(msg.mediaUrl);
    } catch {}

    const isVideo = callData?.type === "VIDEO";
    const isMissed =
      callData?.status === "MISSED" ||
      callData?.status === "DECLINED" ||
      callData?.status === "FAILED";
    const dur = callData?.durationSeconds ?? 0;

    const formatDur = (s: number) => {
      if (!s) return "";
      const m = Math.floor(s / 60);
      const rem = s % 60;
      if (m > 0) return `${m}m ${rem}s`;
      return `${rem}s`;
    };

    let subtitle = "Call ended";
    if (callData?.failureReason === "BUSY") {
      subtitle = "User busy";
    } else if (callData?.failureReason === "CANCELLED") {
      subtitle = isMe ? "Canceled call" : "Missed call";
    } else if (callData?.failureReason === "TIMEOUT") {
      subtitle = isMe ? "No answer" : "Missed call";
    } else if (callData?.status === "DECLINED") {
      subtitle = isMe ? "Call declined" : "Declined";
    } else if (callData?.status === "MISSED") {
      subtitle = isMe ? "No answer" : "Missed call";
    } else if (dur > 0) {
      subtitle = formatDur(dur);
    }

    return (
      <div className={cn("flex w-full z-10 flex-col my-1", isMe ? "items-end" : "items-start")}>
        <div
          onClick={() => peerId && initiateCall(peerId, isVideo ? 'VIDEO' : 'AUDIO', peerName, peerAvatar)}
          className={cn(
            "flex items-center gap-3.5 px-4 py-3 rounded-2xl border shadow-xs max-w-[280px] w-full transition-colors cursor-pointer",
            isMe 
              ? "bg-[#D9FDD3] dark:bg-[#005C4B] border-emerald-200/60 dark:border-emerald-700/40 hover:bg-[#D0F8CA]" 
              : "bg-white dark:bg-[#202C33] border-gray-200/70 dark:border-[#2A3942] hover:bg-gray-50 dark:hover:bg-[#233138]"
          )}
        >
          <div className={cn(
            "w-10 h-10 rounded-full shrink-0 flex items-center justify-center shadow-xs",
            isMissed ? "bg-red-50 dark:bg-red-950/40 text-red-500" : isMe ? "bg-[#00A884]/20 text-[#008069] dark:text-[#25D366]" : "bg-emerald-50 dark:bg-emerald-950/40 text-[#00A884]"
          )}>
            {isVideo ? (
              <Video className="w-5 h-5" />
            ) : isMissed ? (
              <PhoneMissed className="w-5 h-5" />
            ) : isMe ? (
              <PhoneOutgoing className="w-5 h-5" />
            ) : (
              <PhoneIncoming className="w-5 h-5" />
            )}
          </div>
          <div className="flex flex-col min-w-0 flex-1">
            <span className={cn("font-semibold text-[14px] truncate", isMissed ? "text-red-500" : "text-[#111B21] dark:text-[#E9EDEF]")}>
              {isVideo ? "Video call" : "Audio call"}
            </span>
            <span className={cn("text-xs font-medium", isMissed ? "text-red-400" : "text-[#667781] dark:text-[#8696A0]")}>
              {subtitle}
            </span>
          </div>
          <span
            className="text-[10px] text-[#8696A0] font-medium self-end ml-1 cursor-default"
            title={formatFullDateTime(msg.createdAt)}
          >
            {formatTime(msg.createdAt)}
          </span>
        </div>
      </div>
    );
  }

  const isVoice =
    msg.mediaUrl && (msg.mediaType?.startsWith("audio") || msg.mediaType === "audio");

  // Voice messages skip the text-bubble wrapper entirely
  if (isVoice) {
    return (
      <div className={cn("flex w-full z-10 flex-col mb-1", isMe ? "items-end" : "items-start")}>
        <VoiceMessagePlayer
          key={`voice-${msg.id}`}
          src={getRawMediaUrl(msg.mediaUrl)}
          messageId={msg.id}
          isMe={isMe}
        />
        <div className={cn("flex items-center gap-1 mt-1 px-1", isMe ? "justify-end text-gray-500" : "justify-start text-gray-500")}>
          <span
            className="text-[11px] font-medium cursor-default"
            title={formatFullDateTime(msg.createdAt)}
          >
            {formatTime(msg.createdAt)}
          </span>
        </div>
      </div>
    );
  }

  const renderMedia = () => {
    if (!msg.mediaUrl) return null;

    const mediaKey = `media-${msg.id}-${msg.mediaUrl}`;
    const isOptimistic = msg.id.startsWith("optimistic-");
    const isUploadFailed = status === "FAILED";
    const progressLabel =
      typeof msg.uploadProgress === "number"
        ? msg.uploadProgress >= 100
          ? "Sending..."
          : `${msg.uploadProgress}%`
        : "Uploading...";

    if (msg.mediaType === 'link') {
      return null;
    }

    if (msg.mediaType?.startsWith("image")) {
      const rawUrl = getRawMediaUrl(msg.mediaUrl);
      const displayUrl = getOptimizedImageUrl(msg.mediaUrl);

      return (
        <div className="relative mb-1">
          <a
            href={isOptimistic ? undefined : rawUrl}
            target={isOptimistic ? undefined : "_blank"}
            rel="noopener noreferrer"
            className={cn("block", isOptimistic && "pointer-events-none")}
          >
            <img
              key={mediaKey}
              src={displayUrl}
              alt="Attached Image"
              onError={(e) => {
                const target = e.currentTarget;
                if (rawUrl && target.src !== rawUrl) {
                  target.src = rawUrl;
                }
              }}
              className={cn(
                "rounded-lg max-w-sm w-full cursor-pointer object-cover transition-opacity hover:opacity-95",
                isOptimistic && !isUploadFailed && "opacity-75 blur-[1.5px]",
                isOptimistic && isUploadFailed && "opacity-50"
              )}
            />
          </a>
          {isOptimistic && isUploadFailed && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-black/65 px-3 text-center text-white backdrop-blur-[2px]">
              <AlertCircle className="w-6 h-6 text-red-400 shrink-0" />
              <span className="text-xs font-medium leading-snug max-w-[220px]">
                {msg.uploadError || "Image upload failed"}
              </span>
              {onRetry && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetry(msg.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#00A884] hover:bg-[#008069] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}
          {isOptimistic && !isUploadFailed && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex flex-col items-center gap-1 bg-black/60 px-3.5 py-2.5 rounded-2xl text-white shadow-lg backdrop-blur-sm">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-[11px] font-semibold tabular-nums">{progressLabel}</span>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (msg.mediaType?.startsWith("video")) {
      return (
        <div className="relative mb-1">
          <video
            key={mediaKey}
            src={getRawMediaUrl(msg.mediaUrl)}
            controls={!isOptimistic}
            className={cn(
              "rounded-lg max-w-sm w-full max-h-[300px]",
              isOptimistic && !isUploadFailed && "opacity-75 blur-[1.5px]",
              isOptimistic && isUploadFailed && "opacity-50"
            )}
          />
          {isOptimistic && isUploadFailed && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg bg-black/65 px-3 text-center text-white backdrop-blur-[2px]">
              <AlertCircle className="w-6 h-6 text-red-400 shrink-0" />
              <span className="text-xs font-medium leading-snug max-w-[220px]">
                {msg.uploadError || "Video upload failed"}
              </span>
              {onRetry && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetry(msg.id);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#00A884] hover:bg-[#008069] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}
          {isOptimistic && !isUploadFailed && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex flex-col items-center gap-1 bg-black/60 px-3.5 py-2.5 rounded-2xl text-white shadow-lg backdrop-blur-sm">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-[11px] font-semibold tabular-nums">{progressLabel}</span>
              </div>
            </div>
          )}
        </div>
      );
    }

    // Document / Email Card
    const fileName = resolveDocumentFileName(msg.mediaUrl, msg.fileName);
    const sizeLabel = formatDocumentFileSize(msg.fileSize);
    const isEmailFile = fileName.toLowerCase().endsWith('.eml') || fileName.toLowerCase().endsWith('.msg');

    if (isOptimistic) {
      const uploadSubtitle = isUploadFailed
        ? msg.uploadError || "Upload failed"
        : typeof msg.uploadProgress === "number"
        ? msg.uploadProgress >= 100
          ? "Sending..."
          : `Uploading ${msg.uploadProgress}%`
        : "Uploading...";

      return (
        <div
          key={mediaKey}
          className={cn(
            "flex items-center gap-3 p-2.5 rounded-xl mb-1 min-w-[220px] max-w-full border shadow-xs transition-colors",
            isMe
              ? "bg-black/[0.04] dark:bg-white/[0.08] border-black/[0.06] dark:border-white/[0.08] text-[#111B21] dark:text-[#E9EDEF]"
              : "bg-[#F0F2F5] dark:bg-[#182229] border-gray-200 dark:border-[#2A3942] text-[#111B21] dark:text-[#E9EDEF]",
            isUploadFailed && "border-red-400/60 dark:border-red-500/50"
          )}
        >
          <div
            className={cn(
              "flex items-center justify-center w-10 h-10 rounded-lg shrink-0",
              isUploadFailed
                ? "bg-red-500/15 text-red-500"
                : isMe
                ? "bg-[#00A884]/15 text-[#008069] dark:text-[#25D366]"
                : "bg-emerald-50 dark:bg-emerald-950/40 text-[#00A884]"
            )}
          >
            {isUploadFailed ? (
              <AlertCircle className="w-5 h-5" />
            ) : (
              <Loader2 className="w-5 h-5 animate-spin" />
            )}
          </div>
          <div className="flex flex-col flex-1 min-w-0">
            <span className="text-sm font-semibold truncate leading-tight" title={fileName}>
              {fileName}
            </span>
            <span
              className={cn(
                "text-xs font-medium truncate",
                isUploadFailed
                  ? "text-red-600 dark:text-red-400"
                  : isMe
                  ? "text-[#54656F] dark:text-[#8696A0]"
                  : "text-[#667781] dark:text-[#8696A0]"
              )}
            >
              {sizeLabel ? `${sizeLabel} · ${uploadSubtitle}` : uploadSubtitle}
            </span>
            {!isUploadFailed && typeof msg.uploadProgress === "number" && (
              <div className="mt-1.5 h-1 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#00A884] transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, msg.uploadProgress))}%` }}
                />
              </div>
            )}
          </div>
          {isUploadFailed && onRetry && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onRetry(msg.id);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-[#00A884] hover:bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white shrink-0 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      );
    }

    const docTypeLabel = isEmailFile ? "Email File · Click to open" : "Document · Click to open";
    return (
      <a
        key={mediaKey}
        href={getRawMediaUrl(msg.mediaUrl)}
        download={fileName}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          "flex items-center gap-3 p-2.5 rounded-xl mb-1 min-w-[220px] max-w-full border shadow-xs transition-colors",
          isMe
            ? "bg-black/[0.04] dark:bg-white/[0.08] border-black/[0.06] dark:border-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#111B21] dark:text-[#E9EDEF]"
            : "bg-[#F0F2F5] dark:bg-[#182229] border-gray-200 dark:border-[#2A3942] hover:bg-[#E5E9EC] dark:hover:bg-[#233138] text-[#111B21] dark:text-[#E9EDEF]"
        )}
      >
        <div
          className={cn(
            "flex items-center justify-center w-10 h-10 rounded-lg shrink-0",
            isMe ? "bg-[#00A884]/15 text-[#008069] dark:text-[#25D366]" : "bg-emerald-50 dark:bg-emerald-950/40 text-[#00A884]"
          )}
        >
          <FileText className="w-5 h-5" />
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <span className="text-sm font-semibold truncate leading-tight" title={fileName}>
            {fileName}
          </span>
          <span className={cn("text-xs font-medium truncate", isMe ? "text-[#54656F] dark:text-[#8696A0]" : "text-[#667781] dark:text-[#8696A0]")}>
            {sizeLabel ? `${sizeLabel} · ${docTypeLabel}` : docTypeLabel}
          </span>
        </div>
        <div className={cn("w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors", isMe ? "hover:bg-black/10 dark:hover:bg-white/10" : "hover:bg-slate-200 dark:hover:bg-white/10")}>
          <Download className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
        </div>
      </a>
    );
  };

  const renderPinnedBadge = () => {
    if (!isPinned) return null;
    return (
      <div
        className={cn(
          "flex items-center gap-1 text-[11px] font-semibold text-[#00A884] mb-1 px-1",
          isMe ? "justify-end" : "justify-start"
        )}
      >
        <Pin className="w-3 h-3 fill-[#00A884] rotate-45" />
        <span>Pinned</span>
      </div>
    );
  };

  return (
    <div
      id={`msg-${msg.id}`}
      className={cn("flex w-full min-w-0 z-10 my-1 group/bubble relative items-center transition-all", isMe ? "justify-end" : "justify-start")}
    >
      {renderOptionsMenu()}
      <div className={cn("flex flex-col max-w-[82%] sm:max-w-[70%] min-w-0", isMe ? "items-end" : "items-start")}>
        {renderPinnedBadge()}
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div
              className={cn(
                "relative max-w-full break-words [overflow-wrap:anywhere] px-3.5 sm:px-4 py-2.5 text-[14.5px] leading-relaxed shadow-[0_1px_0.5px_rgba(11,20,26,0.13)] flex flex-col group cursor-default select-text transition-all",
                isMe 
                  ? "bg-[#D9FDD3] dark:bg-[#005C4B] text-[#111B21] dark:text-[#E9EDEF] rounded-2xl rounded-tr-[4px] border border-emerald-300/30 dark:border-emerald-700/20" 
                  : "bg-white dark:bg-[#202C33] text-[#111B21] dark:text-[#E9EDEF] rounded-2xl rounded-tl-[4px] border border-gray-200/60 dark:border-[#2A3942]"
              )}
            >
              {/* WhatsApp-Style Sender Name in Group/Multi-party Chat */}
              {!isMe && (msg.senderName || msg.sender?.profile?.displayName) && (() => {
                const resolved = resolveDisplayName(
                  {
                    userId: msg.senderId || (msg.sender as any)?.id,
                    phone: (msg.sender as any)?.phone,
                    profileDisplayName: msg.sender?.profile?.displayName || msg.senderName,
                  },
                  getContact
                );
                return (
                  <div className="flex items-center gap-1 mb-1">
                    <span className="text-[12.5px] font-bold text-[#008069] dark:text-[#25D366] leading-tight">
                      {resolved.formattedName}
                    </span>
                    {(msg.sender?.isVerified || msg.isVerified) && (
                      <VerifiedBadge
                        type={msg.sender?.accountType === "BUSINESS" || msg.accountType === "BUSINESS" ? "BUSINESS" : "USER"}
                        size="xs"
                      />
                    )}
                  </div>
                );
              })()}
              {/* WhatsApp-Style In-Bubble Quoted Card */}
              {msg.replyTo && (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    if (msg.replyTo?.id) onScrollToMessage?.(msg.replyTo.id);
                  }}
                  role="button"
                  tabIndex={0}
                  className={cn(
                    "relative mb-2 flex items-center justify-between gap-2 overflow-hidden rounded-[8px] p-2 pl-3 text-left cursor-pointer transition-all",
                    isMe
                      ? "bg-black/[0.06] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:hover:bg-white/[0.12] text-[#111B21] dark:text-[#E9EDEF]"
                      : "bg-black/[0.04] hover:bg-black/[0.07] dark:bg-white/[0.06] dark:hover:bg-white/[0.10] text-[#111B21] dark:text-[#E9EDEF]"
                  )}
                >
                  {/* WhatsApp Left Vertical Colored Stripe Bar */}
                  <div
                    className={cn(
                      "absolute left-0 top-0 bottom-0 w-[4px]",
                      msg.replyTo.senderId === currentUserId || msg.replyTo.senderName === "You"
                        ? "bg-[#2563EB]"
                        : "bg-[#00A884]"
                    )}
                  />

                  <div className="flex flex-col min-w-0 flex-1 pl-1">
                    <div className="flex items-center gap-1">
                      <span
                        className={cn(
                          "text-[12.5px] font-bold tracking-tight truncate leading-tight",
                          msg.replyTo.senderId === currentUserId || msg.replyTo.senderName === "You"
                            ? "text-[#2563EB]"
                            : "text-[#008069] dark:text-[#25D366]"
                        )}
                      >
                        {msg.replyTo.senderId === currentUserId || msg.replyTo.senderName === "You"
                          ? "You"
                          : (msg.replyTo.senderName && msg.replyTo.senderName !== "Contact"
                              ? msg.replyTo.senderName
                              : peerName) || "Contact"}
                      </span>
                      {((msg.replyTo as any)?.sender?.isVerified || (msg.replyTo as any)?.isVerified) && (
                        <VerifiedBadge
                          type={(msg.replyTo as any)?.sender?.accountType === "BUSINESS" || (msg.replyTo as any)?.accountType === "BUSINESS" ? "BUSINESS" : "USER"}
                          size="xs"
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[12px] truncate mt-0.5 leading-snug text-[#54656F] dark:text-[#8696A0]">
                      {msg.replyTo.mediaType === "image" && <Camera className="h-3.5 w-3.5 shrink-0" />}
                      {msg.replyTo.mediaType === "video" && <Video className="h-3.5 w-3.5 shrink-0" />}
                      {msg.replyTo.mediaType === "audio" && <Mic className="h-3.5 w-3.5 shrink-0" />}
                      {msg.replyTo.mediaType === "document" && <FileText className="h-3.5 w-3.5 shrink-0" />}
                      <span className="truncate">
                        {msg.replyTo.text ||
                          (msg.replyTo.mediaType
                            ? msg.replyTo.mediaType === "image"
                              ? "Photo"
                              : msg.replyTo.mediaType === "video"
                              ? "Video"
                              : msg.replyTo.mediaType === "audio"
                              ? "Voice message"
                              : "Document"
                            : "")}
                      </span>
                    </div>
                  </div>
                  {msg.replyTo.mediaUrl && msg.replyTo.mediaType?.startsWith("image") && (
                    <img
                      src={getOptimizedImageUrl(msg.replyTo.mediaUrl, 44, 44)}
                      alt="Quoted attachment"
                      className="h-10 w-10 rounded-[6px] object-cover ring-1 ring-black/5 shrink-0 ml-1.5"
                    />
                  )}
                </div>
              )}

              {renderMedia()}

              {msg.text && (
                isEditing ? (
                  <div className="flex flex-col gap-2 w-full min-w-[200px] mt-1">
                    <textarea
                      ref={editTextareaRef}
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          if (editText.trim() && editText.trim() !== msg.text) {
                            onEdit?.(msg.id, editText.trim());
                          }
                          setIsEditing(false);
                        } else if (e.key === "Escape") {
                          setIsEditing(false);
                          setEditText(msg.text);
                        }
                      }}
                      className="w-full text-sm bg-white/70 dark:bg-black/30 text-[#111B21] dark:text-[#E9EDEF] border border-[#00A884] rounded-lg p-2 focus:outline-none focus:ring-1 focus:ring-[#00A884] resize-none"
                      rows={2}
                      autoFocus
                    />
                    <div className="flex justify-end gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditing(false);
                          setEditText(msg.text);
                        }}
                        className="px-2.5 py-1 rounded-md bg-black/10 dark:bg-white/10 hover:bg-black/20 text-[#111B21] dark:text-[#E9EDEF] transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editText.trim() && editText.trim() !== msg.text) {
                            onEdit?.(msg.id, editText.trim());
                          }
                          setIsEditing(false);
                        }}
                        className="px-3 py-1 rounded-md bg-[#00A884] font-semibold text-white hover:bg-[#008069] transition-colors cursor-pointer shadow-xs"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : !isMe && (msg as any).isRetryExpired ? (
                  <div className="flex flex-col gap-2 py-1 select-none">
                    <div className="flex items-center gap-2 text-[13px] text-red-600 dark:text-red-400 font-medium">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Message unavailable. Decryption timed out.</span>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onManualResend?.(msg.id);
                      }}
                      className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#00A884]/15 hover:bg-[#00A884]/25 text-[#00A884] dark:text-[#25D366] text-xs font-bold transition-colors cursor-pointer active:scale-95 shadow-2xs"
                    >
                      <RotateCw className="w-3 h-3" />
                      <span>Request Resend</span>
                    </button>
                  </div>
                ) : !isMe && ((msg as any).isDecryptionPending || msg.text?.includes("Waiting for this message")) ? (
                  <div className="flex items-center gap-2 text-[13px] text-[#54656F] dark:text-[#8696A0] italic py-0.5 select-none">
                    <Clock className="w-3.5 h-3.5 shrink-0 animate-pulse text-amber-500 dark:text-amber-400" />
                    <span>{msg.text}</span>
                  </div>
                ) : (() => {
                  const { isLong, collapsedText } = getCollapsedPreview(effectiveDisplayText);
                  const displayText = isLong && !isExpanded ? collapsedText : effectiveDisplayText;
                  return (
                    <div className="flex flex-col items-start min-w-0 max-w-full">
                      <span
                        className="leading-snug whitespace-pre-wrap max-w-full"
                        style={{ wordBreak: "break-word" }}
                      >
                        {formatTextWithLinks(displayText)}
                      </span>
                      {isLong && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIsExpanded((prev) => !prev);
                          }}
                          className="mt-1 text-[13px] font-semibold text-[#027EB5] dark:text-[#53BDEB] hover:underline cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884] rounded-xs"
                        >
                          {isExpanded ? "Show less" : "Read more"}
                        </button>
                      )}
                    </div>
                  );
                })()
              )}

              {/* Reaction Badges */}
              {hasReactions && (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    if (myReaction) {
                      onReact?.(msg.id, myReaction.emoji);
                    } else {
                      setShowReactionPicker((p) => !p);
                    }
                  }}
                  className={cn(
                    "absolute -bottom-2.5 flex items-center gap-0.5 bg-white dark:bg-[#202C33] px-1.5 py-0.5 rounded-full shadow-md border border-gray-200 dark:border-gray-700 text-xs cursor-pointer hover:scale-105 transition-transform z-10 select-none",
                    isMe ? "right-2.5" : "left-2.5"
                  )}
                  title={myReaction ? `You reacted with ${myReaction.emoji} (Click to remove)` : "Reactions"}
                >
                  {Object.entries(reactionCounts).map(([emoji, count]) => (
                    <span key={emoji} className="flex items-center gap-0.5">
                      <span>{emoji}</span>
                      {count > 1 && (
                        <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400">
                          {count}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="w-52 bg-white dark:bg-[#233138] p-1.5 rounded-[16px] shadow-2xl border border-black/5 dark:border-white/10 z-50 text-[#111B21] dark:text-[#E9EDEF]">
            <ContextMenuSub>
              <ContextMenuSubTrigger className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer">
                <Smile className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>React</span>
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="bg-white dark:bg-[#233138] rounded-full shadow-2xl border border-black/10 dark:border-white/10 p-1 flex items-center gap-1">
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onReact?.(msg.id, emoji)}
                    className="p-1.5 text-base hover:scale-125 transition-transform cursor-pointer rounded-full select-none"
                    title={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem
              onClick={() => onReply?.(msg)}
              className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
            >
              <Reply className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
              <span>Reply</span>
            </ContextMenuItem>

            {effectiveDisplayText && (
              <ContextMenuItem
                onClick={() => {
                  navigator.clipboard.writeText(effectiveDisplayText);
                  toast.success("Copied to clipboard");
                }}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <Copy className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Copy</span>
              </ContextMenuItem>
            )}

            {!isPinned ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer">
                  <Pin className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                  <span>Pin</span>
                </ContextMenuSubTrigger>
                <ContextMenuSubContent className="w-48 bg-white dark:bg-[#233138] rounded-[16px] shadow-2xl border border-black/5 dark:border-white/10 p-1.5">
                  <ContextMenuLabel className="text-[11px] font-semibold text-[#54656F] dark:text-[#8696A0] px-3 py-1">
                    Choose duration
                  </ContextMenuLabel>
                  <ContextMenuItem
                    onClick={() => onPin?.(86400, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 24 hours</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => onPin?.(604800, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 7 days</span>
                  </ContextMenuItem>
                  <ContextMenuItem
                    onClick={() => onPin?.(2592000, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>For 30 days</span>
                  </ContextMenuItem>
                  <ContextMenuSeparator className="my-1 bg-slate-100 dark:bg-white/10" />
                  <ContextMenuItem
                    onClick={() => onPin?.(undefined, effectiveDisplayText, msg.mediaType || undefined)}
                    className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
                  >
                    <Pin className="w-3.5 h-3.5 text-[#00A884] dark:text-[#25D366]" />
                    <span>Until unpinned</span>
                  </ContextMenuItem>
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : (
              <ContextMenuItem
                onClick={() => onUnpin?.()}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <PinOff className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Unpin message</span>
              </ContextMenuItem>
            )}

            {isMe && effectiveDisplayText && (
              <ContextMenuItem
                onClick={() => {
                  setEditText(effectiveDisplayText);
                  setIsEditing(true);
                }}
                className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-[#111B21] dark:text-[#E9EDEF] rounded-lg hover:bg-[#F5F6F6] dark:hover:bg-[#182229] cursor-pointer"
              >
                <Edit2 className="w-4 h-4 text-[#54656F] dark:text-[#8696A0]" />
                <span>Edit message</span>
              </ContextMenuItem>
            )}

            {isMe && (
              <>
                <ContextMenuSeparator className="my-1 bg-slate-100 dark:bg-white/10" />
                <ContextMenuItem
                  onClick={() => setIsDeleteConfirmOpen(true)}
                  className="flex items-center gap-3 px-3 py-2 text-[13.5px] font-medium text-red-600 dark:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 text-red-500" />
                  <span>Delete</span>
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
        
        {/* Timestamp + disappear countdown outside the bubble */}
        <div
          className={cn(
            "flex items-center gap-1.5 px-1",
            hasReactions ? "mt-3.5" : "mt-1",
            isMe ? "justify-end text-gray-500" : "justify-start text-gray-500"
          )}
        >
          {/* WhatsApp-style countdown badge */}
          {secondsLeft !== null && (
            <span
              title={`This message will disappear in ${formatCountdown(secondsLeft)}`}
              className={cn(
                "flex items-center gap-0.5 text-[11px] font-bold px-1.5 py-0.5 rounded-full",
                isMe
                  ? "bg-white/20 text-white"
                  : "bg-purple-100 text-purple-700"
              )}
            >
              {/* Spinning clock icon */}
              <svg
                className="w-3 h-3 animate-spin-slow"
                style={{ animation: "spin 4s linear infinite" }}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span>{formatCountdown(secondsLeft)}</span>
            </span>
          )}
          <span
            className="text-[11px] font-medium flex items-center gap-1 cursor-default"
            title={formatFullDateTime(msg.createdAt)}
          >
            {msg.isEdited && <span className="italic font-normal">(edited)</span>}
            {formatTime(msg.createdAt)}
            {isMe && (
              <span className="ml-0.5 inline-flex items-center">
                {status === "WAITING_FOR_PEER_KEY" && (
                  <span
                    className="inline-flex items-center gap-0.5 text-amber-500 dark:text-amber-400"
                    title="Waiting for recipient device to wake up..."
                  >
                    <Clock className="w-3.5 h-3.5 animate-pulse" />
                  </span>
                )}
                {status === "FAILED" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRetry?.(msg.id);
                    }}
                    className="inline-flex items-center gap-0.5 text-red-500 hover:text-red-600 transition-colors cursor-pointer"
                    title="Message delivery failed. Tap to retry."
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                )}
                {status === "SENDING" && (
                  <span role="img" aria-label="Sending" title="Sending" className="inline-flex items-center">
                    <Clock className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500 animate-pulse" aria-hidden="true" />
                  </span>
                )}
                {status === "SENT" && (
                  <span role="img" aria-label="Sent" title="Sent" className="inline-flex items-center">
                    <Check className="w-4 h-4 text-gray-400 dark:text-gray-400" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                )}
                {status === "DELIVERED" && (
                  <span role="img" aria-label="Delivered" title="Delivered" className="inline-flex items-center">
                    <CheckCheck className="w-4 h-4 text-gray-400 dark:text-gray-400" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                )}
                {status === "SEEN" && (
                  <span role="img" aria-label="Read" title="Read" className="inline-flex items-center">
                    <CheckCheck className="w-4 h-4 text-[#53BDEB]" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                )}
              </span>
            )}
          </span>
        </div>
      </div>

      {isMe && onUnsend && (
        <AlertDialog open={isDeleteConfirmOpen} onOpenChange={setIsDeleteConfirmOpen}>
          <AlertDialogContent className="bg-white dark:bg-[#202C33] border border-black/10 dark:border-white/10 text-[#111B21] dark:text-[#E9EDEF]">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-[#111B21] dark:text-[#E9EDEF]">
                Delete message for everyone?
              </AlertDialogTitle>
              <AlertDialogDescription className="text-[#54656F] dark:text-[#8696A0]">
                This will permanently remove this message for everyone in the chat. This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="bg-[#F8FAFC] dark:bg-[#182229] border-t border-[#E2E8F0] dark:border-[#2A3942]">
              <AlertDialogCancel className="cursor-pointer">
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                className="bg-red-600 hover:bg-red-700 text-white cursor-pointer"
                onClick={() => {
                  setIsDeleteConfirmOpen(false);
                  onUnsend(msg.id);
                }}
              >
                Delete for everyone
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
