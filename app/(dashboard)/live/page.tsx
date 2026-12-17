"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Video,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { NotificationDropdown } from "@/components/notifications/NotificationDropdown";
import { LiveRoomCard } from "@/components/live/LiveRoomCard";
import { LiveFeatureShowcase } from "@/components/live/LiveFeatureShowcase";
import { OpenInAppModal } from "@/components/live/OpenInAppModal";
import {
  appReleaseService,
  type PublicAppRelease,
} from "@/services/app-release.service";
import {
  getLiveRoomDeepLink,
  isMobileUserAgent,
  liveRoomsService,
  type LiveFeedTab,
  type LiveRoomFeedItem,
  type LiveRoomType,
} from "@/services/live-rooms.service";
import { cn } from "@/lib/utils";

const PAGE_LIMIT = 12;
const AUTO_REFRESH_MS = 30_000;

export default function LiveRoomsPage() {
  const t = useTranslations("live");

  const [rooms, setRooms] = useState<LiveRoomFeedItem[]>([]);
  const [totalRooms, setTotalRooms] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const [selectedType, setSelectedType] = useState<LiveRoomType | "ALL">("ALL");
  const [selectedTab, setSelectedTab] = useState<LiveFeedTab>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [personalRelease, setPersonalRelease] =
    useState<PublicAppRelease | null>(null);
  const [activeModalRoom, setActiveModalRoom] =
    useState<LiveRoomFeedItem | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  const deepLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Fetch latest personal APK release metadata for download buttons
  useEffect(() => {
    let active = true;
    appReleaseService.getLatestPublicReleases().then((res) => {
      if (active) setPersonalRelease(res.personal);
    });
    return () => {
      active = false;
    };
  }, []);

  const fetchRooms = useCallback(
    async (
      targetPage: number,
      mode: "initial" | "refresh" | "append" = "initial"
    ) => {
      if (mode === "initial") setIsLoading(true);
      if (mode === "refresh") setIsRefreshing(true);
      if (mode === "append") setIsLoadingMore(true);

      try {
        setError(null);
        const res = await liveRoomsService.getFeed({
          type: selectedType === "ALL" ? undefined : selectedType,
          tab: selectedTab,
          search: debouncedSearch || undefined,
          page: targetPage,
          limit: PAGE_LIMIT,
        });

        setRooms((prev) =>
          mode === "append" ? [...prev, ...res.items] : res.items
        );
        setPage(res.pagination.page);
        setTotalPages(Math.max(1, res.pagination.totalPages));
        setTotalRooms(res.pagination.total);
      } catch {
        if (mode !== "refresh") {
          setError(t("error_title"));
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    },
    [selectedType, selectedTab, debouncedSearch, t]
  );

  // Refetch whenever filters or search change
  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      try {
        const res = await liveRoomsService.getFeed({
          type: selectedType === "ALL" ? undefined : selectedType,
          tab: selectedTab,
          search: debouncedSearch || undefined,
          page: 1,
          limit: PAGE_LIMIT,
        });
        if (!active) return;
        setError(null);
        setRooms(res.items);
        setPage(res.pagination.page);
        setTotalPages(Math.max(1, res.pagination.totalPages));
        setTotalRooms(res.pagination.total);
      } catch {
        if (active) setError(t("error_title"));
      } finally {
        if (active) setIsLoading(false);
      }
    };
    void loadInitial();
    return () => {
      active = false;
    };
  }, [selectedType, selectedTab, debouncedSearch, t]);

  // Background auto-refresh every 30s while tab is visible
  useEffect(() => {
    const interval = setInterval(() => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        fetchRooms(1, "refresh");
      }
    }, AUTO_REFRESH_MS);

    return () => clearInterval(interval);
  }, [fetchRooms]);

  // Clean up any pending mobile deep-link fallback timer on unmount
  useEffect(() => {
    return () => {
      if (deepLinkTimerRef.current) {
        clearTimeout(deepLinkTimerRef.current);
      }
    };
  }, []);

  const handleSelectRoom = (room: LiveRoomFeedItem) => {
    if (isMobileUserAgent()) {
      const deepLink = getLiveRoomDeepLink(room.id);

      const handleVisibilityChange = () => {
        if (document.hidden && deepLinkTimerRef.current) {
          clearTimeout(deepLinkTimerRef.current);
          deepLinkTimerRef.current = null;
          document.removeEventListener(
            "visibilitychange",
            handleVisibilityChange
          );
        }
      };

      document.addEventListener("visibilitychange", handleVisibilityChange);
      window.location.href = deepLink;

      // If the app didn't intercept within 1.5s, show the download/open modal
      if (deepLinkTimerRef.current) clearTimeout(deepLinkTimerRef.current);
      deepLinkTimerRef.current = setTimeout(() => {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange
        );
        setActiveModalRoom(room);
        setModalOpen(true);
      }, 1500);
      return;
    }

    setActiveModalRoom(room);
    setModalOpen(true);
  };

  const typeFilters: Array<{ value: LiveRoomType | "ALL"; label: string }> = [
    { value: "ALL", label: t("filter_all_types") },
    { value: "VIDEO", label: t("filter_video") },
    { value: "AUDIO", label: t("filter_audio") },
  ];

  const feedTabs: Array<{ value: LiveFeedTab; label: string }> = [
    { value: "all", label: t("tab_all") },
    { value: "trending", label: t("tab_trending") },
    { value: "following", label: t("tab_following") },
    { value: "nearby", label: t("tab_nearby") },
  ];

  return (
    <div className="flex flex-1 flex-col h-full w-full overflow-hidden bg-[#F8FAFC] dark:bg-[#0C1317]">
      {/* Sticky Top Header */}
      <header className="shrink-0 border-b border-[#E6EAFA] dark:border-[#222D34] bg-white/90 dark:bg-[#111B21]/90 backdrop-blur-md px-4 sm:px-6 lg:px-8 py-4 z-10">
        <div className="mx-auto max-w-7xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-blue-600 text-white shadow-md shadow-rose-500/20">
              <Radio className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-extrabold text-[#1D2A54] dark:text-[#E9EDEF]">
                  {t("page_title")}
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 border border-rose-500/25 px-2.5 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                  {totalRooms} {t("live_now_badge")}
                </span>
              </div>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {t("page_subtitle")}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Search Input */}
            <div className="relative flex-1 sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#8F95B2]" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={t("search_placeholder")}
                className="w-full rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-[#F8FAFC] dark:bg-[#0C1317] pl-9 pr-8 py-2 text-xs text-[#1D2A54] dark:text-[#E9EDEF] placeholder:text-[#8F95B2] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8F95B2] hover:text-[#1D2A54] dark:hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={() => fetchRooms(1, "refresh")}
              disabled={isRefreshing || isLoading}
              title={t("refresh")}
              aria-label={t("refresh")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-[#F8FAFC] dark:bg-[#0C1317] text-[#64748B] dark:text-[#94A3B8] hover:text-[#2563EB] dark:hover:text-[#38BDF8] transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-4 w-4", isRefreshing && "animate-spin")}
              />
            </button>

            <NotificationDropdown />
          </div>
        </div>
      </header>

      {/* Main Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 pb-28 md:pb-10">
        <div className="mx-auto max-w-7xl space-y-10">
          {/* Ongoing Live Rooms Section */}
          <section className="space-y-5">
            {/* Filter Controls */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* Modality Pills */}
              <div className="flex flex-wrap items-center gap-2">
                {typeFilters.map((item) => {
                  const active = selectedType === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => setSelectedType(item.value)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition-all cursor-pointer",
                        active
                          ? "bg-[#2563EB] text-white shadow-sm shadow-blue-500/25"
                          : "bg-white dark:bg-[#111B21] text-[#64748B] dark:text-[#94A3B8] border border-[#E6EAFA] dark:border-[#222D34] hover:border-[#2563EB]/40 hover:text-[#2563EB]"
                      )}
                    >
                      {item.value === "VIDEO" && (
                        <Video className="h-3.5 w-3.5" />
                      )}
                      {item.value === "AUDIO" && (
                        <Radio className="h-3.5 w-3.5" />
                      )}
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Feed Tabs */}
              <div className="inline-flex items-center rounded-xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] p-1 w-fit">
                {feedTabs.map((tab) => {
                  const active = selectedTab === tab.value;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      onClick={() => setSelectedTab(tab.value)}
                      className={cn(
                        "rounded-lg px-3 py-1.5 text-xs font-bold transition-all cursor-pointer",
                        active
                          ? "bg-[#EEF2FF] dark:bg-[#2563EB]/25 text-[#2563EB] dark:text-[#38BDF8]"
                          : "text-[#64748B] dark:text-[#94A3B8] hover:text-[#1D2A54] dark:hover:text-white"
                      )}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Feed Grid / States */}
            {isLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="overflow-hidden rounded-3xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] animate-pulse"
                  >
                    <div className="aspect-[16/10] w-full bg-slate-200 dark:bg-slate-800" />
                    <div className="p-4 space-y-3">
                      <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="flex items-center gap-2.5 pt-2">
                        <div className="h-8 w-8 rounded-full bg-slate-200 dark:bg-slate-800" />
                        <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] p-10 text-center space-y-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 dark:bg-rose-950/30 text-rose-500">
                  <AlertCircle className="h-6 w-6" />
                </div>
                <p className="text-sm font-bold text-[#1D2A54] dark:text-[#E9EDEF]">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={() => fetchRooms(1, "initial")}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-bold text-white hover:bg-[#1D4ED8] transition-colors cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t("error_retry")}</span>
                </button>
              </div>
            ) : rooms.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-[#CBD5E1] dark:border-[#2A3942] bg-white/70 dark:bg-[#111B21]/60 p-10 text-center space-y-2.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-50 dark:bg-blue-950/30 text-[#2563EB] dark:text-[#38BDF8]">
                  <Radio className="h-6 w-6" />
                </div>
                <h3 className="text-base font-bold text-[#1D2A54] dark:text-[#E9EDEF]">
                  {t("empty_title")}
                </h3>
                <p className="max-w-md text-xs text-[#64748B] dark:text-[#94A3B8]">
                  {t("empty_subtitle")}
                </p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                  {rooms.map((room) => (
                    <LiveRoomCard
                      key={room.id}
                      room={room}
                      onSelect={handleSelectRoom}
                    />
                  ))}
                </div>

                {page < totalPages && (
                  <div className="flex justify-center pt-2">
                    <button
                      type="button"
                      onClick={() => fetchRooms(page + 1, "append")}
                      disabled={isLoadingMore}
                      className="inline-flex items-center gap-2 rounded-2xl border border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] hover:border-[#2563EB] px-6 py-2.5 text-xs font-bold text-[#1D2A54] dark:text-[#E9EDEF] shadow-xs transition-all cursor-pointer disabled:opacity-50"
                    >
                      {isLoadingMore && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      <span>{t("load_more")}</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* App Download Conversion Banner + Feature Showcase Gallery */}
          <LiveFeatureShowcase personalRelease={personalRelease} />
        </div>
      </div>

      {/* Continue in App Modal */}
      <OpenInAppModal
        room={activeModalRoom}
        open={modalOpen}
        onOpenChange={setModalOpen}
        personalRelease={personalRelease}
      />
    </div>
  );
}
