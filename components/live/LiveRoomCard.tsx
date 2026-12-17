"use client";

import React, { useState } from "react";
import {
  Copy,
  Check,
  Eye,
  Mic,
  Radio,
  Sparkles,
  Video,
  ArrowUpRight,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { AvatarImage } from "@/components/ui/AvatarImage";
import { getOptimizedImageUrl } from "@/utils/image";
import {
  getHostDisplayName,
  getLiveRoomWebShareUrl,
  type LiveRoomFeedItem,
} from "@/services/live-rooms.service";
import { cn } from "@/lib/utils";

interface LiveRoomCardProps {
  room: LiveRoomFeedItem;
  onSelect: (room: LiveRoomFeedItem) => void;
}

export function LiveRoomCard({ room, onSelect }: LiveRoomCardProps) {
  const t = useTranslations("live");
  const [copied, setCopied] = useState(false);

  const isVideo = room.type === "VIDEO";
  const hostName = getHostDisplayName(room);
  const hostAvatar = room.host?.profile?.avatarUrl
    ? getOptimizedImageUrl(room.host.profile.avatarUrl, 96, 96)
    : null;
  const coverUrl = room.coverImageUrl
    ? getOptimizedImageUrl(room.coverImageUrl, 640, 400)
    : null;
  const badgeLevel = room.host?.liveHostProfile?.badgeLevel ?? 0;

  const handleCopyLink = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const shareUrl = getLiveRoomWebShareUrl(room.id);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      toast.success(t("link_copied"));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Failed to copy link");
    }
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(room)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(room);
        }
      }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-3xl border border-[#E6EAFA] dark:border-[#222D34]",
        "bg-white dark:bg-[#111B21] shadow-xs hover:shadow-xl hover:shadow-blue-500/10",
        "hover:-translate-y-0.5 hover:border-[#2563EB]/40 dark:hover:border-[#38BDF8]/40",
        "transition-all duration-200 cursor-pointer text-left",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
      )}
    >
      {/* Cover / Modality Visual */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900">
        {coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={coverUrl}
            alt={room.title}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <div
            className={cn(
              "flex h-full w-full items-center justify-center relative",
              isVideo
                ? "bg-gradient-to-br from-[#1E3A8A] via-[#2563EB] to-[#6D28D9]"
                : "bg-gradient-to-br from-[#0F172A] via-[#1D4ED8] to-[#0D9488]"
            )}
          >
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(255,255,255,0.18),transparent_60%)]" />
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-md border border-white/25 text-white shadow-lg">
              {isVideo ? (
                <Video className="h-8 w-8" />
              ) : (
                <Mic className="h-8 w-8" />
              )}
            </div>
          </div>
        )}

        {/* Top gradient scrim */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/40" />

        {/* Top-left badges: LIVE + Type */}
        <div className="absolute top-3 left-3 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-600/95 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-md backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
            LIVE
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white backdrop-blur-md border border-white/15">
            {isVideo ? (
              <Video className="h-3 w-3 text-sky-300" />
            ) : (
              <Radio className="h-3 w-3 text-emerald-300" />
            )}
            {isVideo ? "Video" : "Audio"}
          </span>
        </div>

        {/* Top-right: Viewer Count + Copy Link */}
        <div className="absolute top-3 right-3 flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-[11px] font-semibold text-white backdrop-blur-md border border-white/15">
            <Eye className="h-3 w-3 text-white/85" />
            {room.viewerCount ?? 0}
          </span>
          <button
            type="button"
            onClick={handleCopyLink}
            title={t("copy_link")}
            aria-label={t("copy_link")}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white hover:bg-black/80 backdrop-blur-md border border-white/15 transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Bottom-left topic pill */}
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
          <span className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white backdrop-blur-md border border-white/20">
            #{room.topic || "CHIT_CHAT"}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-[#2563EB] px-2.5 py-1 text-[10px] font-bold text-white shadow-md opacity-95 group-hover:opacity-100 transition-opacity">
            {t("watch_in_app")}
            <ArrowUpRight className="h-3 w-3" />
          </span>
        </div>
      </div>

      {/* Card Body */}
      <div className="flex flex-1 flex-col justify-between p-4 gap-3">
        <h3 className="line-clamp-2 text-sm font-bold text-[#1D2A54] dark:text-[#E9EDEF] leading-snug group-hover:text-[#2563EB] dark:group-hover:text-[#38BDF8] transition-colors">
          {room.title}
        </h3>

        <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F1F5F9] dark:border-[#222D34]">
          <div className="flex items-center gap-2.5 min-w-0">
            <AvatarImage
              src={hostAvatar}
              alt={hostName}
              size={32}
              className="shrink-0 ring-2 ring-[#EEF2FF] dark:ring-[#222D34]"
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#1D2A54] dark:text-[#E9EDEF]">
                {hostName}
              </p>
              <p className="text-[10px] text-[#8F95B2] dark:text-[#8696A0]">
                {t("viewers_count", { count: room.viewerCount ?? 0 })}
              </p>
            </div>
          </div>

          {badgeLevel > 0 && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/40 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300">
              <Sparkles className="h-2.5 w-2.5" />
              Lv.{badgeLevel}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
