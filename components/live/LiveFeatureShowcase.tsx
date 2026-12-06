"use client";

import React from "react";
import Link from "next/link";
import QRCode from "react-qr-code";
import {
  ArrowUpRight,
  Download,
  ExternalLink,
  Gem,
  Radio,
  Smartphone,
  Sparkles,
  TrendingUp,
  Video,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  appReleaseService,
  type PublicAppRelease,
} from "@/services/app-release.service";
import { getAppStoreLinks } from "@/services/live-rooms.service";

interface LiveFeatureShowcaseProps {
  personalRelease?: PublicAppRelease | null;
}

export function LiveFeatureShowcase({
  personalRelease,
}: LiveFeatureShowcaseProps) {
  const t = useTranslations("live");
  const { googlePlayUrl, appStoreUrl } = getAppStoreLinks();
  const apkUrl = appReleaseService.getApkDownloadUrl("PERSONAL");

  const downloadTargetUrl =
    googlePlayUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/#download`
      : "https://callschat.com/#download");

  const features = [
    {
      key: "feature_1",
      image: "/images/live-promo/video-beauty-studio.jpg",
      title: t("feature_1_title"),
      desc: t("feature_1_desc"),
      icon: Video,
      accent: "text-blue-600 dark:text-sky-400 bg-blue-50 dark:bg-blue-950/40",
    },
    {
      key: "feature_2",
      image: "/images/live-promo/multi-seat-stage.jpg",
      title: t("feature_2_title"),
      desc: t("feature_2_desc"),
      icon: Radio,
      accent:
        "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40",
    },
    {
      key: "feature_3",
      image: "/images/live-promo/gifts-reactions.jpg",
      title: t("feature_3_title"),
      desc: t("feature_3_desc"),
      icon: Gem,
      accent:
        "text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/40",
    },
    {
      key: "feature_4",
      image: "/images/live-promo/live-summary.jpg",
      title: t("feature_4_title"),
      desc: t("feature_4_desc"),
      icon: TrendingUp,
      accent:
        "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40",
    },
  ];

  return (
    <section className="space-y-8">
      {/* App Download Conversion Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#4F46E5] p-6 md:p-10 text-white shadow-xl">
        <div className="pointer-events-none absolute -top-24 -right-24 h-72 w-72 rounded-full bg-sky-400/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-72 w-72 rounded-full bg-indigo-400/20 blur-3xl" />

        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-2xl space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3.5 py-1 text-xs font-bold backdrop-blur-md border border-white/20">
              <Smartphone className="h-3.5 w-3.5 text-sky-300" />
              <span>{t("promo_badge")}</span>
            </div>

            <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight leading-tight">
              {t("promo_title")}
            </h2>

            <p className="text-sm md:text-base text-blue-100/90 leading-relaxed">
              {t("promo_desc")}
            </p>

            {/* Download CTAs */}
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <a
                href={apkUrl}
                className="inline-flex items-center gap-2.5 rounded-2xl bg-white text-[#1E3A8A] px-5 py-3 text-xs sm:text-sm font-extrabold shadow-lg hover:bg-blue-50 transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                <Download className="h-4 w-4 text-[#2563EB]" />
                <span>{t("download_apk")}</span>
                {personalRelease && (
                  <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-mono text-[#1E3A8A]">
                    v{personalRelease.versionName} ·{" "}
                    {appReleaseService.formatApkFileSize(
                      personalRelease.fileSizeBytes
                    )}
                  </span>
                )}
              </a>

              {googlePlayUrl ? (
                <a
                  href={googlePlayUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 px-5 py-3 text-xs sm:text-sm font-bold text-white backdrop-blur-md transition-all"
                >
                  <span>{t("google_play")}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <Link
                  href="/#download"
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 px-5 py-3 text-xs sm:text-sm font-bold text-white backdrop-blur-md transition-all"
                >
                  <span>{t("google_play")}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              )}

              {appStoreUrl ? (
                <a
                  href={appStoreUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/25 px-5 py-3 text-xs sm:text-sm font-bold text-white backdrop-blur-md transition-all"
                >
                  <span>{t("app_store")}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <Link
                  href="/#download"
                  className="inline-flex items-center gap-2 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/20 px-4 py-3 text-xs sm:text-sm font-semibold text-white/90 backdrop-blur-md transition-all"
                >
                  <span>{t("view_all_downloads")}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>

          {/* Scannable QR Card */}
          <div className="hidden sm:flex shrink-0 flex-col items-center gap-2.5 rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 p-4 text-center">
            <div className="rounded-2xl bg-white p-2.5 shadow-lg">
              <QRCode value={downloadTargetUrl} size={112} />
            </div>
            <p className="max-w-[140px] text-[11px] font-semibold text-blue-100 leading-snug">
              {t("modal_scan_qr")}
            </p>
          </div>
        </div>
      </div>

      {/* Feature Showcase Photo Gallery */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-[#38BDF8]">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t("promo_badge")}</span>
            </div>
            <h3 className="text-xl font-extrabold text-[#1D2A54] dark:text-[#E9EDEF] mt-0.5">
              {t("feature_gallery_title")}
            </h3>
            <p className="text-xs sm:text-sm text-[#64748B] dark:text-[#94A3B8]">
              {t("feature_gallery_subtitle")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {features.map((feat) => {
            const Icon = feat.icon;
            return (
              <div
                key={feat.key}
                className="group overflow-hidden rounded-3xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] shadow-xs hover:shadow-lg transition-all duration-300 flex flex-col"
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-900">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={feat.image}
                    alt={feat.title}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                <div className="p-4 space-y-2 flex-1">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${feat.accent}`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <h4 className="text-sm font-bold text-[#1D2A54] dark:text-[#E9EDEF] leading-snug">
                      {feat.title}
                    </h4>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8] leading-relaxed">
                    {feat.desc}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
