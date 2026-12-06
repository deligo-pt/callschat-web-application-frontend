import { ContactItem, useContacts } from "@/context/ContactsContext";

export interface ResolveNameInput {
  userId?: string | null;
  phone?: string | null;
  profileDisplayName?: string | null;
  customName?: string | null;
  username?: string | null;
  fallback?: string;
}

export interface ResolvedNameResult {
  /**
   * Primary title to display:
   * - Saved custom nickname if contact exists
   * - Formatted phone number if unsaved with phone
   * - Profile display name (~PushName) or fallback if phone unavailable
   */
  title: string;
  /**
   * Push name with tilde (e.g. "~Rahim") when unsaved with phone; otherwise null
   */
  subtitle: string | null;
  /**
   * Combined string ready for bubble/card labels:
   * e.g. "Rakib Bhai" (saved)
   * or "+880 1712-345678 (~Rakibul Haque)" (unsaved with phone)
   * or "~Rakibul Haque" (unsaved without phone)
   */
  formattedName: string;
  /**
   * True if found in viewer's saved contacts
   */
  isSaved: boolean;
  /**
   * The custom nickname if saved
   */
  customName: string | null;
  /**
   * Target user's real profile display name (useful alongside customName in profile modals)
   */
  originalDisplayName?: string | null;
}

/**
 * Formats a phone number for clean WhatsApp-style display
 */
export function formatPhoneNumber(phone?: string | null): string {
  if (!phone) return "";
  const cleaned = phone.trim();
  if (cleaned.includes(" ") || cleaned.includes("-")) return cleaned;
  if (cleaned.startsWith("+") && cleaned.length >= 11) {
    const country = cleaned.slice(0, cleaned.length - 10);
    const part1 = cleaned.slice(cleaned.length - 10, cleaned.length - 6);
    const part2 = cleaned.slice(cleaned.length - 6);
    return `${country} ${part1}-${part2}`;
  }
  return cleaned;
}

/**
 * Ensures push names are prefixed with ~ in WhatsApp style (without duplicate ~~)
 */
export function formatPushName(name?: string | null): string | null {
  if (!name || !name.trim()) return null;
  const trimmed = name.trim();
  return trimmed.startsWith("~") ? trimmed : `~${trimmed}`;
}

/**
 * Resolves a user's display name adhering to WhatsApp's priority rules:
 * 1. Saved Contact Nickname (Highest Priority)
 * 2. Formatted Phone Number + "~Push Name" (Unsaved with phone)
 * 3. "~Push Name" / Username (Unsaved without phone)
 * 4. Fallback ("Unknown")
 */
export function resolveDisplayName(
  input: ResolveNameInput,
  contactLookup?:
    | ((userId?: string | null) => ContactItem | undefined)
    | Map<string, ContactItem>
    | ContactItem
    | null
): ResolvedNameResult {
  const {
    userId,
    phone,
    profileDisplayName,
    customName: directCustomName,
    username,
    fallback = "Unknown",
  } = input;

  let matchedContact: ContactItem | undefined;

  if (contactLookup) {
    if (typeof contactLookup === "function") {
      matchedContact = contactLookup(userId);
    } else if (contactLookup instanceof Map) {
      if (userId) matchedContact = contactLookup.get(userId);
    } else if ("id" in contactLookup || "customName" in contactLookup) {
      matchedContact = contactLookup as ContactItem;
    }
  }

  const effectiveOriginalName =
    matchedContact?.displayName?.trim() || profileDisplayName?.trim() || null;

  // 1a. Explicit Private Custom Nickname (Highest Priority)
  const effectiveCustomName =
    matchedContact?.customName?.trim() || directCustomName?.trim() || null;
  if (effectiveCustomName) {
    return {
      title: effectiveCustomName,
      subtitle: null,
      formattedName: effectiveCustomName,
      isSaved: true,
      customName: effectiveCustomName,
      originalDisplayName: effectiveOriginalName,
    };
  }

  // 1b. Saved Contact without Custom Nickname (only when truly saved, NOT synthetic conv_ peers)
  const isActuallySaved = matchedContact
    ? matchedContact.isSaved !== undefined
      ? matchedContact.isSaved
      : !matchedContact.id?.startsWith("conv_")
    : false;

  if (matchedContact && isActuallySaved) {
    if (effectiveOriginalName) {
      return {
        title: effectiveOriginalName,
        subtitle: null,
        formattedName: effectiveOriginalName,
        isSaved: true,
        customName: null,
        originalDisplayName: effectiveOriginalName,
      };
    }

    const savedPhone = formatPhoneNumber(phone || matchedContact.phoneNumber);
    if (savedPhone) {
      return {
        title: savedPhone,
        subtitle: null,
        formattedName: savedPhone,
        isSaved: true,
        customName: null,
        originalDisplayName: null,
      };
    }

    const savedUsername = matchedContact.username ? `@${matchedContact.username}` : fallback;
    return {
      title: savedUsername,
      subtitle: null,
      formattedName: savedUsername,
      isSaved: true,
      customName: null,
      originalDisplayName: null,
    };
  }

  const rawPushName = effectiveOriginalName;
  const pushName = formatPushName(rawPushName);
  const formattedPhone = formatPhoneNumber(phone || matchedContact?.phoneNumber);

  // 2. Unsaved with Phone Number
  if (formattedPhone) {
    return {
      title: formattedPhone,
      subtitle: pushName,
      formattedName: pushName ? `${formattedPhone} (${pushName})` : formattedPhone,
      isSaved: false,
      customName: null,
      originalDisplayName: effectiveOriginalName,
    };
  }

  // 3. Unsaved without Phone (e.g. in groups or privacy-hidden phone)
  if (pushName) {
    return {
      title: pushName,
      subtitle: null,
      formattedName: pushName,
      isSaved: false,
      customName: null,
      originalDisplayName: effectiveOriginalName,
    };
  }

  // 4. Username / Fallback
  const effectiveUsername = username || matchedContact?.username;
  const finalFallback = effectiveUsername ? `@${effectiveUsername}` : fallback;
  return {
    title: finalFallback,
    subtitle: null,
    formattedName: finalFallback,
    isSaved: false,
    customName: null,
    originalDisplayName: null,
  };
}

/**
 * Convenient React hook to automatically resolve names using ContactsContext
 */
export function useResolvedDisplayName(input: ResolveNameInput): ResolvedNameResult {
  const { getContact, getContactByPhone } = useContacts();
  const contact = (input.userId ? getContact(input.userId) : undefined) ||
    (input.phone ? getContactByPhone(input.phone) : undefined);

  return resolveDisplayName(input, contact);
}
