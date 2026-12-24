"use client";

import { PendingInvitesModal } from "@/components/business/PendingInvitesModal";
import { WorkspaceSwitcher } from "@/components/navigation/WorkspaceSwitcher";
import { CallProvider } from "@/components/providers/CallProvider";
import { SocketProvider } from "@/components/providers/SocketProvider";
import { E2EEProvider } from "@/components/providers/E2EEProvider";
import { PresenceProvider } from "@/context/PresenceContext";
import { ContactsProvider } from "@/context/ContactsContext";
import { UserProvider, useUser } from "@/context/UserContext";
import { cn } from "@/lib/utils";
import { useSocket } from "@/components/providers/SocketProvider";
import { chatService } from "@/services/chat.service";
import { getPeerConversations, getPeerIdForConversation } from "@/utils/siblingConversations";
import { Briefcase, CheckCircle2, Contact, Folder, MessageSquare, PhoneCall, Radio, UserCircle2, Users } from "lucide-react";
import { VerifiedBadge } from "@/components/ui/VerifiedBadge";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import React, { useEffect, useState, useCallback, useRef } from "react";

function DashboardNavContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const { user, currentMode, businessProfile, workspace, isLoading } = useUser();
  const { socket } = useSocket();
  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const isBusiness = currentMode === "BUSINESS";
  const isOnboarding = pathname === "/business/onboarding";
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");

  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  const currentUserId = user?.id || "";
  const currentUserIdRef = useRef(currentUserId);
  useEffect(() => {
    currentUserIdRef.current = currentUserId;
  }, [currentUserId]);

  // Initial fetch of unread counts
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    chatService.fetchMyConversations().then((res) => {
      if (cancelled || !res?.data) return;
      const counts: Record<string, number> = {};
      res.data.forEach((conv: any) => {
        if (conv.unreadCount && conv.unreadCount > 0) {
          counts[conv.id] = conv.unreadCount;
        }
      });
      setUnreadMap(counts);
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Clear unread for current conversation (and any peer sibling threads) when visiting it
  useEffect(() => {
    const activeConvId = pathname.split('/chats/')[1]?.split('?')[0];
    if (activeConvId) {
      const myId = currentUserIdRef.current;
      const peerId = myId ? getPeerIdForConversation(myId, activeConvId) : null;
      const idsToClear = peerId && myId ? getPeerConversations(myId, peerId) : [activeConvId];
      setUnreadMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of [activeConvId, ...idsToClear]) {
          if (next[id]) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [pathname]);

  // Real-time unread counts from socket
  useEffect(() => {
    if (!socket) return;

    const handleNewMessage = (payload: any) => {
      const senderId = payload.senderId || payload.sender?.id;
      if (!senderId || senderId === currentUserIdRef.current) return;

      const convId = payload.conversationId;
      if (!convId) return;

      const activeConvId = pathnameRef.current.split('/chats/')[1]?.split('?')[0];
      if (activeConvId === convId) return;

      const myId = currentUserIdRef.current;
      if (activeConvId && myId) {
        const activePeerId = getPeerIdForConversation(myId, activeConvId);
        if (activePeerId) {
          if (activePeerId === senderId || getPeerConversations(myId, activePeerId).includes(convId)) {
            return;
          }
        }
      }

      setUnreadMap((prev) => ({
        ...prev,
        [convId]: (prev[convId] || 0) + 1,
      }));
    };

    const handleConversationSeen = (payload: any) => {
      const convId = payload.conversationId;
      if (!convId) return;

      if (payload.userId === currentUserIdRef.current) {
        setUnreadMap((prev) => {
          if (!prev[convId]) return prev;
          const next = { ...prev };
          delete next[convId];
          return next;
        });
      }
    };

    socket.on("chat:receive_message", handleNewMessage);
    socket.on("chat:conversation_status_update", handleConversationSeen);

    return () => {
      socket.off("chat:receive_message", handleNewMessage);
      socket.off("chat:conversation_status_update", handleConversationSeen);
    };
  }, [socket]);

  const totalUnreadMessages = Object.values(unreadMap).reduce((sum, count) => sum + count, 0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isLoading && isBusiness && workspace === null && !isOnboarding) {
      router.replace("/business/onboarding");
    }
  }, [mounted, isLoading, isBusiness, workspace, isOnboarding, router]);

  useEffect(() => {
    const handleWorkspaceChange = (e: any) => {
      if (e?.detail?.mode === 'BUSINESS') {
        router.push('/business/chats');
      } else if (e?.detail?.mode === 'PERSONAL') {
        router.push('/chats');
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('workspaceModeChanged', handleWorkspaceChange);
      return () => window.removeEventListener('workspaceModeChanged', handleWorkspaceChange);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const navItems = [
    { name: tNav("message"), href: isBusiness ? "/business/chats" : "/chats", icon: MessageSquare },
    { name: tNav("calls"), href: isBusiness ? "/business/calls" : "/calls", icon: PhoneCall },
    { name: tNav("group"), href: "/groups", icon: Users },
    { name: tNav("contacts"), href: "/contacts", icon: Contact },
    { name: tNav("media"), href: "/media", icon: Folder },
    { name: tNav("live"), href: "/live", icon: Radio },
  ];

  if (isOnboarding) {
    return (
      <div className="flex h-screen w-full bg-[#F8FAFC] dark:bg-[#0C1317] overflow-hidden">
        <main className="flex flex-1 h-full overflow-hidden relative w-full">
          {children}
        </main>
        {user && <PendingInvitesModal />}
      </div>
    );
  }



  const isActiveThreadRoute =
    /^\/(?:business\/)?chats\/(?!favorites(?:\/|$))[^/]+/.test(pathname) ||
    /^\/groups\/[^/]+/.test(pathname);

  return (
    <div className="flex flex-col md:flex-row h-[100dvh] w-full bg-[#F8FAFC] dark:bg-[#0C1317] overflow-hidden">
      {/* Persistent Left Sidebar - Desktop First */}
      <nav className="hidden md:flex h-full w-[88px] flex-col items-center border-r border-[#E6EAFA] dark:border-[#222D34] bg-white dark:bg-[#111B21] py-6 shadow-sm z-20">
        {isBusiness && (
          <div className="mb-6">
            {/* Logo */}
            <div className={cn(
              "flex h-12 w-12 items-center justify-center rounded-xl shadow-lg transition-all duration-300 relative",
              "bg-gradient-to-br from-[#8B5CF6] to-[#6D28D9] shadow-purple-500/25" 
            )}>
              <Briefcase className="h-6 w-6 text-white" strokeWidth={2.5} />
              <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white dark:bg-[#111B21] text-[8px] font-extrabold text-purple-600 dark:text-purple-400 shadow-xs ring-2 ring-white dark:ring-[#111B21]">
                B
              </span>
              {(businessProfile?.isVerified || workspace?.isVerified) && (
                <span title="Verified Business" className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white dark:bg-[#111B21] shadow-xs ring-2 ring-white dark:ring-[#111B21]">
                  <VerifiedBadge type="BUSINESS" size="xs" showTooltip={false} />
                </span>
              )}
            </div>
          </div>
        )}

        {!isBusiness && (
          <div className="mb-4">
            <WorkspaceSwitcher compact={true} />
          </div>
        )}

        <div className="flex flex-1 flex-col items-center gap-2.5 w-full mt-2 overflow-y-auto sidebar-scrollbar px-2">
          {navItems.map((item) => {
            const isActive = pathname.startsWith(item.href);
            const Icon = item.icon;
            const isMessagesTab = item.href === "/chats" || item.href === "/business/chats";
            const showBadge = isMessagesTab && totalUnreadMessages > 0;
            
            return (
                <Link 
                  key={item.name} 
                  href={item.href}
                  className="group relative flex w-full flex-col items-center justify-center py-1.5 transition-all"
                >
                  <div 
                    className={cn(
                      "flex h-[46px] w-[46px] items-center justify-center rounded-[18px] transition-all duration-300 shadow-xs relative",
                      isActive 
                        ? "bg-[#EEF2FF] text-[#2563EB] border border-[#E0E7FF] shadow-blue-500/10 dark:bg-[#2563EB]/25 dark:text-[#38BDF8] dark:border-[#2563EB]/40"
                        : "bg-[#F8FAFC] border border-transparent text-[#64748B] hover:bg-[#EEF2FF]/60 hover:text-[#2563EB] dark:bg-[#1E293B]/60 dark:text-[#94A3B8] dark:hover:bg-[#2563EB]/20 dark:hover:text-[#38BDF8]"
                    )}
                  >
                    <Icon className="h-5 w-5" strokeWidth={isActive ? 2.3 : 1.8} />
                    {showBadge && (
                      <span className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#25D366] px-1 text-[10px] font-bold text-white shadow-xs border-2 border-white dark:border-[#111B21] animate-in zoom-in-50 duration-200">
                        {totalUnreadMessages > 99 ? "99+" : totalUnreadMessages}
                      </span>
                    )}
                    {item.href === "/live" && (
                      <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-[#111B21] animate-pulse" />
                    )}
                  </div>
                  <span className={cn(
                    "text-[11px] font-semibold mt-1.5 transition-colors",
                    isActive 
                      ? "text-[#2563EB] dark:text-[#38BDF8] font-bold" 
                      : "text-[#64748B] dark:text-[#94A3B8] group-hover:text-[#2563EB] dark:group-hover:text-[#38BDF8]"
                  )}>
                    {item.name}
                  </span>
                </Link>
            );
          })}
        </div>



        {/* Profile Button at bottom */}
        <div className="w-full mb-2 px-2">
          <Link href="/profile" className="flex flex-col w-full items-center justify-center py-1.5 group">
            <div className={cn(
              "flex h-[46px] w-[46px] items-center justify-center rounded-[18px] transition-all duration-300 relative shadow-xs",
              pathname.startsWith("/profile")
                ? "bg-[#EEF2FF] text-[#2563EB] border border-[#E0E7FF] shadow-blue-500/10 dark:bg-[#2563EB]/25 dark:text-[#38BDF8] dark:border-[#2563EB]/40"
                : "bg-[#F8FAFC] border border-transparent text-[#64748B] hover:bg-[#EEF2FF]/60 hover:text-[#2563EB] dark:bg-[#1E293B]/60 dark:text-[#94A3B8] dark:hover:bg-[#2563EB]/20 dark:hover:text-[#38BDF8]"
            )}>
              <UserCircle2 className="h-5 w-5" strokeWidth={pathname.startsWith("/profile") ? 2.3 : 1.8} />
              {isBusiness ? (
                <span className="absolute top-2 right-2 h-2 w-2 rounded-full bg-[#2563EB] ring-2 ring-white dark:ring-[#111B21]" />
              ) : user?.isVerified ? (
                <span className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-white dark:bg-[#111B21] shadow-xs ring-2 ring-white dark:ring-[#111B21]">
                  <VerifiedBadge type="USER" size="xs" showTooltip={false} />
                </span>
              ) : null}
            </div>
            <span className={cn(
              "text-[11px] font-semibold mt-1.5 transition-colors",
              pathname.startsWith("/profile") 
                ? "text-[#2563EB] dark:text-[#38BDF8] font-bold" 
                : "text-[#64748B] dark:text-[#94A3B8] group-hover:text-[#2563EB] dark:group-hover:text-[#38BDF8]"
            )}>
              {tNav("profile")}
            </span>
          </Link>
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex flex-1 min-h-0 min-w-0 w-full overflow-hidden relative">
        {children}
      </main>

      {/* Mobile Bottom Navigation Bar (Hidden on Desktop and inside active chat/group threads) */}
      {!isActiveThreadRoute && (
        <nav className="relative shrink-0 flex w-full items-center justify-around bg-white/95 dark:bg-[#111B21]/95 backdrop-blur-md px-1.5 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-10px_30px_rgba(0,0,0,0.05)] border-t border-[#F4F6FC] dark:border-[#222D34] md:hidden z-20 gap-0.5">
          {!isBusiness && (
            <div className="flex flex-1 min-w-0 flex-col items-center gap-1">
              <WorkspaceSwitcher compact={true} className="h-8 w-8" />
              <span className="text-[9px] font-bold text-[#8F95B2] dark:text-[#8696A0] truncate max-w-full">Mode</span>
            </div>
          )}
          {navItems.map((item) => {
            const isActive = pathname.startsWith(item.href);
            const Icon = item.icon;
            const isMessagesTab = item.href === "/chats" || item.href === "/business/chats";
            const showBadge = isMessagesTab && totalUnreadMessages > 0;
            
            return (
              <Link key={item.name} href={item.href} className="flex flex-1 min-w-0 flex-col items-center gap-1">
                <div className={cn(
                  "flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors relative",
                  isActive 
                    ? "bg-[#EEF2FF] text-[#2563EB] dark:bg-[#2563EB]/25 dark:text-[#38BDF8]" 
                    : "text-[#64748B] dark:text-[#94A3B8]"
                )}>
                  <Icon 
                    className="h-[18px] w-[18px]" 
                    strokeWidth={isActive ? 2.3 : 1.8} 
                  />
                  {showBadge && (
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#25D366] px-0.5 text-[9px] font-bold text-white shadow-xs border border-white dark:border-[#111B21]">
                      {totalUnreadMessages > 99 ? "99+" : totalUnreadMessages}
                    </span>
                  )}
                  {item.href === "/live" && (
                    <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-rose-500 ring-1 ring-white dark:ring-[#111B21] animate-pulse" />
                  )}
                </div>
                <span className={cn(
                  "text-[9.5px] font-semibold truncate max-w-full px-0.5", 
                  isActive ? "text-[#2563EB] dark:text-[#38BDF8] font-bold" : "text-[#64748B] dark:text-[#94A3B8]"
                )}>
                  {item.name}
                </span>
              </Link>
            );
          })}
          <Link href="/profile" className="flex flex-1 min-w-0 flex-col items-center gap-1">
            <div className={cn(
              "flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors",
              pathname.startsWith("/profile") 
                ? "bg-[#EEF2FF] text-[#2563EB] dark:bg-[#2563EB]/25 dark:text-[#38BDF8]" 
                : "text-[#64748B] dark:text-[#94A3B8]"
            )}>
              <UserCircle2 
                className="h-[18px] w-[18px]" 
                strokeWidth={pathname.startsWith("/profile") ? 2.3 : 1.8} 
              />
            </div>
            <span className={cn(
              "text-[9.5px] font-semibold truncate max-w-full px-0.5", 
              pathname.startsWith("/profile") ? "text-[#2563EB] dark:text-[#38BDF8] font-bold" : "text-[#64748B] dark:text-[#94A3B8]"
            )}>
              {tNav("profile")}
            </span>
          </Link>
        </nav>
      )}
      
      {user && <PendingInvitesModal />}
    </div>
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <UserProvider>
      {/* E2EEProvider MUST wrap SocketProvider so keys are initialised        */}
      {/* before the socket connects and starts delivering encrypted messages. */}
      {/* Reversing this order causes the "⏳ Waiting for this message" race.  */}
      <E2EEProvider>
        <SocketProvider>
          <CallProvider>
            <PresenceProvider>
              <ContactsProvider>
                <DashboardNavContent>
                  {children}
                </DashboardNavContent>
              </ContactsProvider>
            </PresenceProvider>
          </CallProvider>
        </SocketProvider>
      </E2EEProvider>
    </UserProvider>
  );
}
