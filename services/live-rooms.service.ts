import apiClient from './api.client';

// =============================================================================
// Types & Enums (Matches calls-chat-backend-application Live Rooms Contract)
// =============================================================================

export type LiveRoomType = 'AUDIO' | 'VIDEO';

export type LiveRoomTopic =
  | 'TECH'
  | 'MUSIC'
  | 'TALK'
  | 'GAMING'
  | 'BUSINESS'
  | 'CHIT_CHAT'
  | 'ENTERTAINMENT'
  | 'EDUCATION'
  | 'LIFESTYLE'
  | 'OTHER';

export type LiveFeedTab = 'all' | 'trending' | 'following' | 'nearby';

export interface LiveRoomHostProfile {
  displayName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  country?: string | null;
}

export interface LiveRoomEquippedFrame {
  id: string;
  name: string;
  imageUrl?: string | null;
}

export interface LiveRoomHost {
  id: string;
  profile?: LiveRoomHostProfile | null;
  equippedFrame?: LiveRoomEquippedFrame | null;
  liveHostProfile?: {
    badgeLevel?: number | null;
  } | null;
}

export interface LiveRoomFeedItem {
  id: string;
  type: LiveRoomType;
  title: string;
  topic: LiveRoomTopic | string;
  status: 'LIVE' | 'ENDED' | string;
  coverImageUrl?: string | null;
  maxSeats?: number;
  countryCode?: string | null;
  hostId: string;
  host?: LiveRoomHost | null;
  viewerCount: number;
  startedAt?: string | null;
  createdAt?: string;
}

export interface LiveFeedPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface LiveFeedResponse {
  items: LiveRoomFeedItem[];
  pagination: LiveFeedPagination;
}

export interface GetLiveFeedParams {
  type?: LiveRoomType;
  topic?: LiveRoomTopic;
  tab?: LiveFeedTab;
  countryCode?: string;
  page?: number;
  limit?: number;
  search?: string;
  sort?: 'recent' | 'trending';
}

export interface LiveRoomSharePreview {
  id: string;
  type: LiveRoomType;
  title: string;
  topic: string;
  status: string;
  coverImageUrl: string | null;
  hostId: string;
  hostName: string;
  hostAvatarUrl: string | null;
  viewerCount: number;
}

export interface LiveRoomShareInfo {
  roomId: string;
  shareUrl: string;
  deepLink: string;
  preview: LiveRoomSharePreview;
}

export interface AppStoreLinks {
  googlePlayUrl: string | null;
  appStoreUrl: string | null;
}

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:8000/api/v1'
).replace(/\/+$/, '');

// =============================================================================
// Deep Link & Store URL Helpers
// =============================================================================

export function getAppDeepLinkScheme(): string {
  const configured = process.env.NEXT_PUBLIC_APP_DEEP_LINK_SCHEME?.trim();
  return configured || 'callschat';
}

export function getLiveRoomDeepLink(roomId: string): string {
  const scheme = getAppDeepLinkScheme();
  return `${scheme}://live/${encodeURIComponent(roomId)}`;
}

export function getLiveRoomWebShareUrl(roomId: string, origin?: string): string {
  const resolvedOrigin =
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const cleanOrigin = resolvedOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}/live/${encodeURIComponent(roomId)}`;
}

export function getAppStoreLinks(): AppStoreLinks {
  const googlePlayUrl =
    process.env.NEXT_PUBLIC_ANDROID_PLAY_STORE_URL?.trim() || null;
  const appStoreUrl =
    process.env.NEXT_PUBLIC_IOS_APP_STORE_URL?.trim() || null;

  return {
    googlePlayUrl,
    appStoreUrl,
  };
}

export function isMobileUserAgent(userAgent?: string): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    ua,
  );
}

export function getHostDisplayName(room: LiveRoomFeedItem): string {
  const displayName = room.host?.profile?.displayName?.trim();
  if (displayName) return displayName;
  const username = room.host?.profile?.username?.trim();
  if (username) return username;
  return 'CallsChat Host';
}

// =============================================================================
// Live Rooms API Client (Read-Only Web Discovery & Share Preview)
// =============================================================================

export const liveRoomsService = {
  /**
   * Fetches currently active (LIVE) audio and video rooms for discovery.
   * GET /api/v1/live/rooms/feed
   */
  getFeed: async (params: GetLiveFeedParams = {}): Promise<LiveFeedResponse> => {
    const cleanParams: Record<string, string | number> = {};
    if (params.type) cleanParams.type = params.type;
    if (params.topic) cleanParams.topic = params.topic;
    if (params.tab) cleanParams.tab = params.tab;
    if (params.countryCode) cleanParams.countryCode = params.countryCode;
    if (params.page) cleanParams.page = params.page;
    if (params.limit) cleanParams.limit = params.limit;
    if (params.search?.trim()) cleanParams.search = params.search.trim();
    if (params.sort) cleanParams.sort = params.sort;

    const response = await apiClient.get<{
      success: boolean;
      data: LiveFeedResponse;
    }>('/live/rooms/feed', { params: cleanParams });

    const data = response.data?.data;
    return {
      items: data?.items ?? [],
      pagination: data?.pagination ?? {
        page: params.page ?? 1,
        limit: params.limit ?? 20,
        total: 0,
        totalPages: 0,
      },
    };
  },

  /**
   * Fetches public share & deep-link preview metadata for a live room.
   * Uses fetch directly so unauthenticated visitors on /live/[roomId]
   * never trigger apiClient's 401 redirect.
   * GET /api/v1/live/rooms/:id/share
   */
  getShareInfo: async (roomId: string): Promise<LiveRoomShareInfo | null> => {
    try {
      const res = await fetch(
        `${API_BASE_URL}/live/rooms/${encodeURIComponent(roomId)}/share`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        },
      );

      if (!res.ok) {
        return null;
      }

      const json = (await res.json()) as {
        success?: boolean;
        data?: LiveRoomShareInfo;
      };

      return json?.data ?? null;
    } catch {
      return null;
    }
  },
};

export default liveRoomsService;
