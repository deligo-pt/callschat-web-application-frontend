"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Check, Image as ImageIcon, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { DefaultAvatarPreset, UserService } from "@/services/user.service";
import { getOptimizedImageUrl } from "@/utils/image";

let cachedDefaultAvatars: DefaultAvatarPreset[] | null = null;

export interface AvatarPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Currently persisted avatar key (e.g. "avatars/presets/default-avatar-03.jpeg") */
  currentAvatarKey?: string | null;
  /** Locally selected preset ID (used during onboarding before saving) */
  selectedPresetId?: string | null;
  /** Called when the user selects one of the 8 preset avatars */
  onSelectPreset: (preset: DefaultAvatarPreset) => void | Promise<void>;
  /** Called when the user chooses to upload a photo from file/gallery */
  onGalleryClick: () => void;
  /** Optional camera capture handler (shown when provided) */
  onCameraClick?: () => void;
  /** Disables interactions and shows a saving indicator on the chosen preset */
  isSaving?: boolean;
  title?: string;
}

export function AvatarPickerModal({
  isOpen,
  onClose,
  currentAvatarKey,
  selectedPresetId,
  onSelectPreset,
  onGalleryClick,
  onCameraClick,
  isSaving = false,
  title = "Choose Profile Avatar",
}: AvatarPickerModalProps) {
  const [presets, setPresets] = React.useState<DefaultAvatarPreset[]>(cachedDefaultAvatars ?? []);
  const [isLoading, setIsLoading] = React.useState<boolean>(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [pendingPresetId, setPendingPresetId] = React.useState<string | null>(null);

  const loadPresets = React.useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && cachedDefaultAvatars && cachedDefaultAvatars.length > 0) {
      setPresets(cachedDefaultAvatars);
      setLoadError(null);
      return;
    }

    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await UserService.getDefaultAvatars();
      if (res?.success && Array.isArray(res.data)) {
        cachedDefaultAvatars = res.data;
        setPresets(res.data);
      } else {
        setLoadError("Could not load preset avatars.");
      }
    } catch {
      setLoadError("Could not load preset avatars. Please try again.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (isOpen) {
      void loadPresets();
    } else {
      setPendingPresetId(null);
    }
  }, [isOpen, loadPresets]);

  React.useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSaving) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, isSaving, onClose]);

  const handlePresetClick = async (preset: DefaultAvatarPreset) => {
    if (isSaving) return;
    setPendingPresetId(preset.id);
    try {
      await onSelectPreset(preset);
    } finally {
      setPendingPresetId(null);
    }
  };

  const isPresetActive = (preset: DefaultAvatarPreset): boolean => {
    if (selectedPresetId) {
      return selectedPresetId === preset.id;
    }
    if (currentAvatarKey) {
      return currentAvatarKey.trim().toLowerCase() === preset.key.toLowerCase();
    }
    return false;
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => {
              if (!isSaving) onClose();
            }}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          />

          {/* Modal Dialog */}
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className="relative z-10 w-full max-w-md rounded-2xl border border-slate-100 dark:border-[#222D34] bg-white dark:bg-[#111B21] p-6 shadow-2xl"
          >
            {/* Header */}
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 dark:border-[#222D34] pb-3.5">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4.5 w-4.5 text-[#2563EB] dark:text-[#00A884]" />
                <h3 className="text-base font-bold text-slate-800 dark:text-[#E9EDEF]">{title}</h3>
              </div>
              <button
                type="button"
                disabled={isSaving}
                onClick={onClose}
                aria-label="Close avatar picker"
                className="rounded-full p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-[#202C33] dark:hover:text-[#E9EDEF] transition-colors disabled:opacity-50 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Preset Avatars Grid */}
            <div className="mb-5">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#8696A0]">
                  Default Avatars
                </span>
                <span className="text-[11px] font-medium text-slate-400 dark:text-[#8696A0]">
                  Tap to select
                </span>
              </div>

              {isLoading ? (
                <div className="grid grid-cols-4 gap-3">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div
                      key={idx}
                      className="aspect-square w-full animate-pulse rounded-full bg-slate-200 dark:bg-[#202C33]"
                    />
                  ))}
                </div>
              ) : loadError ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-[#222D34] bg-slate-50 dark:bg-[#182229] py-6 px-4 text-center">
                  <p className="text-xs font-medium text-slate-500 dark:text-[#8696A0] mb-2.5">
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadPresets(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2563EB] dark:bg-[#00A884] px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-3">
                  {presets.map((preset) => {
                    const active = isPresetActive(preset);
                    const isThisPending = isSaving && pendingPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={isSaving}
                        onClick={() => void handlePresetClick(preset)}
                        title={preset.isPrimary ? `${preset.label} (Default)` : preset.label}
                        className={cn(
                          "group relative aspect-square w-full overflow-hidden rounded-full border-2 transition-all focus:outline-none cursor-pointer disabled:cursor-wait",
                          active
                            ? "border-[#2563EB] dark:border-[#00A884] ring-2 ring-[#2563EB]/30 dark:ring-[#00A884]/30 scale-[1.03]"
                            : "border-slate-200 dark:border-[#2A3942] hover:border-[#2563EB]/60 dark:hover:border-[#00A884]/60 hover:scale-105"
                        )}
                      >
                        <img
                          src={getOptimizedImageUrl(preset.url)}
                          alt={preset.label}
                          className="h-full w-full object-cover"
                        />

                        {isThisPending && (
                          <div className="absolute inset-0 flex items-center justify-center bg-black/45">
                            <Loader2 className="h-5 w-5 animate-spin text-white" />
                          </div>
                        )}

                        {active && !isThisPending && (
                          <div className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#2563EB] dark:bg-[#00A884] text-white shadow-sm ring-2 ring-white dark:ring-[#111B21]">
                            <Check className="h-3 w-3" strokeWidth={3} />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Divider */}
            <div className="relative my-4 flex items-center">
              <div className="flex-grow border-t border-slate-200 dark:border-[#222D34]" />
              <span className="mx-3 shrink-0 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-[#8696A0]">
                Or upload your own
              </span>
              <div className="flex-grow border-t border-slate-200 dark:border-[#222D34]" />
            </div>

            {/* Custom Photo Upload Actions */}
            <div className="space-y-2.5">
              {onCameraClick && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={onCameraClick}
                  className="flex w-full items-center gap-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#182229] p-3.5 transition-colors hover:border-blue-500/40 hover:bg-blue-50/50 dark:hover:border-[#00A884]/50 dark:hover:bg-[#202C33] disabled:opacity-50 cursor-pointer"
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 dark:bg-[#00A884]/15 text-[#2563EB] dark:text-[#00A884]">
                    <Camera className="h-4.5 w-4.5" />
                  </div>
                  <div className="text-left">
                    <span className="block text-sm font-bold text-slate-800 dark:text-[#E9EDEF]">
                      Take Photo
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-[#8696A0]">
                      Use device camera
                    </span>
                  </div>
                </button>
              )}

              <button
                type="button"
                disabled={isSaving}
                onClick={onGalleryClick}
                className="flex w-full items-center gap-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#182229] p-3.5 transition-colors hover:border-blue-500/40 hover:bg-blue-50/50 dark:hover:border-[#00A884]/50 dark:hover:bg-[#202C33] disabled:opacity-50 cursor-pointer"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/10 dark:bg-[#00A884]/15 text-indigo-600 dark:text-[#00A884]">
                  <ImageIcon className="h-4.5 w-4.5" />
                </div>
                <div className="text-left">
                  <span className="block text-sm font-bold text-slate-800 dark:text-[#E9EDEF]">
                    Choose from File / Gallery
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-[#8696A0]">
                    Upload your own image (JPEG, PNG, WebP)
                  </span>
                </div>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
