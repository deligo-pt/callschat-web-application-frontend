import React, { useRef, useState, useEffect, useCallback } from "react";
import { Send, Paperclip, Camera, Mic, X, Loader2, Image as ImageIcon, Smile, Video, FileText, Trash2, AlertCircle, RotateCw } from "lucide-react";
import { useMediaCapture } from "@/hooks/useMediaCapture";
import { cn } from "@/lib/utils";
import { useQuickReply, QuickReplyDropdown } from "@/components/business/QuickReplyMenu";
import { getOptimizedImageUrl } from "@/utils/image";
import dynamic from "next/dynamic";
import { toast } from "sonner";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

interface ChatInputProps {
  onSend: (text: string, file: File | null) => void;
  isReady: boolean;
  isUploading: boolean;
  onTyping?: () => void;
  replyingTo?: {
    id: string;
    senderName?: string;
    text: string;
    mediaType?: string | null;
    mediaUrl?: string | null;
  } | null;
  onCancelReply?: () => void;
  onMediaSelect?: (file: File, initialCaption?: string) => void;
}

export function ChatInput({ onSend, isReady, isUploading, onTyping, replyingTo, onCancelReply, onMediaSelect }: ChatInputProps) {
  const [inputText, setInputText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const emojiPickerRef = useRef<HTMLDivElement>(null);
  const resizeRafRef = useRef<number | null>(null);
  const lastHeightRef = useRef<string>("");

  const scheduleTextareaResize = useCallback(() => {
    if (typeof window === "undefined") return;
    if (resizeRafRef.current !== null) {
      cancelAnimationFrame(resizeRafRef.current);
    }
    resizeRafRef.current = requestAnimationFrame(() => {
      resizeRafRef.current = null;
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = "auto";
      const nextHeight = `${Math.min(el.scrollHeight, 120)}px`;
      if (lastHeightRef.current !== nextHeight) {
        lastHeightRef.current = nextHeight;
      }
      el.style.height = nextHeight;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (resizeRafRef.current !== null) {
        cancelAnimationFrame(resizeRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (replyingTo && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [replyingTo]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      // Don't close if clicking the emoji toggle button itself
      const target = event.target as Element;
      if (target.closest('.emoji-toggle-btn')) return;
      
      if (emojiPickerRef.current && !emojiPickerRef.current.contains(target)) {
        setShowEmojiPicker(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const {
    isRecording,
    isRequestingMic,
    recordingDuration,
    micError,
    clearMicError,
    startRecording,
    stopRecording,
    cancelRecording,
    isCameraOpen,
    videoRef,
    startCamera,
    stopCamera,
    capturePhoto,
  } = useMediaCapture();

  const [isSubmittingVoice, setIsSubmittingVoice] = useState(false);

  const handleSend = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isReady || isUploading) return;
    if (!inputText.trim() && !selectedFile) return;

    onSend(inputText, selectedFile);
    setInputText("");
    setSelectedFile(null);
    if (resizeRafRef.current !== null) {
      cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
    lastHeightRef.current = "";
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const quickReply = useQuickReply({
    text: inputText,
    onTextChange: setInputText,
  });

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && replyingTo) {
      e.preventDefault();
      onCancelReply?.();
      return;
    }
    if (quickReply.handleKeyDown(e)) {
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB max limit

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > MAX_FILE_SIZE_BYTES) {
        toast.error("File size exceeds the 25MB maximum limit.");
        if (galleryInputRef.current) galleryInputRef.current.value = "";
        if (docInputRef.current) docInputRef.current.value = "";
        return;
      }
      if (onMediaSelect) {
        const captionToSend = inputText;
        setInputText("");
        onMediaSelect(file, captionToSend);
      } else {
        setSelectedFile(file);
      }
    }
    // Reset both inputs so the same file can be selected again if needed
    if (galleryInputRef.current) galleryInputRef.current.value = "";
    if (docInputRef.current) docInputRef.current.value = "";
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          if (file.size > MAX_FILE_SIZE_BYTES) {
            toast.error("File size exceeds the 25MB maximum limit.");
            return;
          }
          if (onMediaSelect) {
            const captionToSend = inputText;
            setInputText("");
            onMediaSelect(file, captionToSend);
          } else {
            setSelectedFile(file);
          }
          return;
        }
      }
    }
  };

  const handleStartRecording = async () => {
    try {
      await startRecording();
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string"
          ? (err as { message: string }).message
          : "Could not access microphone.";
      console.warn("Failed to start voice recording:", msg);
      toast.error(msg);
    }
  };

  const handleSendVoiceRecording = async () => {
    if (!isRecording || isSubmittingVoice) return;
    try {
      setIsSubmittingVoice(true);
      const audioFile = await stopRecording();
      if (audioFile && audioFile.size > 0) {
        onSend("", audioFile);
      } else {
        toast.info("Recording was too short. Please try again.");
      }
    } catch (err) {
      console.error("Failed to stop and send recording:", err);
      toast.error("Failed to send voice recording.");
    } finally {
      setIsSubmittingVoice(false);
    }
  };

  const handleCancelRecording = () => {
    cancelRecording();
  };

  const handleCapturePhoto = () => {
    const photoFile = capturePhoto();
    if (photoFile) {
      setSelectedFile(photoFile);
    }
  };

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  return (
    <div className="bg-[#F0F2F5] dark:bg-[#202C33] px-3.5 py-2.5 shrink-0 relative border-t border-[#E2E8F0] dark:border-[#222D34]">
      {/* Emoji Picker Modal */}
      {showEmojiPicker && (
        <div ref={emojiPickerRef} className="absolute bottom-full left-4 mb-2 z-50 shadow-2xl rounded-2xl overflow-hidden border border-black/10 dark:border-white/10 animate-in fade-in zoom-in-95 duration-100">
          <EmojiPicker
            onEmojiClick={(emojiData) => {
              setInputText((prev) => prev + emojiData.emoji);
            }}
          />
        </div>
      )}

      {/* Camera Modal */}
      {isCameraOpen && (
        <div className="absolute bottom-full left-4 mb-2 bg-black rounded-2xl overflow-hidden shadow-2xl z-50 border border-gray-800 animate-in fade-in zoom-in-95 duration-150">
          <div className="flex justify-between items-center px-4 py-2.5 bg-gray-900 text-white">
            <span className="text-sm font-semibold">Take Photo</span>
            <button onClick={stopCamera} className="hover:text-red-500 transition-colors">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="relative">
            <video ref={videoRef} autoPlay playsInline muted className="w-[320px] h-[240px] object-cover" />
            <button
              onClick={handleCapturePhoto}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 w-12 h-12 rounded-full bg-white border-4 border-gray-300 hover:scale-105 transition-transform shadow-lg"
            />
          </div>
        </div>
      )}

      {/* Inline Microphone Permission / Error Guidance Banner */}
      {micError && !isRecording && (
        <div
          role="alert"
          className="mb-2.5 flex items-start justify-between gap-3 rounded-2xl border border-amber-300/70 dark:border-amber-700/50 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-2.5 text-left shadow-2xs"
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertCircle className="h-4.5 w-4.5 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
            <div className="flex flex-col min-w-0 flex-1 gap-1">
              <span className="text-[13px] font-semibold text-amber-950 dark:text-amber-100 leading-snug">
                {micError.title}
              </span>
              <span className="text-[12px] text-amber-900/90 dark:text-amber-200/90 leading-snug">
                {micError.message}
              </span>
              {micError.steps.length > 0 && (
                <ol className="mt-0.5 list-decimal pl-4 space-y-0.5 text-[11.5px] text-amber-900/80 dark:text-amber-200/80">
                  {micError.steps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleStartRecording}
              disabled={isRequestingMic}
              className="inline-flex items-center gap-1 rounded-full bg-[#00A884] hover:bg-[#008069] px-3 py-1 text-xs font-semibold text-white transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RotateCw className="h-3 w-3" />
              <span>Try Again</span>
            </button>
            <button
              type="button"
              onClick={clearMicError}
              aria-label="Dismiss microphone notice"
              className="p-1 rounded-full text-amber-800/70 hover:text-amber-950 dark:text-amber-300/70 dark:hover:text-amber-100 hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* WhatsApp-style Quoted Reply Preview Bar */}
      {replyingTo && (
        <div className="mb-2 flex items-center justify-between rounded-2xl border border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#182229] p-2.5 shadow-xs transition-all animate-in slide-in-from-bottom-2 duration-150">
          {/* Left Vertical WhatsApp Green Accent Bar + Content */}
          <div className="flex items-center gap-3 overflow-hidden min-w-0 flex-1 pl-0.5">
            <div className="h-9 w-1 shrink-0 rounded-full bg-[#00A884] dark:bg-[#25D366]" />
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-[13px] font-bold tracking-tight text-[#008069] dark:text-[#25D366] truncate">
                {replyingTo.senderName || "Replying to message"}
              </span>
              <div className="flex items-center gap-1.5 text-[12.5px] text-[#54656F] dark:text-[#8696A0] truncate">
                {replyingTo.mediaType === "image" && <Camera className="h-3.5 w-3.5 shrink-0 text-[#00A884] dark:text-[#25D366]" />}
                {replyingTo.mediaType === "video" && <Video className="h-3.5 w-3.5 shrink-0 text-[#00A884] dark:text-[#25D366]" />}
                {replyingTo.mediaType === "audio" && <Mic className="h-3.5 w-3.5 shrink-0 text-[#00A884] dark:text-[#25D366]" />}
                {replyingTo.mediaType === "document" && <FileText className="h-3.5 w-3.5 shrink-0 text-[#00A884] dark:text-[#25D366]" />}
                <span className="truncate">
                  {replyingTo.text ||
                    (replyingTo.mediaType
                      ? replyingTo.mediaType === "image"
                        ? "Photo"
                        : replyingTo.mediaType === "video"
                        ? "Video"
                        : replyingTo.mediaType === "audio"
                        ? "Voice message"
                        : "Document"
                      : "")}
                </span>
              </div>
            </div>
          </div>

          {/* Right Thumbnail Preview (if media exists) & Dismiss Button */}
          <div className="flex items-center gap-2 shrink-0 ml-2">
            {replyingTo.mediaUrl && replyingTo.mediaType?.startsWith("image") && (
              <img
                src={getOptimizedImageUrl(replyingTo.mediaUrl, 40, 40)}
                alt="Reply preview"
                className="h-10 w-10 rounded-lg object-cover ring-1 ring-black/5"
              />
            )}
            <button
              type="button"
              onClick={onCancelReply}
              className="flex h-7 w-7 items-center justify-center rounded-full text-[#54656F] transition-colors hover:bg-black/10 hover:text-[#111B21] dark:text-[#8696A0] dark:hover:bg-white/10 dark:hover:text-white"
              title="Cancel reply (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* File Preview */}
      {selectedFile && (
        <div className="mb-2.5 flex items-center bg-white dark:bg-[#182229] rounded-xl p-2 shadow-xs border border-gray-200 dark:border-[#2A3942] max-w-sm">
          <div className="flex-1 flex items-center gap-3 overflow-hidden">
            <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-950/40 rounded-lg flex items-center justify-center shrink-0">
              {selectedFile.type.startsWith("image/") ? (
                <ImageIcon className="w-5 h-5 text-[#00A884]" />
              ) : selectedFile.type.startsWith("video/") ? (
                <Video className="w-5 h-5 text-[#00A884]" />
              ) : selectedFile.type.startsWith("audio/") ? (
                <Mic className="w-5 h-5 text-[#00A884]" />
              ) : (
                <FileText className="w-5 h-5 text-[#00A884]" />
              )}
            </div>
            <div className="flex flex-col truncate">
              <span className="text-sm font-medium text-[#111B21] dark:text-[#E9EDEF] truncate">
                {selectedFile.name}
              </span>
              <span className="text-xs text-[#667781] dark:text-[#8696A0]">
                {(selectedFile.size / 1024 / 1024).toFixed(2)} MB
              </span>
            </div>
          </div>
          <button
            onClick={() => setSelectedFile(null)}
            className="w-7 h-7 flex items-center justify-center text-[#8696A0] hover:text-red-500 rounded-full hover:bg-gray-100 dark:hover:bg-white/10 transition-colors ml-2"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <form onSubmit={handleSend} className="flex items-center gap-2 min-w-0">
        {/* Hidden File Inputs */}
        <input
          type="file"
          ref={galleryInputRef}
          className="hidden"
          onChange={handleFileChange}
          accept="image/*,video/*"
        />
        <input
          type="file"
          ref={docInputRef}
          className="hidden"
          onChange={handleFileChange}
          accept=".pdf,.doc,.docx,.txt,.csv,.xls,.xlsx,.eml,.msg,*/*"
        />

        {/* Attachment Buttons or Discard Recording Button */}
        {isRecording ? (
          <button
            type="button"
            onClick={handleCancelRecording}
            className="flex h-10 w-10 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-red-500 dark:hover:text-red-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
            title="Discard recording"
            aria-label="Discard recording"
          >
            <Trash2 className="h-5 w-5" strokeWidth={1.75} />
          </button>
        ) : (
          <div className="flex gap-1 items-center">
            <button
              type="button"
              disabled={!isReady || isUploading}
              onClick={() => setShowEmojiPicker((prev) => !prev)}
              className="emoji-toggle-btn flex h-10 w-10 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
              title="Emoji"
              aria-label="Insert emoji"
            >
              <Smile className="h-[22px] w-[22px]" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              disabled={!isReady || isUploading}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
              title="Photos & Videos"
              aria-label="Attach photos or videos"
            >
              <ImageIcon className="h-[22px] w-[22px]" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => docInputRef.current?.click()}
              disabled={!isReady || isUploading}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#00A884] dark:hover:text-[#00A884] transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00A884]"
              title="Document"
              aria-label="Attach document"
            >
              <Paperclip className="h-[22px] w-[22px]" strokeWidth={1.75} />
            </button>
          </div>
        )}

        <div className="flex-1 min-w-0 bg-white dark:bg-[#2A3942] rounded-[22px] flex items-center px-4 py-1.5 shadow-xs min-h-[42px] border border-black/[0.04] dark:border-white/[0.04] focus-within:ring-2 focus-within:ring-[#00A884] focus-within:border-[#00A884] transition-shadow relative">
          <QuickReplyDropdown
            isOpen={quickReply.isOpen}
            replies={quickReply.filteredReplies}
            selectedIndex={quickReply.selectedIndex}
            onSelect={quickReply.selectReply}
            onHover={quickReply.setSelectedIndex}
          />
          {isRecording ? (
            <div className="flex-1 flex items-center gap-3 h-6">
              <div className="w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />
              <span className="text-red-500 font-semibold tracking-wide text-[14px]">
                {formatDuration(recordingDuration)}
              </span>
              <span className="text-[#8696A0] text-[13px] ml-2">Recording voice note...</span>
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              value={inputText}
              onChange={(e) => {
                setInputText(e.target.value);
                onTyping?.();
                scheduleTextareaResize();
              }}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              disabled={!isReady || isUploading}
              placeholder={isReady ? "Type a message" : "Setting up encryption..."}
              className="flex-1 min-w-0 bg-transparent text-[14.5px] text-[#111B21] dark:text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none resize-none overflow-y-auto min-h-[22px] py-1 disabled:opacity-70"
              rows={1}
              style={{ maxHeight: "120px" }}
            />
          )}
        </div>

        {/* Right Action Button: Direct Send Voice / Mic / Send Message */}
        {isRecording ? (
          <button
            type="button"
            onClick={handleSendVoiceRecording}
            disabled={!isReady || isUploading || isSubmittingVoice}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] hover:bg-[#008069] text-white transition-all hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#00A884]"
            title="Send voice message"
            aria-label="Send voice message"
          >
            {isSubmittingVoice || isUploading ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
            ) : (
              <Send className="h-4.5 w-4.5 ml-0.5" strokeWidth={2.5} />
            )}
          </button>
        ) : inputText.trim() === "" && !selectedFile && !isUploading ? (
          <button
            type="button"
            onClick={handleStartRecording}
            disabled={!isReady || isRequestingMic}
            aria-busy={isRequestingMic}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] hover:bg-[#008069] text-white transition-transform hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#00A884] cursor-pointer"
            title={isRequestingMic ? "Requesting microphone permission..." : "Record voice message"}
            aria-label={isRequestingMic ? "Requesting microphone permission" : "Record voice message"}
          >
            {isRequestingMic ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
            ) : (
              <Mic className="h-5 w-5" strokeWidth={2} />
            )}
          </button>
        ) : (
          /* Send Button */
          <button
            type="submit"
            disabled={!isReady || isUploading || (!inputText.trim() && !selectedFile)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] hover:bg-[#008069] text-white transition-all hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#00A884]"
            title="Send message"
            aria-label="Send message"
          >
            {isUploading ? (
              <Loader2 className="h-5 w-5 animate-spin" strokeWidth={2} />
            ) : (
              <Send className="h-4.5 w-4.5 ml-0.5" strokeWidth={2.5} />
            )}
          </button>
        )}
      </form>
    </div>
  );
}
