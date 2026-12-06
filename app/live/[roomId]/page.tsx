"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import QRCode from "react-qr-code";
import {
  ArrowLeft,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  Radio,
  Smartphone,
  Video,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { AvatarImage } from "@/components/ui/AvatarImage";
import {
  appReleaseService,
  type PublicAppRelease,
} from "@/services/app-release.service";
import {
  getAppStoreLinks,
  getLiveRoomDeepLink,
  getLiveRoomWebShareUrl,
  isMobileUserAgent,
  liveRoomsService,
  type LiveRoomShareInfo,
} from "@/services/live-rooms.service";
import { getOptimizedImageUrl } from "@/utils/image";

export default function PublicLiveRoomBridgePage() {
  const params = useParams<{ roomId: string }>();
  const roomId = params?.roomId || "";
  const t = useTranslations("live");

  const [shareInfo, setShareInfo] = useState<LiveRoomShareInfo | null>(null);
  const [personalRelease, setPersonalRelease] =
    useState<PublicAppRelease | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(roomId));

  const deepLink = shareInfo?.deepLink || getLiveRoomDeepLink(roomId);
  const shareUrl =
    typeof window !== "undefined"
      ? window.location.href
      : getLiveRoomWebShareUrl(roomId);
  const { googlePlayUrl, appStoreUrl } = getAppStoreLinks();
  const apkUrl = appReleaseService.getApkDownloadUrl("PERSONAL");

  useEffect(() => {
    if (!roomId) return;

    let active = true;

    Promise.all([
      liveRoomsService.getShareInfo(roomId),
      appReleaseService.getLatestPublicReleases(),
    ])
      .then(([info, releases]) => {
        if (!active) return;
        setShareInfo(info);
        setPersonalRelease(releases.personal);

        // On mobile browsers, automatically attempt to launch the native app
        if (isMobileUserAgent()) {
          const targetDeepLink =
            info?.deepLink || getLiveRoomDeepLink(roomId);
          window.location.href = targetDeepLink;
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [roomId]);

  const preview = shareInfo?.preview;
  const hostAvatar = preview?.hostAvatarUrl
    ? getOptimizedImageUrl(preview.hostAvatarUrl, 128, 128)
    : null;

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0F172A] text-white flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg space-y-6">
        {/* Top Brand Bar */}
        <div className="flex items-center justify-between">
          <Link
            href="/live"
            className="inline-flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-white transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{t("bridge_back_web")}</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-xs font-bold">
            <Radio className="h-3.5 w-3.5 text-rose-400 animate-pulse" />
            <span>CallsChat Live</span>
          </span>
        </div>

        {/* Main Card */}
        <div className="rounded-3xl border border-white/15 bg-slate-900/90 backdrop-blur-xl p-6 sm:p-8 shadow-2xl space-y-6">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 space-y-3 text-slate-300">
              <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
              <p className="text-sm font-semibold">{t("bridge_opening")}</p>
            </div>
          ) : preview ? (
            <>
              {/* Room Preview */}
              <div className="flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  <AvatarImage
                    src={hostAvatar}
                    alt={preview.hostName || "Host"}
                    size={48}
                  />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      {preview.status === "LIVE" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                          LIVE
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
                        {preview.type === "VIDEO" ? (
                          <Video className="h-3 w-3" />
                        ) : (
                          <Radio className="h-3 w-3" />
                        )}
                        {preview.type}
                      </span>
                    </div>
                    <h1 className="truncate text-base font-extrabold text-white">
                      {preview.title}
                    </h1>
                    <p className="truncate text-xs text-slate-300">
                      {preview.hostName}
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-bold">
                  <Eye className="h-3.5 w-3.5 text-sky-300" />
                  {preview.viewerCount}
                </span>
              </div>
            </>
          ) : (
            <div className="text-center space-y-2 py-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-sky-300">
                <Radio className="h-6 w-6" />
              </div>
              <h1 className="text-lg font-extrabold text-white">
                {t("bridge_not_found")}
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                {t("bridge_not_found_desc")}
              </p>
            </div>
          )}

          {/* Open in App CTA */}
          <div className="space-y-3">
            <a
              href={deepLink}
              className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-[#2563EB] to-[#4F46E5] hover:from-[#1D4ED8] hover:to-[#4338CA] px-5 py-3.5 text-sm font-extrabold text-white shadow-lg shadow-blue-600/30 transition-all"
            >
              <Smartphone className="h-4.5 w-4.5" />
              <span>{t("modal_open_app")}</span>
              <ExternalLink className="h-4 w-4" />
            </a>
          </div>

          {/* Desktop QR Code */}
          <div className="hidden sm:flex items-center gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
            <div className="shrink-0 rounded-xl bg-white p-2.5">
              <QRCode value={shareUrl} size={96} />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold text-white">
                {t("modal_title")}
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                {t("modal_scan_qr")}
              </p>
            </div>
          </div>

          {/* Download Fallback */}
          <div className="space-y-2.5 pt-2 border-t border-white/10">
            <p className="text-xs font-semibold text-slate-300 text-center">
              {t("modal_or_download")}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <a
                href={apkUrl}
                className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 py-2.5 text-xs font-bold text-white transition-colors"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {personalRelease
                    ? `APK v${personalRelease.versionName}`
                    : t("download_apk")}
                </span>
              </a>

              {googlePlayUrl ? (
                <a
                  href={googlePlayUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/20 px-3 py-2.5 text-xs font-bold text-white transition-colors"
                >
                  <span className="truncate">{t("google_play")}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <Link
                  href="/#download"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/20 px-3 py-2.5 text-xs font-bold text-white transition-colors"
                >
                  <span className="truncate">{t("google_play")}</span>
                </Link>
              )}

              {appStoreUrl ? (
                <a
                  href={appStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/20 px-3 py-2.5 text-xs font-bold text-white transition-colors"
                >
                  <span className="truncate">{t("app_store")}</span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <Link
                  href="/#download"
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 hover:bg-white/20 px-3 py-2.5 text-xs font-bold text-white transition-colors"
                >
                  <span className="truncate">{t("app_store")}</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
