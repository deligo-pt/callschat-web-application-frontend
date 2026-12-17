"use client";

import React from "react";
import { TrackReferenceOrPlaceholder, VideoTrack, useIsSpeaking, useConnectionQualityIndicator } from "@livekit/components-react";
import { Track, ConnectionQuality } from "livekit-client";
import { Mic, MicOff, Monitor, VideoOff, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { useContacts } from "@/hooks/useContacts";
import { getOptimizedImageUrl } from "@/utils/image";

interface ParticipantTileProps {
  trackRef: TrackReferenceOrPlaceholder;
  disableOverlay?: boolean;
  hideName?: boolean;
  className?: string;
  groupMembers?: any[];
  isReconnecting?: boolean;
  fitMode?: "contain" | "cover";
  onAspectRatioChange?: (isPortrait: boolean) => void;
}

export function ParticipantTile({ 
  trackRef, 
  disableOverlay, 
  hideName, 
  className, 
  groupMembers = [], 
  isReconnecting,
  fitMode,
  onAspectRatioChange,
}: ParticipantTileProps) {
  const { participant } = trackRef;
  const isSpeaking = useIsSpeaking(participant);
  const { quality } = useConnectionQualityIndicator({ participant });
  const { contacts } = useContacts();

  React.useEffect(() => {
    if (!onAspectRatioChange) return;

    const checkDimensions = () => {
      const dimensions = (trackRef.publication?.track as any)?.dimensions;
      if (dimensions?.width && dimensions?.height) {
        onAspectRatioChange(dimensions.height > dimensions.width);
      }
    };

    checkDimensions();
    const interval = setInterval(checkDimensions, 1200);
    return () => clearInterval(interval);
  }, [trackRef, onAspectRatioChange]);

  const isScreenShare = trackRef.source === Track.Source.ScreenShare;
  const isVideoOn = (participant.isCameraEnabled && trackRef.source === Track.Source.Camera) || isScreenShare;
  const isMicrophoneEnabled = participant.isMicrophoneEnabled;
  let name = participant.name || participant.identity || "Unknown";
  let avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=00A884&color=fff&size=256`;
  
  if (!participant.isLocal) {
    try {
      const meta = JSON.parse(participant.metadata || "{}");
      if (meta.firstName || meta.lastName) {
        name = `${meta.firstName || ""} ${meta.lastName || ""}`.trim();
      } else if (meta.displayName) {
        name = meta.displayName;
      }
      if (meta.avatarUrl) {
        avatarUrl = meta.avatarUrl;
      }
    } catch(e) {}
    
    // Fallback to contacts lookup
    if (name === participant.identity || name === "Unknown" || name === participant.name || !avatarUrl.includes("ui-avatars.com") === false) {
      const contact = contacts.find(c => c.userId === participant.identity);
      const groupMember = groupMembers.find(m => m.id === participant.identity);

      if (contact || groupMember) {
        if (!name || name === participant.identity || name === "Unknown" || name === participant.name) {
          name = contact?.name || groupMember?.name || name;
        }
        // Update avatar fallback string
        if (contact?.avatarUrl && avatarUrl.includes("ui-avatars.com")) {
          avatarUrl = contact.avatarUrl;
        } else if (groupMember?.avatarUrl && avatarUrl.includes("ui-avatars.com")) {
          avatarUrl = groupMember.avatarUrl;
        } else if (!avatarUrl.includes("ui-avatars.com")) {
           // keep current avatar
        } else {
          avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=00A884&color=fff&size=256`;
        }
      } else {
         avatarUrl = `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=00A884&color=fff&size=256`;
      }
    }
  }

  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "?";

  return (
    <div
      className={cn(
        "relative flex h-full w-full flex-col overflow-hidden rounded-2xl bg-[#111B21] shadow-xl transition-all duration-300 border border-white/10",
        isSpeaking && !isScreenShare ? "ring-2 ring-[#25D366] shadow-[0_0_24px_rgba(37,211,102,0.35)]" : "ring-1 ring-white/5",
        className
      )}
    >
      {/* Video or Fallback Avatar */}
      {isVideoOn ? (
        <VideoTrack
          trackRef={trackRef as any}
          className={cn(
            "h-full w-full",
            fitMode
              ? (fitMode === "contain" ? "object-contain bg-black" : "object-cover")
              : (isScreenShare ? "object-contain bg-black" : "object-cover"),
            participant.isLocal && !isScreenShare && "scale-x-[-1]"
          )}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-[radial-gradient(circle_at_center,rgba(0,168,132,0.14)_0%,#111B21_58%,#0B1216_100%)] px-4">
          <div className="relative">
            {isSpeaking && (
              <>
                <div className="absolute -inset-6 rounded-full border border-[#25D366]/40 animate-heartbeat-ring-1 pointer-events-none" />
                <div className="absolute -inset-10 rounded-full border border-[#25D366]/20 animate-heartbeat-ring-2 pointer-events-none" />
                <div className="absolute -inset-2 rounded-full bg-radial from-[#25D366]/40 to-transparent blur-md animate-call-heartbeat-fast pointer-events-none" />
              </>
            )}
            <div
              className={cn(
                "relative flex h-24 w-24 md:h-32 md:w-32 items-center justify-center overflow-hidden rounded-full border-[3px] transition-all duration-300 shadow-2xl bg-gradient-to-br from-[#1F343D] to-[#111B21]",
                isSpeaking
                  ? "border-[#25D366] shadow-[0_0_32px_rgba(37,211,102,0.45)] animate-heartbeat-speaking"
                  : "border-[#00A884]/80 shadow-[0_0_24px_rgba(0,168,132,0.2)]"
              )}
            >
              <span className="text-2xl md:text-3xl font-semibold tracking-wide text-[#E9EDEF] select-none">
                {initials}
              </span>
              <img
                src={getOptimizedImageUrl(avatarUrl)}
                alt={name}
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                }}
                className="absolute inset-0 h-full w-full object-cover"
              />
            </div>
            {!isMicrophoneEnabled && (
              <div className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-[#EA0038] text-white shadow-lg ring-2 ring-[#0C1317]">
                <MicOff className="h-4 w-4" />
              </div>
            )}
          </div>

          {!hideName && (
            <div className="flex flex-col items-center gap-1.5 text-center">
              <span className="text-base md:text-lg font-semibold text-[#E9EDEF] tracking-tight max-w-[240px] truncate">
                {name}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] border border-white/10 px-2.5 py-0.5 text-[11px] font-medium text-[#9BA8B0] backdrop-blur-md">
                <VideoOff className="h-3 w-3 shrink-0" />
                <span>{!isMicrophoneEnabled ? "Camera off · Muted" : "Camera off"}</span>
              </span>
            </div>
          )}
        </div>
      )}

      {/* Reconnecting Overlay (WhatsApp-style) */}
      {isReconnecting && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/70 backdrop-blur-[3px]">
          <div className="h-8 w-8 animate-spin rounded-full border-3 border-white/20 border-t-[#00A884] mb-3" />
          <span className="text-sm font-semibold text-[#E9EDEF] tracking-wide">
            Reconnecting...
          </span>
        </div>
      )}

      {/* Status Overlays */}
      {!disableOverlay && (
        <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between pointer-events-none z-10">
          {/* Name Tag & Quality Indicator */}
          <div className="flex items-center gap-1.5">
            {!hideName && (
              <div className="flex items-center gap-2 rounded-full bg-black/55 px-3 py-1 backdrop-blur-xl border border-white/10 shadow-xs">
                {isScreenShare && <Monitor className="h-3.5 w-3.5 text-[#00A884]" />}
                <span className="text-[12.5px] font-medium text-[#E9EDEF] truncate max-w-[120px] md:max-w-[200px]">
                  {isScreenShare
                    ? (participant.isLocal ? "Your Screen" : `${name}'s Screen`)
                    : `${name} ${participant.isLocal ? "(You)" : ""}`}
                </span>
              </div>
            )}

            {/* Poor Network Warning Badge */}
            {(quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost) && (
              <div className="flex items-center gap-1 rounded-full bg-amber-500/25 px-2 py-1 backdrop-blur-md border border-amber-500/40 text-amber-300 shadow-xs" title="Unstable network connection">
                <WifiOff className="h-3 w-3" />
                <span className="text-[10px] font-semibold hidden sm:inline">Poor network</span>
              </div>
            )}
          </div>

          {/* Mic Indicator */}
          <div className={cn(
            "flex h-7 w-7 items-center justify-center rounded-full backdrop-blur-md shadow-xs border border-white/10",
            isMicrophoneEnabled ? "bg-black/60 text-[#25D366]" : "bg-[#EA0038] text-white"
          )}>
            {isMicrophoneEnabled ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          </div>
        </div>
      )}
    </div>
  );
}

