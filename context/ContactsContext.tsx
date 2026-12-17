"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo } from "react";
import { ContactService } from "@/services/contact.service";
import { useSocket } from "@/components/providers/SocketContext";

export interface ContactItem {
  id: string; // Contact relationship ID
  userId: string; // Target user's account ID
  customName: string | null; // Saved custom nickname set by viewer
  displayName: string | null; // Target user's profile display name
  username: string | null;
  avatarUrl: string | null;
  phoneNumber?: string | null;
  isFavourite?: boolean;
  isSaved?: boolean;
  isVerified?: boolean;
}

interface ContactsContextType {
  contacts: ContactItem[];
  contactsMap: Map<string, ContactItem>;
  contactsByPhoneMap: Map<string, ContactItem>;
  isLoading: boolean;
  refetchContacts: () => Promise<void>;
  getContact: (userId?: string | null) => ContactItem | undefined;
  getContactByPhone: (phone?: string | null) => ContactItem | undefined;
  upsertContactNickname: (
    targetUserId: string,
    customName: string | null,
    fallbackProfile?: {
      displayName?: string | null;
      username?: string | null;
      avatarUrl?: string | null;
    }
  ) => Promise<ContactItem>;
}

const defaultContactsContext: ContactsContextType = {
  contacts: [],
  contactsMap: new Map(),
  contactsByPhoneMap: new Map(),
  isLoading: false,
  refetchContacts: async () => {},
  getContact: () => undefined,
  getContactByPhone: () => undefined,
  upsertContactNickname: async () => {
    throw new Error("ContactsProvider is not mounted");
  },
};

const ContactsContext = createContext<ContactsContextType>(defaultContactsContext);

export const ContactsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const { socket } = useSocket();

  const fetchContactsList = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await ContactService.fetchContacts({ page: 1, limit: 500 });
      const rawList: any[] =
        res?.data?.contacts ||
        res?.contacts ||
        (Array.isArray(res?.data) ? res.data : []) ||
        (Array.isArray(res) ? res : []);

      const normalized: ContactItem[] = rawList
        .map((c: any) => {
          // Strictly resolve the other person's account ID (not the relationship ID c.id)
          const target = c.contact || c.addressee || {};
          const profile = target.profile || c.profile || {};
          const targetUserId = target.id;

          if (!targetUserId) return null;

          const contactIdStr = String(c.id || "");
          const isSaved =
            c.isSaved !== undefined
              ? Boolean(c.isSaved)
              : !contactIdStr.startsWith("conv_");

          return {
            id: contactIdStr,
            userId: targetUserId,
            // Only set customName if a real nickname exists
            customName: isSaved ? c.customName?.trim() || null : null,
            displayName: profile.displayName || profile.name || null,
            username: profile.username || null,
            avatarUrl: profile.avatarUrl || null,
            phoneNumber: target.phone || c.phoneNumber || null,
            isFavourite: isSaved ? Boolean(c.isFavourite) : false,
            isSaved,
            isVerified: Boolean(c.isVerified || target.isVerified),
          };
        })
        .filter(Boolean) as ContactItem[];

      setContacts(normalized);
    } catch (err) {
      console.error("[ContactsContext] Failed to load contacts cache:", err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem("accessToken")) {
      fetchContactsList();
    } else {
      setIsLoading(false);
    }
  }, [fetchContactsList]);

  // Real-time listeners for private nickname updates (`contact:updated`) and
  // peer profile display name / avatar updates (`profile:updated`)
  useEffect(() => {
    if (!socket) return;

    const handleContactUpdated = (payload: {
      contactId?: string;
      targetUserId?: string;
      customName?: string | null;
      originalDisplayName?: string | null;
      isFavourite?: boolean;
      isSaved?: boolean;
    }) => {
      const targetUserId = payload?.targetUserId;
      if (!targetUserId) return;

      setContacts((prev) => {
        const idx = prev.findIndex((item) => item.userId === targetUserId);
        const normalizedCustom = payload.customName?.trim() || null;
        const isSaved = payload.isSaved ?? true;

        if (idx === -1) {
          if (!isSaved) return prev;
          return [
            {
              id: payload.contactId || `saved_${targetUserId}`,
              userId: targetUserId,
              customName: normalizedCustom,
              displayName: payload.originalDisplayName ?? null,
              username: null,
              avatarUrl: null,
              isFavourite: Boolean(payload.isFavourite),
              isSaved: true,
            },
            ...prev,
          ];
        }

        const existing = prev[idx];
        const updatedItem: ContactItem = {
          ...existing,
          id: payload.contactId || existing.id,
          customName: isSaved ? normalizedCustom : null,
          displayName: payload.originalDisplayName ?? existing.displayName,
          isFavourite:
            payload.isFavourite !== undefined ? Boolean(payload.isFavourite) : existing.isFavourite,
          isSaved,
        };
        const next = [...prev];
        next[idx] = updatedItem;
        return next;
      });
    };

    const handleProfileUpdated = (payload: {
      userId?: string;
      displayName?: string;
      username?: string;
      avatarUrl?: string | null;
    }) => {
      if (!payload?.userId) return;
      setContacts((prev) => {
        const idx = prev.findIndex((item) => item.userId === payload.userId);
        if (idx === -1) return prev;
        const existing = prev[idx];
        const next = [...prev];
        next[idx] = {
          ...existing,
          ...(payload.displayName !== undefined ? { displayName: payload.displayName } : {}),
          ...(payload.username !== undefined ? { username: payload.username } : {}),
          ...(payload.avatarUrl !== undefined ? { avatarUrl: payload.avatarUrl } : {}),
        };
        return next;
      });
    };

    socket.on("contact:updated", handleContactUpdated);
    socket.on("profile:updated", handleProfileUpdated);

    return () => {
      socket.off("contact:updated", handleContactUpdated);
      socket.off("profile:updated", handleProfileUpdated);
    };
  }, [socket]);

  const upsertContactNickname = useCallback(
    async (
      targetUserId: string,
      customName: string | null,
      fallbackProfile?: {
        displayName?: string | null;
        username?: string | null;
        avatarUrl?: string | null;
      }
    ): Promise<ContactItem> => {
      const normalizedInput = customName?.trim() ? customName.trim() : null;
      const res = await ContactService.upsertNicknameByUser(targetUserId, normalizedInput);
      const data = res?.data || res;

      let resolvedItem: ContactItem = {
        id: data?.id || `saved_${targetUserId}`,
        userId: targetUserId,
        customName: data?.customName?.trim() || null,
        displayName: data?.originalDisplayName ?? fallbackProfile?.displayName ?? null,
        username: fallbackProfile?.username ?? null,
        avatarUrl: fallbackProfile?.avatarUrl ?? null,
        isFavourite: Boolean(data?.isFavourite),
        isSaved: true,
      };

      setContacts((prev) => {
        const idx = prev.findIndex((c) => c.userId === targetUserId);
        if (idx === -1) {
          return [resolvedItem, ...prev];
        }
        const existing = prev[idx];
        resolvedItem = {
          ...existing,
          id: data?.id || existing.id,
          customName: data?.customName?.trim() || null,
          displayName:
            data?.originalDisplayName ?? existing.displayName ?? fallbackProfile?.displayName ?? null,
          isFavourite:
            data?.isFavourite !== undefined ? Boolean(data.isFavourite) : existing.isFavourite,
          isSaved: true,
        };
        const next = [...prev];
        next[idx] = resolvedItem;
        return next;
      });

      return resolvedItem;
    },
    []
  );

  // Fast O(1) lookups with duplicate prevention
  const contactsMap = useMemo(() => {
    const map = new Map<string, ContactItem>();
    for (const c of contacts) {
      if (c.userId) {
        const existing = map.get(c.userId);
        const cSaved = c.isSaved !== undefined ? c.isSaved : !c.id?.startsWith("conv_");
        const exSaved = existing
          ? existing.isSaved !== undefined
            ? existing.isSaved
            : !existing.id?.startsWith("conv_")
          : false;
        // Prioritize formal saved contacts over synthetic conv_ contacts, and entries with nicknames
        if (!existing) {
          map.set(c.userId, c);
        } else if (!exSaved && cSaved) {
          map.set(c.userId, c);
        } else if (!existing.customName && c.customName) {
          map.set(c.userId, c);
        }
      }
    }
    return map;
  }, [contacts]);

  const contactsByPhoneMap = useMemo(() => {
    const map = new Map<string, ContactItem>();
    for (const c of contacts) {
      if (c.phoneNumber) {
        const cleanPhone = c.phoneNumber.replace(/[^\d+]/g, "");
        if (cleanPhone) map.set(cleanPhone, c);
        map.set(c.phoneNumber, c);
      }
    }
    return map;
  }, [contacts]);

  const getContact = useCallback(
    (userId?: string | null) => {
      if (!userId) return undefined;
      return contactsMap.get(userId);
    },
    [contactsMap]
  );

  const getContactByPhone = useCallback(
    (phone?: string | null) => {
      if (!phone) return undefined;
      const cleanPhone = phone.replace(/[^\d+]/g, "");
      return contactsByPhoneMap.get(cleanPhone) || contactsByPhoneMap.get(phone);
    },
    [contactsByPhoneMap]
  );

  const value = useMemo(
    () => ({
      contacts,
      contactsMap,
      contactsByPhoneMap,
      isLoading,
      refetchContacts: fetchContactsList,
      getContact,
      getContactByPhone,
      upsertContactNickname,
    }),
    [
      contacts,
      contactsMap,
      contactsByPhoneMap,
      isLoading,
      fetchContactsList,
      getContact,
      getContactByPhone,
      upsertContactNickname,
    ]
  );

  return <ContactsContext.Provider value={value}>{children}</ContactsContext.Provider>;
};

export const useContacts = (): ContactsContextType => {
  return useContext(ContactsContext);
};
