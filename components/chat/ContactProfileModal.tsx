import React, { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog";
import {
  Phone,
  Video,
  Ban,
  ShieldCheck,
  ChevronRight,
  Pencil,
  Check,
  X,
  RotateCcw,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallContext } from "@/components/providers/CallContext";
import { useContacts } from "@/context/ContactsContext";
import { resolveDisplayName } from "@/utils/resolveDisplayName";
import { getOptimizedImageUrl } from "@/utils/image";
import { VerifiedBadge } from "@/components/ui/VerifiedBadge";

export interface ContactProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  peerId: string;
  name: string;
  originalName?: string;
  avatarUrl?: string;
  isOnline?: boolean;
  phone?: string;
  isVerified?: boolean;
  accountType?: string;
  isBlocked?: boolean;
  isBlockedByMe?: boolean;
  onBlockUser?: () => void;
  onOpenSecurityCode?: () => void;
}

export function ContactProfileModal({
  isOpen,
  onClose,
  peerId,
  name,
  originalName,
  avatarUrl,
  isOnline,
  phone,
  isVerified,
  accountType,
  isBlocked,
  isBlockedByMe,
  onBlockUser,
  onOpenSecurityCode,
}: ContactProfileModalProps) {
  const tOptions = useTranslations("options");
  const { initiateCall } = useCallContext();
  const { getContact, upsertContactNickname } = useContacts();

  const contact = peerId ? getContact(peerId) : undefined;
  const isPeerVerified = Boolean(isVerified || contact?.isVerified);
  const peerAccountType = accountType || (contact as any)?.accountType || "USER";
  const realProfileName =
    contact?.displayName?.trim() || originalName?.trim() || name;

  const resolved = resolveDisplayName(
    {
      userId: peerId,
      phone: phone || contact?.phoneNumber,
      profileDisplayName: realProfileName,
    },
    contact
  );

  const displayTitle = resolved.title || name;
  const displayAvatar = avatarUrl || contact?.avatarUrl;

  const [isEditingNickname, setIsEditingNickname] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [isSavingNickname, setIsSavingNickname] = useState(false);
  const [nicknameError, setNicknameError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setIsEditingNickname(false);
      setNicknameDraft(contact?.customName || "");
      setNicknameError(null);
    }
  }, [isOpen, peerId, contact?.customName]);

  const handleSaveNickname = async (nextValue: string | null) => {
    if (!peerId || isSavingNickname) return;
    try {
      setIsSavingNickname(true);
      setNicknameError(null);
      await upsertContactNickname(peerId, nextValue, {
        displayName: realProfileName,
        avatarUrl: displayAvatar ?? null,
      });
      setIsEditingNickname(false);
    } catch (err: any) {
      setNicknameError(
        err?.response?.data?.message || "Failed to update nickname"
      );
    } finally {
      setIsSavingNickname(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent 
        overlayClassName="bg-black/50 dark:bg-black/75 backdrop-blur-xs"
        className="sm:max-w-md bg-white dark:bg-[#111B21] border border-slate-200/80 dark:border-[#222D34] p-0 rounded-3xl overflow-hidden shadow-2xl"
      >
        {/* Header Background */}
        <div className="h-32 bg-gradient-to-r from-[#1D2A8A] via-[#254BCC] to-[#3B58F5] dark:from-[#0B141A] dark:via-[#15222E] dark:to-[#1E3A8A] relative">
          <div className="absolute inset-0 opacity-20 bg-[url('https://www.transparenttextures.com/patterns/cubes.png')]" />
        </div>
        
        {/* Avatar & Basic Info */}
        <div className="px-6 pb-6 relative -mt-16 flex flex-col items-center">
          <div className="relative">
            {displayAvatar ? (
              <img
                src={getOptimizedImageUrl(displayAvatar)}
                alt={displayTitle}
                className="h-32 w-32 rounded-full border-4 border-white dark:border-[#111B21] object-cover shadow-lg bg-white dark:bg-[#202C33]"
              />
            ) : (
              <div className="h-32 w-32 rounded-full border-4 border-white dark:border-[#111B21] bg-[#E6EAFA] dark:bg-[#202C33] flex items-center justify-center shadow-lg">
                <span className="text-4xl font-bold text-[#3B58F5] dark:text-[#38BDF8]">
                  {displayTitle.charAt(0).toUpperCase()}
                </span>
              </div>
            )}
            {isOnline && (
              <div className="absolute bottom-2 right-2 h-6 w-6 rounded-full border-[3px] border-white dark:border-[#111B21] bg-emerald-500 shadow-sm" />
            )}
          </div>
          
          {isEditingNickname ? (
            <div className="mt-4 w-full max-w-[300px] flex flex-col items-center gap-2">
              <div className="flex items-center gap-1.5 w-full">
                <input
                  type="text"
                  value={nicknameDraft}
                  maxLength={64}
                  autoFocus
                  disabled={isSavingNickname}
                  placeholder={realProfileName || "Enter private nickname..."}
                  onChange={(e) => setNicknameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveNickname(nicknameDraft.trim() || null);
                    } else if (e.key === "Escape") {
                      setIsEditingNickname(false);
                      setNicknameDraft(contact?.customName || "");
                      setNicknameError(null);
                    }
                  }}
                  className="flex-1 px-3 py-1.5 rounded-xl text-sm font-medium bg-slate-100 dark:bg-[#202C33] text-slate-900 dark:text-[#E9EDEF] border border-slate-200 dark:border-[#2A3942] focus:outline-none focus:ring-2 focus:ring-[#3B58F5]"
                />
                <button
                  type="button"
                  disabled={isSavingNickname}
                  onClick={() => void handleSaveNickname(nicknameDraft.trim() || null)}
                  title="Save nickname"
                  className="p-2 rounded-xl bg-[#3B58F5] hover:bg-[#2E48D6] text-white transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Check className="h-4 w-4" />
                </button>
                {resolved.customName && (
                  <button
                    type="button"
                    disabled={isSavingNickname}
                    onClick={() => void handleSaveNickname(null)}
                    title="Reset to original profile name"
                    className="p-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={isSavingNickname}
                  onClick={() => {
                    setIsEditingNickname(false);
                    setNicknameDraft(contact?.customName || "");
                    setNicknameError(null);
                  }}
                  title="Cancel"
                  className="p-2 rounded-xl bg-slate-100 dark:bg-[#202C33] hover:bg-slate-200 dark:hover:bg-[#2A3942] text-slate-600 dark:text-[#8696A0] transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <span className="text-[11px] text-slate-400 dark:text-[#8696A0]">
                Only you can see this nickname
              </span>
              {nicknameError && (
                <span className="text-xs text-red-500 dark:text-red-400">
                  {nicknameError}
                </span>
              )}
            </div>
          ) : (
            <div className="mt-4 flex items-center justify-center gap-2">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-[#E9EDEF]">
                {displayTitle}
              </h2>
              {isPeerVerified && (
                <VerifiedBadge
                  type={peerAccountType === "BUSINESS" ? "BUSINESS" : "USER"}
                  size="md"
                />
              )}
              {peerId && peerAccountType !== "BUSINESS" && (
                <button
                  type="button"
                  onClick={() => {
                    setNicknameDraft(resolved.customName || "");
                    setIsEditingNickname(true);
                  }}
                  title={resolved.customName ? "Edit private nickname" : "Set private nickname"}
                  className="p-1.5 rounded-full text-slate-400 hover:text-[#3B58F5] hover:bg-slate-100 dark:hover:bg-[#202C33] dark:hover:text-[#38BDF8] transition-colors cursor-pointer"
                >
                  <Pencil className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
          {resolved.customName &&
            resolved.originalDisplayName &&
            resolved.originalDisplayName !== resolved.customName && (
              <p className="mt-0.5 text-slate-500 dark:text-[#8696A0] font-medium text-[14px]">
                ~{resolved.originalDisplayName}
              </p>
            )}
          {resolved.subtitle && (
            <p className="mt-0.5 text-slate-500 dark:text-[#8696A0] font-medium text-[15px]">{resolved.subtitle}</p>
          )}
          {phone ? (
            <p className="mt-1 text-slate-500 dark:text-[#8696A0] font-medium text-[15px]">{phone}</p>
          ) : (
            <p className="mt-1 text-slate-400 dark:text-[#8696A0] font-medium text-[14px]">Phone number hidden</p>
          )}

          {/* Action Buttons */}
          <div className="flex gap-4 mt-6 w-full max-w-[280px]">
            <button
              onClick={() => {
                initiateCall(peerId, "AUDIO", displayTitle, displayAvatar || undefined);
                onClose();
              }}
              disabled={isBlocked}
              className="flex-1 flex flex-col items-center justify-center gap-2 bg-[#F4F6FC] dark:bg-[#202C33] hover:bg-[#E6EAFA] dark:hover:bg-[#2A3942] py-3 rounded-2xl transition-colors disabled:opacity-50 cursor-pointer border border-transparent dark:border-[#2A3942]/60"
            >
              <Phone className="h-6 w-6 text-[#3B58F5] dark:text-[#38BDF8]" fill="currentColor" />
              <span className="text-[13px] font-bold text-[#3B58F5] dark:text-[#38BDF8]">Audio</span>
            </button>
            <button
              onClick={() => {
                initiateCall(peerId, "VIDEO", displayTitle, displayAvatar || undefined);
                onClose();
              }}
              disabled={isBlocked}
              className="flex-1 flex flex-col items-center justify-center gap-2 bg-[#F4F6FC] dark:bg-[#202C33] hover:bg-[#E6EAFA] dark:hover:bg-[#2A3942] py-3 rounded-2xl transition-colors disabled:opacity-50 cursor-pointer border border-transparent dark:border-[#2A3942]/60"
            >
              <Video className="h-6 w-6 text-[#3B58F5] dark:text-[#38BDF8]" fill="currentColor" />
              <span className="text-[13px] font-bold text-[#3B58F5] dark:text-[#38BDF8]">Video</span>
            </button>
          </div>

          <div className="w-full h-px bg-slate-100 dark:bg-[#222D34] my-6" />

          {/* Additional Options */}
          <div className="w-full flex flex-col gap-2">
            {onOpenSecurityCode && (
              <button
                onClick={() => {
                  onClose();
                  onOpenSecurityCode();
                }}
                className="flex items-center justify-between w-full p-3 rounded-xl hover:bg-[#F4F6FC] dark:hover:bg-[#202C33] transition-colors group text-left cursor-pointer"
              >
                <div className="flex items-center gap-4">
                  <div className="h-10 w-10 rounded-full bg-[#00A884]/15 dark:bg-[#00A884]/20 group-hover:bg-[#00A884]/25 flex items-center justify-center text-[#00A884]">
                    <ShieldCheck className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800 dark:text-[#E9EDEF] text-sm block">
                      Encryption
                    </span>
                    <span className="text-xs text-slate-500 dark:text-[#8696A0]">
                      Messages are end-to-end encrypted. Tap to verify.
                    </span>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 dark:text-[#8696A0] group-hover:translate-x-0.5 transition-transform" />
              </button>
            )}

            {onBlockUser && (
              <button
                onClick={() => {
                  onBlockUser();
                  onClose();
                }}
                className="flex items-center gap-4 w-full p-3 rounded-xl hover:bg-red-50 dark:hover:bg-red-950/30 text-red-500 dark:text-red-400 transition-colors group cursor-pointer"
              >
                <div className="h-10 w-10 rounded-full bg-red-50 dark:bg-red-950/40 group-hover:bg-red-100 dark:group-hover:bg-red-900/40 flex items-center justify-center">
                  <Ban className="h-5 w-5 text-red-500 dark:text-red-400" />
                </div>
                <span className="font-semibold">
                  {isBlockedByMe ? tOptions("unblock_user") : tOptions("block_user")}
                </span>
              </button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
