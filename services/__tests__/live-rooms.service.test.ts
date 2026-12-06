import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import apiClient from '../api.client';
import {
  liveRoomsService,
  getLiveRoomDeepLink,
  getLiveRoomWebShareUrl,
  isMobileUserAgent,
  getHostDisplayName,
  getAppStoreLinks,
  type LiveRoomFeedItem,
} from '../live-rooms.service';

describe('liveRoomsService', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe('getFeed', () => {
    it('fetches live rooms feed with cleaned query parameters', async () => {
      const mockResponse = {
        data: {
          success: true,
          data: {
            items: [
              {
                id: 'room-1',
                type: 'VIDEO',
                title: 'Late Night Jam',
                topic: 'MUSIC',
                status: 'LIVE',
                hostId: 'host-1',
                viewerCount: 42,
              },
            ],
            pagination: { page: 1, limit: 12, total: 1, totalPages: 1 },
          },
        },
      };

      const getSpy = vi
        .spyOn(apiClient, 'get')
        .mockResolvedValueOnce(mockResponse);

      const result = await liveRoomsService.getFeed({
        type: 'VIDEO',
        tab: 'trending',
        search: '  Jam  ',
        page: 1,
        limit: 12,
      });

      expect(getSpy).toHaveBeenCalledWith('/live/rooms/feed', {
        params: {
          type: 'VIDEO',
          tab: 'trending',
          search: 'Jam',
          page: 1,
          limit: 12,
        },
      });
      expect(result.items).toHaveLength(1);
      expect(result.items[0].id).toBe('room-1');
      expect(result.pagination.total).toBe(1);
    });
  });

  describe('getShareInfo', () => {
    it('returns share preview metadata when endpoint succeeds', async () => {
      const mockShare = {
        roomId: 'room-abc',
        shareUrl: 'https://callschat.com/live/room-abc',
        deepLink: 'callschat://live/room-abc',
        preview: {
          id: 'room-abc',
          type: 'AUDIO',
          title: 'Tech Talk',
          topic: 'TECH',
          status: 'LIVE',
          coverImageUrl: null,
          hostId: 'u-1',
          hostName: 'Alex',
          hostAvatarUrl: null,
          viewerCount: 15,
        },
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, data: mockShare }),
      } as Response);

      const result = await liveRoomsService.getShareInfo('room-abc');
      expect(result).toEqual(mockShare);
    });

    it('returns null when endpoint fails or throws', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: 404,
      } as Response);

      const result = await liveRoomsService.getShareInfo('missing-room');
      expect(result).toBeNull();
    });
  });

  describe('deep link & device helpers', () => {
    it('builds default callschat:// deep link URL', () => {
      delete process.env.NEXT_PUBLIC_APP_DEEP_LINK_SCHEME;
      expect(getLiveRoomDeepLink('room 123')).toBe('callschat://live/room%20123');
    });

    it('builds web share URL with explicit origin', () => {
      expect(getLiveRoomWebShareUrl('room-42', 'https://app.callschat.com/')).toBe(
        'https://app.callschat.com/live/room-42',
      );
    });

    it('reads store URLs from environment variables', () => {
      process.env.NEXT_PUBLIC_ANDROID_PLAY_STORE_URL =
        'https://play.google.com/apps/internaltest/123';
      process.env.NEXT_PUBLIC_IOS_APP_STORE_URL = 'https://apps.apple.com/app/id123';

      expect(getAppStoreLinks()).toEqual({
        googlePlayUrl: 'https://play.google.com/apps/internaltest/123',
        appStoreUrl: 'https://apps.apple.com/app/id123',
      });
    });

    it('detects mobile vs desktop user agents', () => {
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36',
        ),
      ).toBe(true);
      expect(
        isMobileUserAgent(
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ),
      ).toBe(false);
    });

    it('resolves host display name with username fallback', () => {
      const roomWithDisplay: LiveRoomFeedItem = {
        id: '1',
        type: 'AUDIO',
        title: 'Room',
        topic: 'TALK',
        status: 'LIVE',
        hostId: 'h1',
        viewerCount: 3,
        host: {
          id: 'h1',
          profile: { displayName: 'Jane Doe', username: 'janed' },
        },
      };
      expect(getHostDisplayName(roomWithDisplay)).toBe('Jane Doe');

      const roomWithoutDisplay: LiveRoomFeedItem = {
        ...roomWithDisplay,
        host: { id: 'h1', profile: { displayName: null, username: 'janed' } },
      };
      expect(getHostDisplayName(roomWithoutDisplay)).toBe('janed');
    });
  });
});
