"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useLocalParticipant,
  useRemoteParticipants,
  useTracks,
  useMediaDeviceSelect,
  useConnectionState,
  useIsSpeaking,
} from "@livekit/components-react";
import { Track, ConnectionState } from "livekit-client";
import "@livekit/components-styles";
import { useCallContext } from "@/components/providers/CallContext";
import { useContacts } from "@/hooks/useContacts";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  ArrowLeft,
  UserPlus,
  MoreVertical,
  Volume2,
  VolumeX,
  ChevronDown,
  Maximize2,
  Minimize2,
  Lock,
  ExternalLink,
  ArrowDownLeft,
  ScreenShare,
  ScreenShareOff,
  Settings,
  GripHorizontal,
  Smartphone,
  Monitor,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ParticipantTile } from "./ParticipantTile";
import { InviteParticipantModal } from "./InviteParticipantModal";
import { DeviceSettingsModal } from "./DeviceSettingsModal";
import { getOptimizedImageUrl } from "@/utils/image";
import { resolveLivekitUrl } from "@/utils/livekit";
import { toast } from "sonner";

// ---------------------------------------------------------------------------
// Inner layout — must be a child of <LiveKitRoom> so LiveKit hooks work
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// 1v1 Audio Participant Avatar with Heartbeat & Voice-Activity
// ---------------------------------------------------------------------------
const SafeParticipantAvatar = ({
  participant,
  avatarUrl,
}: {
  participant?: any;
  avatarUrl: string;
}) => {
  if (!participant) {
    return (
      <div className="relative mb-2">
        <img
          src={getOptimizedImageUrl(avatarUrl)}
          alt="Avatar"
          className="relative h-44 w-44 md:h-52 md:w-52 rounded-full object-cover border-4 border-[#00A884] shadow-[0_0_25px_rgba(0,168,132,0.35)] bg-[#202C33]"
        />
      </div>
    );
  }

  return <ActiveSpeaker1v1Avatar participant={participant} avatarUrl={avatarUrl} />;
};

const ActiveSpeaker1v1Avatar = ({
  participant,
  avatarUrl,
}: {
  participant: any;
  avatarUrl: string;
}) => {
  const isSpeaking = useIsSpeaking(participant);

  return (
    <div className="relative mb-2">
      {/* Concentric Heartbeat Rings — ONLY active while user is speaking */}
      {isSpeaking && (
        <>
          <div className="absolute -inset-10 rounded-full border border-[#25D366]/40 scale-110 animate-heartbeat-ring-2 pointer-events-none" />
          <div className="absolute -inset-6 rounded-full border-2 border-[#25D366]/60 animate-heartbeat-ring-1 pointer-events-none" />
          <div className="absolute -inset-2 rounded-full bg-radial from-[#25D366]/40 to-transparent blur-md transition-all duration-300 pointer-events-none animate-call-heartbeat-fast opacity-90" />
        </>
      )}

      <img
        src={getOptimizedImageUrl(avatarUrl)}
        alt="Avatar"
        className={cn(
          "relative h-44 w-44 md:h-52 md:w-52 rounded-full object-cover border-4 transition-all duration-300 shadow-2xl bg-[#202C33]",
          isSpeaking
            ? "border-[#25D366] shadow-[0_0_40px_rgba(37,211,102,0.5)] animate-heartbeat-speaking"
            : "border-[#00A884] shadow-[0_0_25px_rgba(0,168,132,0.35)]"
        )}
      />

      {participant && !participant.isMicrophoneEnabled && (
        <div className="absolute bottom-2 right-2 flex h-10 w-10 items-center justify-center rounded-full bg-[#EA0038] text-white shadow-xl border-3 border-[#0C1317] z-10 animate-in zoom-in-75 duration-200">
          <MicOff className="h-5 w-5" />
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Group Audio Participant Avatar with Heartbeat & Voice-Activity
// ---------------------------------------------------------------------------
const GroupAudioAvatar = ({
  participant,
  isLocal,
  name,
  avatarUrl,
}: {
  participant?: any;
  isLocal: boolean;
  name: string;
  avatarUrl: string;
}) => {
  if (!participant) {
    return (
      <div className="flex flex-col items-center">
        <div className="relative mb-3">
          <img
            src={getOptimizedImageUrl(avatarUrl)}
            alt={name}
            className="relative h-28 w-28 md:h-36 md:w-36 rounded-full object-cover border-3 border-[#00A884] shadow-[0_0_15px_rgba(0,168,132,0.25)] bg-[#202C33]"
          />
        </div>
        <h2 className="text-[16px] md:text-[18px] font-semibold text-[#E9EDEF] text-center">
          {name}
        </h2>
      </div>
    );
  }

  return (
    <ActiveSpeakerGroupAvatar
      participant={participant}
      isLocal={isLocal}
      name={name}
      avatarUrl={avatarUrl}
    />
  );
};

const ActiveSpeakerGroupAvatar = ({
  participant,
  isLocal,
  name,
  avatarUrl,
}: {
  participant: any;
  isLocal: boolean;
  name: string;
  avatarUrl: string;
}) => {
  const isSpeaking = useIsSpeaking(participant);

  return (
    <div className="flex flex-col items-center">
      <div className="relative mb-3">
        {/* Heartbeat aura — ONLY render when user is actively speaking */}
        {isSpeaking && (
          <>
            <div className="absolute -inset-6 rounded-full border border-[#25D366]/40 animate-heartbeat-ring-1 pointer-events-none" />
            <div className="absolute -inset-10 rounded-full border border-[#25D366]/20 animate-heartbeat-ring-2 pointer-events-none" />
            <div className="absolute -inset-2 rounded-full bg-radial from-[#25D366]/40 to-transparent blur-md animate-call-heartbeat-fast pointer-events-none" />
          </>
        )}
        <img
          src={getOptimizedImageUrl(avatarUrl)}
          alt={name}
          className={cn(
            "relative h-28 w-28 md:h-36 md:w-36 rounded-full object-cover border-3 transition-all duration-300 shadow-2xl bg-[#202C33]",
            isSpeaking
              ? "border-[#25D366] shadow-[0_0_30px_rgba(37,211,102,0.5)] animate-heartbeat-speaking"
              : "border-[#00A884] shadow-[0_0_15px_rgba(0,168,132,0.25)]"
          )}
        />
        {participant && !participant.isMicrophoneEnabled && (
          <div className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full bg-[#EA0038] text-white shadow-md border-2 border-[#0C1317] z-10 animate-in zoom-in-75 duration-200">
            <MicOff className="h-3.5 w-3.5" />
          </div>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <h2 className="text-[16px] md:text-[18px] font-semibold text-[#E9EDEF] text-center">
          {name}
        </h2>
        {isSpeaking && (
          <span className="relative flex h-2 w-2 items-center justify-center">
            <span className="absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75 animate-heartbeat-dot" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#25D366]" />
          </span>
        )}
      </div>
    </div>
  );
};

export interface CustomCallLayoutProps {
  inviteOpen: boolean;
  onOpenInvite: () => void;
  onCloseInvite: () => void;
  deviceSettingsOpen?: boolean;
  onOpenDeviceSettings?: () => void;
  onCloseDeviceSettings?: () => void;
  isSpeakerMuted: boolean;
  setIsSpeakerMuted: (muted: boolean) => void;
  isStandaloneWindow?: boolean;
  onReturnToMain?: () => void;
  onEndCallOverride?: () => void;
  isDraggingRef?: React.MutableRefObject<boolean>;
}

export const CustomCallLayout = ({
  inviteOpen,
  onOpenInvite,
  onCloseInvite,
  deviceSettingsOpen,
  onOpenDeviceSettings,
  onCloseDeviceSettings,
  isSpeakerMuted,
  setIsSpeakerMuted,
  isStandaloneWindow = false,
  onReturnToMain,
  onEndCallOverride,
  isDraggingRef,
}: CustomCallLayoutProps) => {
  const {
    activeCall,
    hangupCall,
    leaveGroupCall,
    onLiveKitDisconnected,
    isCallMinimized,
    setIsCallMinimized,
    reconnectingUserId,
    popOutCallWindow,
  } = useCallContext();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } = useLocalParticipant();
  const remoteParticipants = useRemoteParticipants();
  const isLocalSpeaking = useIsSpeaking(localParticipant);
  const { contacts } = useContacts();

  const [groupMembers, setGroupMembers] = useState<any[]>([]);
  const [internalSettingsOpen, setInternalSettingsOpen] = useState(false);
  const handleSettingsClick = onOpenDeviceSettings || (() => setInternalSettingsOpen(true));
  const handleCloseInternalSettings = () => {
    if (onCloseDeviceSettings) onCloseDeviceSettings();
    setInternalSettingsOpen(false);
  };

  const [isPortraitScreenShare, setIsPortraitScreenShare] = useState(false);
  const [screenShareFitMode, setScreenShareFitMode] = useState<"contain" | "cover">("contain");
  const [isScreenShareFullscreen, setIsScreenShareFullscreen] = useState(false);
  const screenShareContainerRef = useRef<HTMLDivElement | null>(null);

  const toggleScreenShareFullscreen = async () => {
    if (!screenShareContainerRef.current) return;
    try {
      if (!document.fullscreenElement) {
        await screenShareContainerRef.current.requestFullscreen();
        setIsScreenShareFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsScreenShareFullscreen(false);
      }
    } catch (err) {
      console.warn("Fullscreen toggle error:", err);
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsScreenShareFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  useEffect(() => {
    if (activeCall?.isGroup && activeCall.groupId) {
      const fetchGroupMembers = async () => {
        try {
          const token = localStorage.getItem("accessToken");
          if (!token) return;
          const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:8000/api/v1";
          const res = await fetch(`${baseUrl}/groups/${activeCall.groupId}/members`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          const data = await res.json();
          if (data.success && data.data && Array.isArray(data.data.members)) {
             setGroupMembers(data.data.members.map((m: any) => ({
               id: m.userId || m.id,
               name: m.user?.name || m.name || m.profile?.name || "Unknown",
               avatarUrl: m.user?.avatarUrl || m.avatarUrl || m.profile?.avatarUrl || null
             })));
          }
        } catch(err) {
          console.error("Failed to fetch group members", err);
        }
      };
      fetchGroupMembers();
    }
  }, [activeCall?.isGroup, activeCall?.groupId]);

  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );

  const connectionState = useConnectionState();
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => setIsOffline(false);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  const { isAwaitingLocalReconnect } = useCallContext();

  const isLocalReconnecting = 
    connectionState === ConnectionState.Reconnecting || 
    connectionState === ConnectionState.Connecting ||
    isOffline ||
    isAwaitingLocalReconnect;

  // Auto-scaling grid algorithm
  let gridClass =
    "grid gap-3 w-full h-full transition-all duration-300";

  if (tracks.length === 1) {
    gridClass += " grid-cols-1 grid-rows-1";
  } else if (tracks.length === 2) {
    gridClass += " grid-cols-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1";
  } else if (tracks.length <= 4) {
    gridClass += " grid-cols-2 grid-rows-2";
  } else {
    gridClass +=
      " grid-cols-2 md:grid-cols-3 auto-rows-[minmax(200px,1fr)] overflow-y-auto no-scrollbar";
  }

  // Call duration timer - synchronized with activeCall.startedAt
  const [duration, setDuration] = React.useState<number>(() => {
    if (activeCall?.startedAt) {
      return Math.max(0, Math.floor((Date.now() - activeCall.startedAt) / 1000));
    }
    return 0;
  });

  React.useEffect(() => {
    const updateTimer = () => {
      if (activeCall?.startedAt) {
        setDuration(Math.max(0, Math.floor((Date.now() - activeCall.startedAt) / 1000)));
      } else {
        setDuration((d) => d + 1);
      }
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [activeCall?.startedAt]);

  const formatDuration = (seconds: number) => {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, "0");
    const s = (seconds % 60).toString().padStart(2, "0");
    if (h > 0) {
      return `${h}:${m}:${s}`;
    }
    return `${m}:${s}`;
  };

  const handleEndCall = React.useCallback(() => {
    if (onEndCallOverride) {
      onEndCallOverride();
      return;
    }
    if (activeCall?.isGroup && leaveGroupCall) {
      leaveGroupCall(activeCall.callId);
    } else if (activeCall) {
      hangupCall(activeCall.callId);
    }
  }, [onEndCallOverride, activeCall, leaveGroupCall, hangupCall]);

  // ─────────────────────────────────────────────────────────────────────────
  // WhatsApp-style Alone-in-Group-Call Auto-Hangup
  // If everyone else has left an active group call, display a countdown banner
  // and automatically end the call after 45 seconds if no one rejoins.
  // ─────────────────────────────────────────────────────────────────────────
  const hadRemoteParticipantsRef = React.useRef(false);
  const [aloneCountdown, setAloneCountdown] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!activeCall?.isGroup) return;

    if (remoteParticipants.length > 0) {
      hadRemoteParticipantsRef.current = true;
      if (aloneCountdown !== null) {
        setAloneCountdown(null);
      }
      return;
    }

    // Trigger auto-countdown if previously had remote participants and now 0 remain,
    // OR if alone for over 60 seconds from call start without anyone joining.
    if (
      (hadRemoteParticipantsRef.current && remoteParticipants.length === 0) ||
      (!hadRemoteParticipantsRef.current && duration >= 60 && remoteParticipants.length === 0)
    ) {
      if (aloneCountdown === null) {
        setAloneCountdown(45);
      }
    }
  }, [activeCall?.isGroup, remoteParticipants.length, duration, aloneCountdown]);

  React.useEffect(() => {
    if (aloneCountdown === null) return;

    if (aloneCountdown <= 0) {
      toast.info("Group call ended because everyone left.");
      handleEndCall();
      return;
    }

    const timer = setTimeout(() => {
      setAloneCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);

    return () => clearTimeout(timer);
  }, [aloneCountdown, handleEndCall]);

  const handleBackNavigation = () => {
    if (isStandaloneWindow && onReturnToMain) {
      onReturnToMain();
    } else {
      setIsCallMinimized(true);
    }
  };

  const screenShareTrack = tracks.find((t) => t.source === Track.Source.ScreenShare);
  const cameraTracks = tracks.filter((t) => t.source !== Track.Source.ScreenShare);
  const anyoneHasCamera = tracks.some(
    (t) => t.source === Track.Source.Camera && t.participant.isCameraEnabled,
  );

  // ─────────────────────────────────────────────────────────────────────────
  // Modern WhatsApp Control Dock (Responsive & Immune to Squeeze)
  // ─────────────────────────────────────────────────────────────────────────
  const ControlDock = ({ compact = false }: { compact?: boolean }) => (
    <div className={cn(
      "flex items-center justify-between gap-1.5 sm:gap-2.5 z-50 rounded-full bg-[#162026]/85 px-3 sm:px-4 py-2 sm:py-2.5 shadow-[0_20px_50px_rgba(0,0,0,0.65)] backdrop-blur-2xl border border-white/12 max-w-[96vw] sm:max-w-max overflow-x-auto no-scrollbar",
      compact
        ? "absolute bottom-4 sm:bottom-5 left-1/2 -translate-x-1/2"
        : "absolute bottom-6 left-1/2 -translate-x-1/2"
    )}>
      {/* Video Toggle */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled)}
          className={cn(
            "flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 cursor-pointer active:scale-95 border",
            isCameraEnabled
              ? "bg-white/12 text-[#E9EDEF] hover:bg-white/20 border-white/10"
              : "bg-[#EA0038]/90 text-white hover:bg-[#EA0038] border-red-400/30 shadow-[0_4px_14px_rgba(234,0,56,0.3)]"
          )}
          aria-label={isCameraEnabled ? "Turn off camera" : "Turn on camera"}
          title={isCameraEnabled ? "Turn off camera" : "Turn on camera"}
        >
          {isCameraEnabled ? <Video className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" /> : <VideoOff className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />}
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">{isCameraEnabled ? "Video" : "Cam off"}</span>
      </div>

      {/* Mic Toggle */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
          className={cn(
            "flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 cursor-pointer active:scale-95 border",
            isMicrophoneEnabled
              ? "bg-white/12 text-[#E9EDEF] hover:bg-white/20 border-white/10"
              : "bg-[#EA0038]/90 text-white hover:bg-[#EA0038] border-red-400/30 shadow-[0_4px_14px_rgba(234,0,56,0.3)]"
          )}
          aria-label={isMicrophoneEnabled ? "Mute Mic" : "Unmute Mic"}
          title={isMicrophoneEnabled ? "Mute Mic" : "Unmute Mic"}
        >
          {isMicrophoneEnabled ? <Mic className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" /> : <MicOff className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />}
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">{isMicrophoneEnabled ? "Mic" : "Muted"}</span>
      </div>

      {/* Screen Share Toggle */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={async () => {
            try {
              await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
            } catch (err) {
              console.warn("Screen share toggle error:", err);
            }
          }}
          className={cn(
            "flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 cursor-pointer active:scale-95 border",
            isScreenShareEnabled
              ? "bg-[#00A884] text-white hover:bg-[#008f70] border-[#25D366]/30 shadow-[0_4px_14px_rgba(0,168,132,0.35)]"
              : "bg-white/12 text-[#E9EDEF] hover:bg-white/20 border-white/10"
          )}
          aria-label={isScreenShareEnabled ? "Stop sharing screen" : "Share screen"}
          title={isScreenShareEnabled ? "Stop sharing screen" : "Share screen"}
        >
          {isScreenShareEnabled ? (
            <ScreenShareOff className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
          ) : (
            <ScreenShare className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
          )}
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">
          {isScreenShareEnabled ? "Sharing" : "Share"}
        </span>
      </div>

      {/* Speaker Toggle */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={() => setIsSpeakerMuted(!isSpeakerMuted)}
          className={cn(
            "flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 cursor-pointer active:scale-95 border",
            !isSpeakerMuted
              ? "bg-white/12 text-[#E9EDEF] hover:bg-white/20 border-white/10"
              : "bg-[#EA0038]/90 text-white hover:bg-[#EA0038] border-red-400/30 shadow-[0_4px_14px_rgba(234,0,56,0.3)]"
          )}
          aria-label={!isSpeakerMuted ? "Mute Speaker" : "Unmute Speaker"}
          title={!isSpeakerMuted ? "Mute Speaker" : "Unmute Speaker"}
        >
          {!isSpeakerMuted ? <Volume2 className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" /> : <VolumeX className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />}
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">Speaker</span>
      </div>

      <div className="h-7 w-px bg-white/10 mx-0.5 shrink-0" aria-hidden="true" />

      {/* Add Participant shortcut */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={onOpenInvite}
          className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#D1D7DB] hover:bg-white/[0.14] hover:text-white border border-white/10 transition-all duration-200 cursor-pointer active:scale-95"
          aria-label="Add People"
          title="Add People to Call"
        >
          <UserPlus className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">Add</span>
      </div>

      {/* Device Settings shortcut */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={handleSettingsClick}
          className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#D1D7DB] hover:bg-white/[0.14] hover:text-white border border-white/10 transition-all duration-200 cursor-pointer active:scale-95"
          aria-label="Device Settings"
          title="Audio & Video Settings"
        >
          <Settings className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" strokeWidth={1.9} />
        </button>
        <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">Settings</span>
      </div>

      {/* Pop out to Standalone Window (hidden on mobile touch screens) */}
      {!isStandaloneWindow && popOutCallWindow && (
        <div className="hidden sm:flex flex-col items-center gap-1 shrink-0">
          <button
            onClick={popOutCallWindow}
            className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#D1D7DB] hover:bg-white/[0.14] hover:text-white border border-white/10 transition-all duration-200 cursor-pointer active:scale-95"
            aria-label="Open in separate window"
            title="Open in separate window"
          >
            <ExternalLink className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" />
          </button>
          <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">Pop out</span>
        </div>
      )}

      {isStandaloneWindow && onReturnToMain && (
        <div className="hidden sm:flex flex-col items-center gap-1 shrink-0">
          <button
            onClick={onReturnToMain}
            className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[#D1D7DB] hover:bg-white/[0.14] hover:text-[#25D366] border border-white/10 transition-all duration-200 cursor-pointer active:scale-95"
            aria-label="Return to tab"
            title="Return to main tab"
          >
            <ArrowDownLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[#25D366] shrink-0" />
          </button>
          <span className="text-[10px] font-medium text-[#9BA8B0] leading-none">Return</span>
        </div>
      )}

      <div className="h-7 w-px bg-white/10 mx-0.5 shrink-0" aria-hidden="true" />

      {/* End Call Button */}
      <div className="flex flex-col items-center gap-1 shrink-0">
        <button
          onClick={handleEndCall}
          className="flex h-10 sm:h-11 px-4 sm:px-5 shrink-0 items-center justify-center rounded-full bg-[#EA0038] text-white transition-all duration-200 hover:bg-[#d00030] hover:scale-[1.03] active:scale-95 shadow-[0_6px_20px_rgba(234,0,56,0.35)] cursor-pointer"
          aria-label="End call"
          title="End Call"
        >
          <PhoneOff className="h-4 w-4 sm:h-5 sm:w-5 shrink-0" fill="currentColor" />
        </button>
        <span className="text-[10px] font-medium text-red-400 leading-none">End</span>
      </div>
    </div>
  );

  // Dedicated Screen Share Layout (Responsive for Phone ⇄ Web)
  const renderScreenShareLayout = () => {
    if (!screenShareTrack) return null;
    const isOneOnOneScreen = !activeCall?.isGroup && cameraTracks.length <= 1;
    const remoteCameraTrack = cameraTracks.find(t => !t.participant.isLocal) || cameraTracks[0];

    return (
      <div className="relative w-full h-full flex flex-col items-center justify-between overflow-hidden">
        {/* Main Content Area */}
        <div className={cn(
          "relative w-full flex-1 flex items-center justify-center overflow-hidden gap-4 p-2 sm:p-4",
          isPortraitScreenShare ? "flex-col md:flex-row" : "flex-col"
        )}>
          {/* Main Prominent Screen Share Viewport */}
          <div 
            ref={screenShareContainerRef}
            className={cn(
              "relative rounded-2xl overflow-hidden shadow-2xl bg-black border border-white/10 flex items-center justify-center transition-all duration-300",
              isPortraitScreenShare 
                ? "h-full w-full max-w-[460px] lg:max-w-[520px] aspect-[9/16] shrink-0" 
                : "w-full h-full flex-1"
            )}
          >
            <ParticipantTile
              key={`${screenShareTrack.participant.identity}-screen`}
              trackRef={screenShareTrack}
              groupMembers={groupMembers}
              isReconnecting={screenShareTrack.participant.identity === reconnectingUserId}
              fitMode={screenShareFitMode}
              onAspectRatioChange={setIsPortraitScreenShare}
            />

            {/* Top Ribbon Overlay on Screen Share Viewport */}
            <div className="absolute top-3 left-3 right-3 flex items-center justify-between z-20 pointer-events-auto">
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-xs font-semibold text-white shadow-md">
                  {isPortraitScreenShare ? (
                    <>
                      <Smartphone className="h-3.5 w-3.5 text-[#25D366] shrink-0" />
                      <span>Phone Screen</span>
                    </>
                  ) : (
                    <>
                      <Monitor className="h-3.5 w-3.5 text-[#00A884] shrink-0" />
                      <span>Desktop Screen</span>
                    </>
                  )}
                  <span className="text-white/40">·</span>
                  <span className="text-[#8696A0] font-normal truncate max-w-[130px] sm:max-w-[200px]">
                    {screenShareTrack.participant.isLocal ? "Your screen" : `${screenShareTrack.participant.name || "Peer"}'s screen`}
                  </span>
                </div>
              </div>

              {/* Viewport Control Actions */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setScreenShareFitMode(prev => prev === "contain" ? "cover" : "contain")}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/70 hover:bg-white/20 text-white text-xs font-semibold backdrop-blur-md border border-white/15 transition-colors cursor-pointer shadow-md"
                  title={screenShareFitMode === "contain" ? "Fill screen (Zoom)" : "Fit to screen (Contain)"}
                >
                  <span>{screenShareFitMode === "contain" ? "Fill" : "Fit"}</span>
                </button>
                <button
                  type="button"
                  onClick={toggleScreenShareFullscreen}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 hover:bg-white/20 text-white backdrop-blur-md border border-white/15 transition-colors cursor-pointer shadow-md"
                  title={isScreenShareFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                >
                  {isScreenShareFullscreen ? (
                    <Minimize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Maximize2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {/* In 1-on-1 Call with Screen Share: Floating Corner PiP for the other participant */}
            {isOneOnOneScreen && remoteCameraTrack && (
              <div className="absolute top-14 right-3 sm:top-14 sm:right-4 w-28 h-20 sm:w-40 sm:h-28 z-30 rounded-xl overflow-hidden shadow-2xl border-2 border-white/25 bg-[#111B21] animate-in fade-in zoom-in-95 duration-200">
                <ParticipantTile
                  key={`${remoteCameraTrack.participant.identity}-pip`}
                  trackRef={remoteCameraTrack}
                  groupMembers={groupMembers}
                  hideName
                  isReconnecting={remoteCameraTrack.participant.identity === reconnectingUserId}
                />
              </div>
            )}
          </div>

          {/* Group Call Camera Tiles */}
          {!isOneOnOneScreen && cameraTracks.length > 0 && (
            isPortraitScreenShare ? (
              // When portrait on desktop: Vertical right-side column; on mobile: compact horizontal strip
              <>
                <div className="hidden md:flex flex-col gap-2.5 max-h-[72vh] overflow-y-auto no-scrollbar w-36 lg:w-44 shrink-0 py-1">
                  {cameraTracks.map((trackRef, idx) => (
                    <div
                      key={`${trackRef.participant.identity}-${trackRef.source}-${idx}`}
                      className="w-full h-24 rounded-xl overflow-hidden shadow-lg border border-white/20 shrink-0 bg-[#111B21]"
                    >
                      <ParticipantTile
                        trackRef={trackRef}
                        groupMembers={groupMembers}
                        isReconnecting={trackRef.participant.identity === reconnectingUserId}
                      />
                    </div>
                  ))}
                </div>
                <div className="flex md:hidden w-full overflow-x-auto gap-2 py-1 shrink-0 justify-center">
                  {cameraTracks.map((trackRef, idx) => (
                    <div
                      key={`${trackRef.participant.identity}-${trackRef.source}-${idx}`}
                      className="w-24 h-16 rounded-xl overflow-hidden shadow-lg border border-white/20 shrink-0 bg-[#111B21]"
                    >
                      <ParticipantTile
                        trackRef={trackRef}
                        groupMembers={groupMembers}
                        isReconnecting={trackRef.participant.identity === reconnectingUserId}
                      />
                    </div>
                  ))}
                </div>
              </>
            ) : (
              // When landscape: Horizontal Camera Strip Below (with mb-16 to clear ControlDock)
              <div className="w-full flex items-center justify-center gap-3 py-1 overflow-x-auto z-10 shrink-0 mb-16 sm:mb-20">
                {cameraTracks.map((trackRef, idx) => (
                  <div
                    key={`${trackRef.participant.identity}-${trackRef.source}-${idx}`}
                    className="w-32 h-20 sm:w-44 sm:h-28 rounded-xl overflow-hidden shadow-lg border border-white/20 shrink-0 bg-[#111B21]"
                  >
                    <ParticipantTile
                      trackRef={trackRef}
                      groupMembers={groupMembers}
                      isReconnecting={trackRef.participant.identity === reconnectingUserId}
                    />
                  </div>
                ))}
              </div>
            )
          )}
        </div>

        <ControlDock compact />
      </div>
    );
  };

  // ─────────────────────────────────────────────────────────────────────────
  // Peer info resolution
  // ─────────────────────────────────────────────────────────────────────────
  const isMultiParty = Boolean(activeCall?.isGroup || remoteParticipants.length >= 2);
  const remotePeer = remoteParticipants[0];
  let singlePeerName = activeCall?.peerName || "CallsChat Call";
  let singleAvatarUrl = activeCall?.peerAvatar || "";

  if (isMultiParty) {
    singlePeerName = activeCall?.peerName || "CallsChat Group Call";
  } else if (remotePeer) {
    const liveName = remotePeer.name || remotePeer.identity || "";
    try {
      const metadata = JSON.parse(remotePeer.metadata || "{}");
      if (metadata.avatarUrl) singleAvatarUrl = metadata.avatarUrl;
      if (metadata.firstName || metadata.lastName) {
        singlePeerName = `${metadata.firstName || ""} ${metadata.lastName || ""}`.trim();
      } else if (metadata.displayName) {
        singlePeerName = metadata.displayName;
      } else if (liveName && liveName !== remotePeer.identity && singlePeerName === "CallsChat Call") {
        singlePeerName = liveName;
      }
    } catch (e) {}

    if (!singleAvatarUrl || singlePeerName === "CallsChat Call" || singlePeerName === remotePeer.identity) {
      const contact = contacts.find((c) => c.userId === remotePeer.identity);
      if (contact) {
        if (singlePeerName === "CallsChat Call" || singlePeerName === remotePeer.identity) {
          singlePeerName = contact.name;
        }
        if (!singleAvatarUrl && contact.avatarUrl) {
          singleAvatarUrl = contact.avatarUrl;
        }
      }
    }
  }

  const finalSingleAvatarUrl =
    singleAvatarUrl ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(singlePeerName)}&background=00A884&color=fff&size=256`;

  // ─────────────────────────────────────────────────────────────────────────
  // MINIMIZED CALL WIDGET (Modern WhatsApp Web Picture-in-Picture & Audio Card)
  // ─────────────────────────────────────────────────────────────────────────
  if (isCallMinimized) {
    const isVideo = activeCall?.callType === "VIDEO" || anyoneHasCamera;

    // VIDEO MINIMIZED: High-end floating Picture-in-Picture card
    if (isVideo) {
      const primaryRemoteTrack =
        tracks.find((t) => !t.participant.isLocal && t.source === Track.Source.Camera) || tracks[0];

      return (
        <div
          onClick={() => {
            if (isDraggingRef?.current) return;
            setIsCallMinimized(false);
          }}
          className="relative w-72 sm:w-80 h-48 sm:h-52 rounded-[1.75rem] overflow-hidden bg-[#111B21] border-2 border-white/20 shadow-[0_25px_60px_rgba(0,0,0,0.85),0_0_25px_rgba(0,168,132,0.2)] group cursor-pointer select-none transition-all duration-300 hover:scale-[1.02] animate-in slide-in-from-top-5 zoom-in-95 duration-200"
        >
          {primaryRemoteTrack && primaryRemoteTrack.publication?.isSubscribed && !primaryRemoteTrack.publication?.isMuted ? (
            <div className="absolute inset-0 w-full h-full bg-black">
              <ParticipantTile trackRef={primaryRemoteTrack} groupMembers={groupMembers} />
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#182229] to-[#0C1317]">
              <img
                src={getOptimizedImageUrl(finalSingleAvatarUrl, 64, 64)}
                alt={singlePeerName}
                className="h-16 w-16 rounded-full object-cover border-2 border-[#00A884] shadow-lg mb-2"
              />
              <span className="text-xs font-semibold text-[#E9EDEF]">{singlePeerName}</span>
            </div>
          )}

          {/* Top Floating Glass Header with Drag Handle */}
          <div className="absolute top-0 left-0 right-0 p-2.5 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/40 to-transparent z-20">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md border border-white/10">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-[#25D366]" />
              </span>
              <span className="text-[11px] font-semibold text-white truncate max-w-[100px]">
                {formatDuration(duration)}
              </span>
            </div>

            <div className="flex items-center justify-center text-white/50 cursor-grab active:cursor-grabbing px-2 py-0.5" title="Drag to reposition">
              <GripHorizontal className="h-4 w-4" />
            </div>

            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              {!isStandaloneWindow && popOutCallWindow && (
                <button
                  onClick={popOutCallWindow}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/60 hover:bg-white/20 text-white backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  title="Pop out to separate window"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                onClick={() => setIsCallMinimized(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-[#00A884] hover:bg-[#02906f] text-white shadow-md transition-all active:scale-95 cursor-pointer"
                title="Expand to Fullscreen"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Bottom Floating Controls */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#111B21]/90 backdrop-blur-xl border border-white/15 shadow-xl transition-all duration-200"
          >
            <button
              onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer active:scale-95",
                isMicrophoneEnabled ? "bg-white/10 text-white hover:bg-white/20" : "bg-red-500/80 text-white"
              )}
              title={isMicrophoneEnabled ? "Mute Microphone" : "Unmute Microphone"}
            >
              {isMicrophoneEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
            </button>

            <button
              onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled)}
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer active:scale-95",
                isCameraEnabled ? "bg-white/10 text-white hover:bg-white/20" : "bg-red-500/80 text-white"
              )}
              title={isCameraEnabled ? "Turn off Camera" : "Turn on Camera"}
            >
              {isCameraEnabled ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
            </button>

            <button
              onClick={handleEndCall}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EA0038] hover:bg-[#d00030] text-white shadow-md transition-all cursor-pointer active:scale-95"
              title="End Call"
            >
              <PhoneOff className="h-3.5 w-3.5" fill="currentColor" />
            </button>
          </div>
        </div>
      );
    }

    // AUDIO MINIMIZED: Sleek WhatsApp Web Floating Audio Widget
    return (
      <div
        onClick={() => {
          if (isDraggingRef?.current) return;
          setIsCallMinimized(false);
        }}
        className="relative w-[340px] sm:w-[380px] rounded-[1.75rem] bg-[#111B21]/95 backdrop-blur-2xl border border-white/15 p-4 shadow-[0_20px_50px_rgba(0,0,0,0.85),0_0_25px_rgba(0,168,132,0.15)] group cursor-pointer select-none transition-all duration-300 hover:scale-[1.01] flex flex-col gap-3.5 animate-in slide-in-from-top-5 zoom-in-95 duration-200"
      >
        {/* Top: Peer Info & Controls */}
        <div className="flex items-center justify-between gap-3">
          <div className="relative shrink-0">
            <img
              src={getOptimizedImageUrl(finalSingleAvatarUrl, 48, 48)}
              alt={singlePeerName}
              className="h-12 w-12 rounded-full object-cover border-2 border-[#00A884] shadow-md bg-[#202C33]"
            />
            <span className="absolute bottom-0 right-0 flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-[#25D366] border-2 border-[#111B21]" />
            </span>
          </div>

          <div className="flex flex-col min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="text-[13.5px] font-semibold text-[#E9EDEF] truncate">
                {singlePeerName}
              </h3>
              <Lock className="h-3 w-3 text-[#00A884] shrink-0" />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[12px] font-medium text-[#25D366]">
                {formatDuration(duration)}
              </span>
              <span className="text-[10px] text-[#8696A0]">·</span>
              <span className="text-[10.5px] text-[#8696A0] truncate">
                {activeCall?.isGroup ? "Group Audio" : "CallsChat Audio"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-center text-white/40 mr-1 cursor-grab active:cursor-grabbing" title="Drag to reposition">
              <GripHorizontal className="h-4 w-4" />
            </div>
            {!isStandaloneWindow && popOutCallWindow && (
              <button
                onClick={popOutCallWindow}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/5 hover:bg-white/15 text-[#8696A0] hover:text-[#00A884] transition-colors cursor-pointer"
                title="Pop out to separate window"
              >
                <ExternalLink className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => setIsCallMinimized(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#00A884] hover:bg-[#02906f] text-white shadow-[0_0_10px_rgba(0,168,132,0.3)] transition-all cursor-pointer active:scale-95"
              title="Expand to Fullscreen"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Bottom: Quick Actions */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center justify-between gap-2 pt-2 border-t border-white/10"
        >
          {/* Mic Toggle */}
          <button
            onClick={() => localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer active:scale-95",
              isMicrophoneEnabled
                ? "bg-white/10 hover:bg-white/20 text-[#E9EDEF]"
                : "bg-red-500/20 text-red-400 border border-red-500/30"
            )}
            title={isMicrophoneEnabled ? "Mute Microphone" : "Unmute Microphone"}
          >
            {isMicrophoneEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5 text-red-400" />}
            <span>{isMicrophoneEnabled ? "Mute" : "Unmuted"}</span>
          </button>

          {/* Speaker Toggle */}
          <button
            onClick={() => setIsSpeakerMuted(!isSpeakerMuted)}
            className={cn(
              "flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer active:scale-95",
              !isSpeakerMuted
                ? "bg-white/10 hover:bg-white/20 text-[#E9EDEF]"
                : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
            )}
            title={isSpeakerMuted ? "Unmute Speaker" : "Mute Speaker"}
          >
            {isSpeakerMuted ? <VolumeX className="h-3.5 w-3.5 text-amber-400" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span>{isSpeakerMuted ? "Muted" : "Speaker"}</span>
          </button>

          {/* Camera Toggle */}
          <button
            onClick={() => localParticipant.setCameraEnabled(!isCameraEnabled)}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full transition-all cursor-pointer active:scale-95",
              isCameraEnabled
                ? "bg-[#00A884] text-white"
                : "bg-white/10 hover:bg-white/20 text-[#8696A0] hover:text-white"
            )}
            title={isCameraEnabled ? "Turn off camera" : "Turn on camera"}
          >
            {isCameraEnabled ? <Video className="h-3.5 w-3.5" /> : <VideoOff className="h-3.5 w-3.5" />}
          </button>

          {/* End Call Button */}
          <button
            onClick={handleEndCall}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EA0038] hover:bg-[#d00030] text-white shadow-[0_0_12px_rgba(234,0,56,0.4)] transition-all cursor-pointer active:scale-95"
            title="End Call"
          >
            <PhoneOff className="h-4 w-4" fill="currentColor" />
          </button>
        </div>
      </div>
    );
  }

  // ─────────────────────────────────────────────────────────────────────────
  // AUDIO CALL UI (FULLSCREEN)
  // ─────────────────────────────────────────────────────────────────────────
  if (activeCall?.callType === "AUDIO") {
    const allParticipants = [localParticipant, ...remoteParticipants];

    // If someone turned on camera or shared screen, show video layout seamlessly
    if (anyoneHasCamera || screenShareTrack) {
      return (
        <div className="relative flex h-[100dvh] w-full overflow-hidden bg-[#0C1317]">
          <div className="flex-1 relative h-full">
            {/* Top Navigation Header */}
            <div className="absolute left-0 top-0 z-40 flex w-full items-center justify-between p-4 md:p-6 bg-gradient-to-b from-black/70 to-transparent">
              <button 
                onClick={handleBackNavigation} 
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                title={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
                aria-label={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              
              <div className="flex flex-col items-center">
                <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-[#00A884]/20 border border-[#00A884]/30 backdrop-blur-md">
                  <span className="relative flex h-2 w-2 items-center justify-center">
                    <span className="absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75 animate-heartbeat-dot" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#25D366]" />
                  </span>
                  <span className="text-xs font-semibold text-[#25D366]">📷 Video Active · {formatDuration(duration)}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!isStandaloneWindow && popOutCallWindow && (
                  <button
                    onClick={popOutCallWindow}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#00A884] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                    title="Pop out to separate window"
                  >
                    <ExternalLink className="h-5 w-5" />
                  </button>
                )}
                {isStandaloneWindow && onReturnToMain && (
                  <button
                    onClick={onReturnToMain}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#25D366] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                    title="Return call to main window"
                  >
                    <ArrowDownLeft className="h-5 w-5 text-[#25D366]" />
                  </button>
                )}
                {!isStandaloneWindow && (
                  <button
                    onClick={() => setIsCallMinimized(true)}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                    title="Minimize Call"
                  >
                    <ChevronDown className="h-5 w-5" />
                  </button>
                )}
                <button 
                  onClick={onOpenInvite} 
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#00A884] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  title="Add People"
                >
                  <UserPlus className="h-5 w-5" />
                </button>
              </div>
            </div>

            {screenShareTrack ? (
              <div className="pt-16 sm:pt-20 pb-4 px-2 sm:px-4 md:px-6 h-full w-full">
                {renderScreenShareLayout()}
              </div>
            ) : (
              <>
                {/* Video grid */}
                <div className={cn("absolute inset-0 z-0 pt-20 pb-28 px-4", gridClass)}>
                  {tracks.map((trackRef, idx) => (
                    <ParticipantTile 
                      key={`${trackRef.participant.identity}-${trackRef.source}-${idx}`} 
                      trackRef={trackRef} 
                      groupMembers={groupMembers} 
                      isReconnecting={trackRef.participant.identity === reconnectingUserId}
                    />
                  ))}
                </div>

                <ControlDock />
              </>
            )}
          </div>
        </div>
      );
    }

    // Default Audio Call Layout
    return (
      <div className="relative flex h-[100dvh] w-full overflow-hidden bg-[#0C1317]">
        <div className="flex-1 relative flex flex-col h-full transition-all duration-300">
          
          {/* Top Header */}
          <div className="absolute left-0 top-0 z-40 flex w-full items-center justify-between p-4 md:p-6 bg-gradient-to-b from-black/60 to-transparent">
            <button
              onClick={handleBackNavigation}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
              aria-label={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
              title={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
    
            <div className="flex flex-col items-center gap-1">
              <div className="flex items-center gap-2 text-[11px] font-medium text-[#8696A0] bg-white/5 px-3 py-0.5 rounded-full border border-white/10 shadow-xs">
                <span className="relative flex h-2 w-2 items-center justify-center">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75 animate-heartbeat-dot" />
                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#25D366]" />
                </span>
                <Lock className="w-3 h-3 text-[#00A884]" />
                <span>End-to-End Encrypted</span>
              </div>
              <h2 className="text-[16px] font-semibold tracking-wide text-[#E9EDEF]">
                {isMultiParty ? (activeCall?.peerName || "CallsChat Group Call") : "CallsChat Call"}
              </h2>
              {isMultiParty && (
                <span className="text-[13px] md:text-[14px] font-semibold text-[#25D366] tracking-wider font-mono">
                  {formatDuration(duration)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {!isStandaloneWindow && popOutCallWindow && (
                <button
                  onClick={popOutCallWindow}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#00A884] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  title="Pop out to separate window"
                >
                  <ExternalLink className="h-5 w-5" />
                </button>
              )}
              {isStandaloneWindow && onReturnToMain && (
                <button
                  onClick={onReturnToMain}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#25D366] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  title="Return call to main window"
                >
                  <ArrowDownLeft className="h-5 w-5 text-[#25D366]" />
                </button>
              )}
              {!isStandaloneWindow && (
                <button
                  onClick={() => setIsCallMinimized(true)}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                  title="Minimize Call"
                >
                  <ChevronDown className="h-5 w-5" />
                </button>
              )}
              <button
                onClick={onOpenInvite}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33]/80 text-white hover:bg-[#2A3942] hover:text-[#00A884] backdrop-blur-md border border-white/10 transition-colors cursor-pointer"
                title="Add participant"
                aria-label="Invite someone to this call"
              >
                <UserPlus className="h-5 w-5" />
              </button>
            </div>
          </div>
    
          {/* Center Content (Avatar, Name, Timer) */}
          <div className="flex flex-1 flex-col items-center justify-center pt-8 px-6 pb-28">
            {!activeCall.isGroup && remoteParticipants.length <= 1 ? (
              // 1-on-1 Audio Layout
              <div className="flex flex-col items-center justify-center gap-5">
                <SafeParticipantAvatar
                  participant={remotePeer || localParticipant}
                  avatarUrl={finalSingleAvatarUrl}
                />
                <div className="flex flex-col items-center gap-2">
                  <h1 className="text-[28px] md:text-[34px] font-bold text-[#E9EDEF] tracking-tight text-center px-4">
                    {singlePeerName}
                  </h1>
                  <span className="text-[18px] md:text-[20px] font-semibold text-[#25D366] text-center">
                    {formatDuration(duration)}
                  </span>
                  {remotePeer && !remotePeer.isMicrophoneEnabled && (
                    <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-500/15 border border-red-500/30 text-red-400 text-xs font-semibold mt-1 animate-in fade-in zoom-in-95 duration-200">
                      <MicOff className="h-3.5 w-3.5" />
                      <span>{singlePeerName} is muted</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              // Group Audio Layout (Grid of Avatars)
              <div className="w-full max-w-4xl max-h-[65vh] overflow-y-auto no-scrollbar px-4 py-2 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-y-8 gap-x-6 items-center justify-items-center">
                {allParticipants.map((p, idx) => {
                  const isLocal = p.identity === localParticipant.identity;
                  let name = isLocal ? "You" : p.name || p.identity || "Unknown";
                  let pAvatar = "";
                  if (!isLocal) {
                    try {
                       const meta = JSON.parse(p.metadata || "{}");
                       pAvatar = meta.avatarUrl || "";
                       if (meta.firstName || meta.lastName) {
                         name = `${meta.firstName || ""} ${meta.lastName || ""}`.trim();
                       } else if (meta.displayName) {
                         name = meta.displayName;
                       }
                    } catch(e) {}
                  }
                  
                  if (!isLocal && (name === p.identity || name === "Unknown" || name === p.name || !pAvatar)) {
                    const contact = contacts.find(c => c.userId === p.identity);
                    const groupMember = groupMembers.find(m => m.id === p.identity);
                    
                    if (contact || groupMember) {
                      if (!name || name === p.identity || name === "Unknown" || name === p.name) {
                        name = contact?.name || groupMember?.name || name;
                      }
                      if (!pAvatar) {
                        pAvatar = contact?.avatarUrl || groupMember?.avatarUrl || pAvatar;
                      }
                    }
                  }
                  
                  const av = pAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(isLocal ? "Y" : name)}&background=00A884&color=fff&size=256`;

                  return (
                    <GroupAudioAvatar
                      key={p.identity || idx}
                      participant={p}
                      isLocal={isLocal}
                      name={name}
                      avatarUrl={av}
                    />
                  );
                })}
              </div>
            )}
          </div>
    
          {/* WhatsApp-Style Alone-in-Group-Call Countdown Banner */}
          {aloneCountdown !== null && (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-full bg-[#182229]/95 border border-amber-500/40 px-4 py-1.5 text-white text-xs font-semibold shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-200">
              <span className="relative flex h-2 w-2 items-center justify-center">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-500" />
              </span>
              <span className="text-[#E9EDEF]">
                {hadRemoteParticipantsRef.current ? "Everyone left the call" : "Waiting for others to join"} · Ending in <span className="font-mono text-amber-400 font-bold">{aloneCountdown}s</span>
              </span>
              <button
                onClick={handleEndCall}
                className="ml-1.5 px-2 py-0.5 rounded-full bg-red-500/20 hover:bg-red-500/40 text-red-400 text-[11px] font-bold transition-colors cursor-pointer"
              >
                Leave
              </button>
            </div>
          )}

          {/* WhatsApp-Style Speech-While-Muted Notification */}
          {isLocalSpeaking && !isMicrophoneEnabled && (
            <div className="absolute top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-[#EA0038]/90 px-4 py-1.5 text-white text-xs font-semibold shadow-lg backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-200 pointer-events-none">
              <MicOff className="h-3.5 w-3.5" />
              <span>Your microphone is muted</span>
            </div>
          )}

          <ControlDock />
        </div>
      </div>
    );
  }

  const isOneOnOne = !activeCall?.isGroup && tracks.length === 2;
  const localTrack = tracks.find(t => t.participant.isLocal);
  const remoteTrack = tracks.find(t => !t.participant.isLocal);

  // VIDEO CALL UI
  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#0C1317]">
      
      {/* Top Header */}
      <div className="pointer-events-none absolute left-0 top-0 z-40 flex w-full items-center justify-between p-4 md:p-5 bg-gradient-to-b from-black/60 via-black/25 to-transparent">
        <button
          onClick={handleBackNavigation}
          className="pointer-events-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#162026]/75 text-white hover:bg-white/15 backdrop-blur-xl border border-white/10 shadow-lg transition-colors cursor-pointer"
          aria-label={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
          title={isStandaloneWindow ? "Return to tab" : "Minimize to chat"}
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="pointer-events-auto flex items-center gap-2.5 rounded-full bg-[#162026]/75 px-4 py-1.5 backdrop-blur-xl border border-white/10 shadow-lg max-w-[60vw]">
          <span className="relative flex h-2 w-2 items-center justify-center shrink-0">
            <span className="absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75 animate-heartbeat-dot" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#25D366]" />
          </span>
          <h2 className="text-[13.5px] sm:text-[14.5px] font-semibold tracking-tight text-[#E9EDEF] truncate">
            {isMultiParty ? (activeCall?.peerName || "Group Video Call") : singlePeerName}
          </h2>
          <span className="text-white/25 shrink-0">·</span>
          <Lock className="h-3 w-3 text-[#00A884] shrink-0 hidden sm:block" />
          <span className="text-[12.5px] font-medium font-mono tabular-nums text-[#25D366] shrink-0">
            {formatDuration(duration)}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          {!isStandaloneWindow && popOutCallWindow && (
            <button
              onClick={popOutCallWindow}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#162026]/75 text-white hover:bg-white/15 hover:text-[#00A884] backdrop-blur-xl border border-white/10 shadow-lg transition-colors cursor-pointer"
              title="Pop out to separate window"
            >
              <ExternalLink className="h-4 w-4 sm:h-5 sm:w-5" />
            </button>
          )}
          {isStandaloneWindow && onReturnToMain && (
            <button
              onClick={onReturnToMain}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#162026]/75 text-white hover:bg-white/15 hover:text-[#25D366] backdrop-blur-xl border border-white/10 shadow-lg transition-colors cursor-pointer"
              title="Return call to main window"
            >
              <ArrowDownLeft className="h-4 w-4 sm:h-5 sm:w-5 text-[#25D366]" />
            </button>
          )}
          {!isStandaloneWindow && (
            <button
              onClick={() => setIsCallMinimized(true)}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#162026]/75 text-white hover:bg-white/15 backdrop-blur-xl border border-white/10 shadow-lg transition-colors cursor-pointer"
              title="Minimize Call"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          )}
          <button
            onClick={onOpenInvite}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-[#162026]/75 text-white hover:bg-white/15 hover:text-[#00A884] backdrop-blur-xl border border-white/10 shadow-lg transition-colors cursor-pointer"
            title="Add participant"
            aria-label="Invite someone to this call"
          >
            <UserPlus className="h-4 w-4 sm:h-5 sm:w-5" />
          </button>
        </div>
      </div>

      {/* Main Video Area */}
      <div className={cn(
        "flex-1 flex flex-col overflow-hidden",
        screenShareTrack ? "pt-16 sm:pt-20 pb-4 px-2 sm:px-4 md:px-6" : "p-2.5 sm:p-4"
      )}>
        {screenShareTrack ? (
          renderScreenShareLayout()
        ) : isOneOnOne && localTrack && remoteTrack ? (
          // 1-on-1 Picture-in-Picture Layout
          <div className="relative w-full h-full max-w-[1440px] mx-auto rounded-2xl sm:rounded-3xl overflow-hidden shadow-2xl bg-[#0E171C] ring-1 ring-white/10">
             <div className="absolute inset-0 bg-[#0B1216]">
                <ParticipantTile 
                  key={`${remoteTrack.participant.identity}-remote`} 
                  trackRef={remoteTrack} 
                  disableOverlay 
                  className="rounded-none ring-0 shadow-none border-0" 
                  isReconnecting={remoteTrack.participant.identity === reconnectingUserId}
                />
             </div>
             
             {/* PiP Local Video — elevated cleanly above the bottom ControlDock */}
             <div className="absolute bottom-24 right-3 sm:bottom-28 sm:right-5 w-28 h-36 sm:w-52 sm:h-auto sm:aspect-video md:w-60 z-30 rounded-2xl overflow-hidden shadow-[0_18px_40px_rgba(0,0,0,0.7)] ring-1 ring-white/20 bg-[#111B21] transition-all duration-300">
                <ParticipantTile key={`${localTrack.participant.identity}-local`} trackRef={localTrack} disableOverlay hideName className="shadow-none rounded-none border-0 ring-0" />
                <div className="pointer-events-none absolute bottom-2 left-2 right-2 flex items-center justify-between z-10">
                  <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10.5px] font-medium text-[#E9EDEF] backdrop-blur-md border border-white/10">
                    You
                  </span>
                  {!isMicrophoneEnabled && (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#EA0038] text-white shadow-sm">
                      <MicOff className="h-3 w-3" />
                    </span>
                  )}
                </div>
             </div>

             {/* Dock overlaying the bottom edge */}
             <ControlDock compact />
          </div>
        ) : (
          // Group Call or multi-party layout
          <div className="relative w-full h-full">
            <div className={cn("absolute inset-0 z-0 pt-16 pb-24 px-1 sm:px-2", gridClass)}>
              {tracks.map((trackRef, idx) => (
                <ParticipantTile
                  key={`${trackRef.participant.identity}-${trackRef.source}-${idx}`}
                  trackRef={trackRef}
                  isReconnecting={trackRef.participant.identity === reconnectingUserId}
                />
              ))}
            </div>
            <ControlDock compact />
          </div>
        )}
      </div>

      {/* WhatsApp-Style Alone-in-Group-Call Countdown Banner */}
      {aloneCountdown !== null && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 rounded-full bg-[#182229]/95 border border-amber-500/40 px-4 py-1.5 text-white text-xs font-semibold shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-200">
          <span className="relative flex h-2 w-2 items-center justify-center">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-amber-500" />
          </span>
          <span className="text-[#E9EDEF]">
            {hadRemoteParticipantsRef.current ? "Everyone left the call" : "Waiting for others to join"} · Ending in <span className="font-mono text-amber-400 font-bold">{aloneCountdown}s</span>
          </span>
          <button
            onClick={handleEndCall}
            className="ml-1.5 px-2 py-0.5 rounded-full bg-red-500/20 hover:bg-red-500/40 text-red-400 text-[11px] font-bold transition-colors cursor-pointer"
          >
            Leave
          </button>
        </div>
      )}

      {/* WhatsApp-Style Speech-While-Muted Notification */}
      {isLocalSpeaking && !isMicrophoneEnabled && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-full bg-[#EA0038]/90 px-4 py-1.5 text-white text-xs font-semibold shadow-lg backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-200 pointer-events-none">
          <MicOff className="h-3.5 w-3.5" />
          <span>Your microphone is muted</span>
        </div>
      )}

      {/* Local Reconnecting Overlay */}
      {isLocalReconnecting && (
        <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-black/80 backdrop-blur-md">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/20 border-t-[#00A884] mb-4" />
          <h3 className="text-xl font-bold text-white mb-2">Reconnecting...</h3>
          <p className="text-white/70 text-center max-w-[300px]">
            Please wait while we try to restore your connection.
          </p>
        </div>
      )}

      {internalSettingsOpen && (
        <DeviceSettingsModal
          open={internalSettingsOpen}
          onClose={handleCloseInternalSettings}
        />
      )}
    </div>
  );
};


// ---------------------------------------------------------------------------
// ActiveCallRoom — public export
// ---------------------------------------------------------------------------

export const ActiveCallRoom = () => {
  const {
    activeCall,
    isCallMinimized,
    setIsCallMinimized,
    isCallPoppedOut,
    returnCallToMain,
    hangupCall,
    leaveGroupCall,
    onLiveKitDisconnected,
  } = useCallContext();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [deviceSettingsOpen, setDeviceSettingsOpen] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);

  const handleOpenInvite = useCallback(() => setInviteOpen(true), []);
  const handleCloseInvite = useCallback(() => setInviteOpen(false), []);
  const handleOpenDeviceSettings = useCallback(() => setDeviceSettingsOpen(true), []);
  const handleCloseDeviceSettings = useCallback(() => setDeviceSettingsOpen(false), []);

  // Draggable floating PiP positioning state
  const [pipPosition, setPipPosition] = useState<{ x: number; y: number } | null>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{ startX: number; startY: number; initX: number; initY: number }>({
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0,
  });
  const containerRef = useRef<HTMLDivElement | null>(null);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!isCallMinimized) return;
    if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).closest("a")) return;

    const currentEl = containerRef.current;
    if (!currentEl) return;
    const rect = currentEl.getBoundingClientRect();

    isDraggingRef.current = false;
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: rect.left,
      initY: rect.top,
    };

    const handlePointerMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - dragStartRef.current.startX;
      const dy = moveEv.clientY - dragStartRef.current.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
        isDraggingRef.current = true;
      }
      const cardW = rect.width || 340;
      const cardH = rect.height || 180;
      const maxX = Math.max(16, window.innerWidth - cardW - 16);
      const maxY = Math.max(16, window.innerHeight - cardH - 16);
      const newX = Math.min(Math.max(16, dragStartRef.current.initX + dx), maxX);
      const newY = Math.min(Math.max(16, dragStartRef.current.initY + dy), maxY);
      setPipPosition({ x: newX, y: newY });
    };

    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      setTimeout(() => {
        isDraggingRef.current = false;
      }, 50);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  };

  // Draggable popped-out standby capsule positioning state
  const [capsulePosition, setCapsulePosition] = useState<{ x: number; y: number } | null>(null);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const capsuleDragStartRef = useRef<{ startX: number; startY: number; initX: number; initY: number }>({
    startX: 0,
    startY: 0,
    initX: 0,
    initY: 0,
  });

  useEffect(() => {
    if (!isCallPoppedOut) {
      setCapsulePosition(null);
    }
  }, [isCallPoppedOut]);

  const handleCapsulePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button") || (e.target as HTMLElement).closest("a")) return;

    const currentEl = capsuleRef.current;
    if (!currentEl) return;
    const rect = currentEl.getBoundingClientRect();

    capsuleDragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initX: rect.left,
      initY: rect.top,
    };

    const handlePointerMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - capsuleDragStartRef.current.startX;
      const dy = moveEv.clientY - capsuleDragStartRef.current.startY;
      const cardW = rect.width || 380;
      const cardH = rect.height || 56;
      const maxX = Math.max(12, window.innerWidth - cardW - 12);
      const maxY = Math.max(12, window.innerHeight - cardH - 12);
      const newX = Math.min(Math.max(12, capsuleDragStartRef.current.initX + dx), maxX);
      const newY = Math.min(Math.max(12, capsuleDragStartRef.current.initY + dy), maxY);
      setCapsulePosition({ x: newX, y: newY });
    };

    const handlePointerUp = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
  };

  if (!activeCall) return null;

  // When call is popped out to a separate window, show authentic WhatsApp Web sleek top calling capsule (draggable)
  if (isCallPoppedOut) {
    const displayName = activeCall.isGroup ? "Group Call" : (activeCall.peerName || "In call");
    const avatarUrl = activeCall.peerAvatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(displayName)}&background=00A884&color=fff&size=80`;

    return (
      <div 
        ref={capsuleRef}
        onPointerDown={handleCapsulePointerDown}
        style={
          capsulePosition
            ? { left: `${capsulePosition.x}px`, top: `${capsulePosition.y}px`, transform: "none" }
            : { top: "16px", left: "50%", transform: "translateX(-50%)" }
        }
        className="fixed z-[100] max-w-lg w-[94vw] sm:w-auto animate-in fade-in slide-in-from-top-4 duration-300 pointer-events-auto select-none touch-none cursor-grab active:cursor-grabbing"
      >
        <div className="flex items-center justify-between gap-3 sm:gap-5 bg-[#111B21]/95 backdrop-blur-2xl border border-white/15 px-4 py-2 sm:px-5 sm:py-2.5 rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.8),0_0_20px_rgba(0,168,132,0.15)] hover:border-white/25 transition-colors">
          {/* Avatar & Pulsing Indicator */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="relative shrink-0">
              <img
                src={getOptimizedImageUrl(avatarUrl, 40, 40)}
                alt={displayName}
                className="h-9 w-9 rounded-full object-cover border-2 border-[#00A884] bg-[#202C33]"
              />
              <span className="absolute bottom-0 right-0 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#25D366] opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#25D366] border-2 border-[#111B21]" />
              </span>
            </div>

            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-[13px] font-semibold text-[#E9EDEF] truncate max-w-[140px] sm:max-w-[180px]">
                  {displayName}
                </span>
                <span className="text-[10px] font-medium text-[#00A884] bg-[#00A884]/15 px-2 py-0.5 rounded-full border border-[#00A884]/30 shrink-0">
                  {activeCall.callType.toLowerCase()}
                </span>
              </div>
              <span className="text-[11px] text-[#8696A0] truncate">
                Active in separate window · drag to move
              </span>
            </div>
          </div>

          {/* Quick Actions */}
          <div className="flex items-center gap-2 shrink-0 pl-2 border-l border-white/10">
            <button
              onClick={returnCallToMain}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#00A884] hover:bg-[#02906f] text-white text-xs font-semibold transition-all duration-200 shadow-[0_0_12px_rgba(0,168,132,0.35)] cursor-pointer active:scale-95"
              title="Bring call back to this tab"
            >
              <ArrowDownLeft className="h-3.5 w-3.5 text-white" />
              <span className="hidden sm:inline">Return to tab</span>
              <span className="sm:hidden">Return</span>
            </button>
            <button
              onClick={() => {
                if (activeCall.isGroup && leaveGroupCall) {
                  leaveGroupCall(activeCall.callId);
                } else {
                  hangupCall(activeCall.callId);
                }
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EA0038] hover:bg-[#d00030] text-white transition-all duration-200 shadow-[0_0_12px_rgba(234,0,56,0.35)] cursor-pointer active:scale-95"
              title="End Call"
            >
              <PhoneOff className="h-4 w-4" fill="currentColor" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div 
      ref={containerRef}
      onPointerDown={handlePointerDown}
      style={
        isCallMinimized
          ? pipPosition
            ? { left: `${pipPosition.x}px`, top: `${pipPosition.y}px`, right: "auto", bottom: "auto" }
            : { top: "76px", right: "24px" }
          : undefined
      }
      className={cn(
        "z-[100] transition-shadow duration-300 pointer-events-auto",
        isCallMinimized
          ? "fixed cursor-grab active:cursor-grabbing select-none touch-none animate-in slide-in-from-top-4 duration-200 shadow-2xl"
          : "fixed inset-0 flex items-center justify-center bg-black overflow-hidden shadow-2xl animate-in fade-in zoom-in-95 duration-200"
      )}
    >
      <div className={cn(
        "relative",
        isCallMinimized ? "w-auto h-auto" : "w-full h-full"
      )}>
        <LiveKitRoom
          key={activeCall.token}
          video={activeCall.callType === "VIDEO"}
          audio={true}
          token={activeCall.token}
          serverUrl={resolveLivekitUrl(activeCall.serverUrl)}
          connect={true}
          onError={(error) => {
            console.warn("[LiveKit] Room connection notice:", error);
          }}
          onDisconnected={onLiveKitDisconnected}
          className={cn(isCallMinimized ? "w-auto h-auto" : "w-full h-full")}
        >
          <CustomCallLayout 
             inviteOpen={inviteOpen} 
             onOpenInvite={handleOpenInvite} 
             onCloseInvite={handleCloseInvite}
             deviceSettingsOpen={deviceSettingsOpen}
             onOpenDeviceSettings={handleOpenDeviceSettings}
             onCloseDeviceSettings={handleCloseDeviceSettings}
             isSpeakerMuted={isSpeakerMuted}
             setIsSpeakerMuted={setIsSpeakerMuted}
             isDraggingRef={isDraggingRef}
          />

          <RoomAudioRenderer muted={isSpeakerMuted} />

          {inviteOpen && (
            <InviteParticipantModal
              open={inviteOpen}
              onClose={handleCloseInvite}
              roomId={activeCall.roomName}
              callType={activeCall.callType}
            />
          )}

          {deviceSettingsOpen && (
            <DeviceSettingsModal
              open={deviceSettingsOpen}
              onClose={handleCloseDeviceSettings}
            />
          )}
        </LiveKitRoom>
      </div>
    </div>
  );
};

