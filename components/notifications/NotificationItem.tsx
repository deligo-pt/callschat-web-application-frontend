import { usePathname, useRouter } from "next/navigation";
import { AppNotification } from "@/services/notification.service";
import { chatService } from "@/services/chat.service";
import { MessageCircle, PhoneMissed, UserPlus, Users, UserMinus, Info, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useTranslations } from "next-intl";
import { getOptimizedImageUrl } from "@/utils/image";
import { useContacts } from "@/context/ContactsContext";
import { resolveDisplayName } from "@/utils/resolveDisplayName";

interface NotificationItemProps {
  notification: AppNotification;
  onMarkAsRead: (id: string) => Promise<void>;
  onCloseDropdown: () => void;
  onAcceptContact: (notificationId: string, issuerId: string) => Promise<void>;
  isProcessing: boolean;
  isResolved: boolean;
}

function getRelativeTimeShort(dateString: string, t: any) {
  const date = new Date(dateString);
  const now = new Date();
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000);

  if (diffInSeconds < 60) return t("just_now");
  const diffInMinutes = Math.floor(diffInSeconds / 60);
  if (diffInMinutes < 60) return `${diffInMinutes}m`;
  const diffInHours = Math.floor(diffInMinutes / 60);
  if (diffInHours < 24) return `${diffInHours}h`;
  const diffInDays = Math.floor(diffInHours / 24);
  if (diffInDays < 7) return `${diffInDays}d`;
  return date.toLocaleDateString();
}

export function NotificationItem({ notification, onMarkAsRead, onCloseDropdown, onAcceptContact, isProcessing, isResolved }: NotificationItemProps) {
  const t = useTranslations("notifications");
  const router = useRouter();
  const pathname = usePathname();
  const basePath = pathname?.startsWith("/business") ? "/business/chats" : "/chats";

  const handleClick = () => {
    if (!notification.isRead) {
      onMarkAsRead(notification.id);
    }
    onCloseDropdown();

    const resolvedIssuerId = notification.issuerId || notification.issuer?.id;

    switch (notification.type) {
      case "MESSAGE":
        if (notification.routeId) {
          const query = resolvedIssuerId
            ? `?recipientId=${encodeURIComponent(resolvedIssuerId)}`
            : "";
          router.push(`${basePath}/${notification.routeId}${query}`);
        }
        break;
      case "GROUP_ADDED":
        if (notification.routeId) router.push(`/groups/${notification.routeId}`);
        break;
      case "CALL_MISSED": {
        const issuerId = resolvedIssuerId;
        if (issuerId) {
          void (async () => {
            try {
              const res = await chatService.initiateConversation(issuerId);
              const convId = res?.data?.conversationId ?? (res as any)?.conversationId;
              if (convId) {
                router.push(`${basePath}/${convId}?recipientId=${encodeURIComponent(issuerId)}`);
              } else {
                router.push(basePath);
              }
            } catch {
              router.push(basePath);
            }
          })();
        }
        break;
      }
      case "CONTACT_ADDED":
        router.push(`/contacts`);
        break;
      case "GROUP_REMOVED":
        // Do nothing (just mark as read)
        break;
      case "CHANNEL_INVITATION":
      case "CHANNEL_MESSAGE":
      case "CHANNEL_UPDATE":
        router.push("/business/chats");
        break;
      case "VERIFICATION_UPDATE":
        router.push(notification.routeId || "/profile/verification");
        break;
      default:
        break;
    }
  };

  const { getContact } = useContacts();
  const issuerId = notification.issuerId || notification.issuer?.id;
  const contact = issuerId ? getContact(issuerId) : undefined;
  const resolvedIssuer = resolveDisplayName(
    {
      userId: issuerId,
      phone: contact?.phoneNumber,
      profileDisplayName: notification.issuer?.profile?.displayName,
      username: notification.issuer?.profile?.username,
      fallback: "Someone",
    },
    contact
  );
  const issuerName = resolvedIssuer.title;
  const rawAvatarKey = contact?.avatarUrl || notification.issuer?.profile?.avatarUrl;
  const avatarUrl = rawAvatarKey ? getOptimizedImageUrl(rawAvatarKey, 48, 48) : null;

  let Icon = Info;
  let iconClass = "text-gray-500";
  let textContent = <></>;

  switch (notification.type) {
    case "MESSAGE":
      Icon = MessageCircle;
      iconClass = "text-blue-500";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {t("msg_sent")}
        </>
      );
      break;
    case "CALL_MISSED":
      Icon = PhoneMissed;
      iconClass = "text-red-500";
      textContent = (
        <>
          {t("msg_missed_call")} <span className="font-semibold text-foreground">{issuerName}</span>.
        </>
      );
      break;
    case "CONTACT_ADDED":
      Icon = UserPlus;
      iconClass = "text-blue-500";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {t("msg_contact_added")}
        </>
      );
      break;
    case "GROUP_ADDED":
      Icon = Users;
      iconClass = "text-green-500";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {t("msg_group_added")}
        </>
      );
      break;
    case "GROUP_REMOVED":
      Icon = UserMinus;
      iconClass = "text-gray-500";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {t("msg_group_removed")}
        </>
      );
      break;
    case "CHANNEL_INVITATION":
    case "CHANNEL_UPDATE":
      Icon = Users;
      iconClass = "text-indigo-600";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {notification.content || "updated channel membership"}
        </>
      );
      break;
    case "CHANNEL_MESSAGE":
      Icon = MessageCircle;
      iconClass = "text-blue-600";
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {notification.content || "posted an update in a channel"}
        </>
      );
      break;
    case "VERIFICATION_UPDATE":
      Icon = ShieldCheck;
      iconClass = "text-emerald-500";
      textContent = (
        <span className="font-medium text-foreground">{notification.content || "Your verification status has been updated."}</span>
      );
      break;
    default:
      textContent = (
        <>
          <span className="font-semibold text-foreground">{issuerName}</span> {notification.content || t("msg_event")}
        </>
      );
      break;
  }

  return (
    <div
      onClick={handleClick}
      className={cn(
        "flex items-start gap-4 p-4 border-b border-[#F0F2F5] dark:border-[#202C33] cursor-pointer transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#202C33]/50",
        !notification.isRead ? "bg-blue-50/50 dark:bg-[#005C4B]/20" : ""
      )}
    >
      <div className="shrink-0 relative">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={issuerName}
            className="h-12 w-12 rounded-full object-cover border border-[#E2E8F0] dark:border-[#222D34]"
          />
        ) : (
          <div className="h-12 w-12 rounded-full bg-[#F0F2F5] dark:bg-[#202C33] flex items-center justify-center border border-[#E2E8F0] dark:border-[#222D34]">
            <Icon className={`h-5 w-5 ${iconClass}`} />
          </div>
        )}
        {avatarUrl && (
          <div className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full bg-white dark:bg-[#111B21] flex items-center justify-center shadow-sm border border-[#E2E8F0] dark:border-[#222D34]">
            <Icon className={`h-3 w-3 ${iconClass}`} />
          </div>
        )}
      </div>

      <div className="flex-1 flex flex-col pt-1">
        <p className="text-sm text-[#54656F] dark:text-[#8696A0] leading-snug">
          {textContent}
        </p>

        {/* Action buttons for CONTACT_ADDED were removed to mimic WhatsApp behavior */}

        <span className="text-xs font-medium text-[#8696A0] mt-1">
          {getRelativeTimeShort(notification.createdAt, t)}
        </span>
      </div>

      {!notification.isRead && (
        <div className="shrink-0 pt-3 pl-2 flex items-center justify-center">
          <div className="w-3 h-3 rounded-full bg-blue-500 shadow-sm" />
        </div>
      )}
    </div>
  );
}
