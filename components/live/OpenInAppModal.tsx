"use client";

import React, { useState } from "react";
import Link from "next/link";
import QRCode from "react-qr-code";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Radio,
  Smartphone,
  Video,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  appReleaseService,
  type PublicAppRelease,
} from "@/services/app-release.service";
import {
  getAppStoreLinks,
  getHostDisplayName,
  getLiveRoomDeepLink,
  getLiveRoomWebShareUrl,
  type LiveRoomFeedItem,
} from "@/services/live-rooms.service";
import { AvatarImage } from "@/components/ui/AvatarImage";
import { getOptimizedImageUrl } from "@/utils/image";

interface OpenInAppModalProps {
  room: LiveRoomFeedItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  personalRelease?: PublicAppRelease | null;
}

export function OpenInAppModal({
  room,
  open,
  onOpenChange,
  personalRelease,
}: OpenInAppModalProps) {
  const t = useTranslations("live");
  const [copied, setCopied] = useState(false);

  if (!room) return null;

  const deepLink = getLiveRoomDeepLink(room.id);
  const shareUrl = getLiveRoomWebShareUrl(room.id);
  const hostName = getHostDisplayName(room);
  const hostAvatar = room.host?.profile?.avatarUrl
    ? getOptimizedImageUrl(room.host.profile.avatarUrl, 96, 96)
    : null;
  const { googlePlayUrl, appStoreUrl } = getAppStoreLinks();
  const apkUrl = appReleaseService.getApkDownloadUrl("PERSONAL");

  const handleCopy = async () => {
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg rounded-3xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] p-6">
        <DialogHeader>
          <div className="inline-flex w-fit items-center gap-1.5 rounded-full bg-rose-500/10 border border-rose-500/25 px-3 py-1 text-[11px] font-bold text-rose-600 dark:text-rose-400">
            <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
            <span>{t("live_now_badge")}</span>
          </div>
          <DialogTitle className="text-xl font-extrabold text-[#1D2A54] dark:text-[#E9EDEF] pt-1">
            {t("modal_title")}
          </DialogTitle>
          <DialogDescription className="text-xs text-[#64748B] dark:text-[#94A3B8]">
            {t("modal_subtitle")}
          </DialogDescription>
        </DialogHeader>

        {/* Selected Room Preview */}
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#E6EAFA] dark:border-[#222D34] bg-[#F8FAFC] dark:bg-[#0C1317] p-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <AvatarImage src={hostAvatar} alt={hostName} size={42} />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#1D2A54] dark:text-[#E9EDEF]">
                {room.title}
              </p>
              <div className="flex items-center gap-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span className="truncate">{hostName}</span>
                <span>·</span>
                <span className="inline-flex items-center gap-1">
                  {room.type === "VIDEO" ? (
                    <Video className="h-3 w-3 text-[#2563EB]" />
                  ) : (
                    <Radio className="h-3 w-3 text-emerald-500" />
                  )}
                  {room.type}
                </span>
              </div>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white dark:bg-[#1E293B] px-2.5 py-1 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] border border-[#E6EAFA] dark:border-[#222D34]">
            <Eye className="h-3.5 w-3.5 text-[#2563EB]" />
            {room.viewerCount ?? 0}
          </span>
        </div>

        {/* QR Code + Deep Link Action */}
        <div className="flex flex-col sm:flex-row items-center gap-5 rounded-2xl border border-[#E6EAFA] dark:border-[#222D34] bg-[#F8FAFC] dark:bg-[#0C1317] p-4">
          <div className="shrink-0 rounded-2xl bg-white p-3 shadow-sm border border-slate-200">
            <QRCode value={shareUrl} size={116} />
          </div>
          <div className="flex-1 space-y-3 text-center sm:text-left">
            <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
              {t("modal_scan_qr")}
            </p>
            <div className="flex flex-col gap-2">
              <a
                href={deepLink}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] px-4 py-2.5 text-xs font-bold text-white shadow-md shadow-blue-500/20 transition-all"
              >
                <Smartphone className="h-4 w-4" />
                <span>{t("modal_open_app")}</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] hover:bg-slate-50 dark:hover:bg-[#1E293B] px-4 py-2 text-xs font-semibold text-[#1D2A54] dark:text-[#E9EDEF] transition-colors cursor-pointer"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{t("copy_link")}</span>
              </button>
            </div>
          </div>
        </div>

        {/* App Download Section */}
        <div className="space-y-2.5 pt-1">
          <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
            {t("modal_or_download")}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {/* Direct Android APK */}
            <a
              href={apkUrl}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 py-2.5 text-xs font-bold text-white shadow-sm transition-colors"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {personalRelease
                  ? `APK v${personalRelease.versionName}`
                  : t("download_apk")}
              </span>
            </a>

            {/* Google Play */}
            {googlePlayUrl ? (
              <a
                href={googlePlayUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-[#273549] px-3 py-2.5 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] transition-colors"
              >
                <span className="truncate">{t("google_play")}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <Link
                href="/#download"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-[#273549] px-3 py-2.5 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] transition-colors"
              >
                <span className="truncate">{t("google_play")}</span>
              </Link>
            )}

            {/* App Store */}
            {appStoreUrl ? (
              <a
                href={appStoreUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-[#273549] px-3 py-2.5 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] transition-colors"
              >
                <span className="truncate">{t("app_store")}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
            ) : (
              <Link
                href="/#download"
                className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#1E293B] hover:bg-slate-50 dark:hover:bg-[#273549] px-3 py-2.5 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] transition-colors"
              >
                <span className="truncate">{t("app_store")}</span>
              </Link>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
