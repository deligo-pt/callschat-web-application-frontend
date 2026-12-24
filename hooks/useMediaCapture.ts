import { useState, useRef, useCallback, useEffect } from 'react';

export type MicCaptureErrorCode =
  | 'PERMISSION_DENIED'
  | 'NO_DEVICE'
  | 'IN_USE'
  | 'UNSUPPORTED'
  | 'UNKNOWN';

export interface MicCaptureError {
  code: MicCaptureErrorCode;
  title: string;
  message: string;
  steps: string[];
}

export function classifyMicrophoneError(err: unknown): MicCaptureError {
  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';
  const msg =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    /permission denied|not allowed/i.test(msg)
  ) {
    return {
      code: 'PERMISSION_DENIED',
      title: 'Microphone access blocked',
      message: 'Allow microphone permission in your browser to record voice notes.',
      steps: [
        'Click the lock or site-settings icon in your browser address bar.',
        'Set Microphone permission to "Allow".',
        'Click "Try Again" below (or refresh if prompted).',
      ],
    };
  }

  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    /requested device not found|no audio/i.test(msg)
  ) {
    return {
      code: 'NO_DEVICE',
      title: 'No microphone found',
      message: 'Connect or enable a microphone on your device to record voice notes.',
      steps: [
        'Check that a microphone or headset is connected.',
        'Verify your system audio input settings have an active microphone.',
        'Click "Try Again" once connected.',
      ],
    };
  }

  if (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    name === 'AbortError'
  ) {
    return {
      code: 'IN_USE',
      title: 'Microphone is busy',
      message: 'Another app or browser tab may be using your microphone.',
      steps: [
        'Close other apps or calls using the microphone.',
        'Click "Try Again" to retry recording.',
      ],
    };
  }

  if (name === 'NotSupportedError' || /not supported|secure context|mediaDevices/i.test(msg)) {
    return {
      code: 'UNSUPPORTED',
      title: 'Voice recording unavailable',
      message: 'Your browser or connection does not support microphone recording here.',
      steps: [
        'Open CallsChat over HTTPS (secure connection).',
        'Use a modern browser (Chrome, Edge, Safari, or Firefox).',
      ],
    };
  }

  return {
    code: 'UNKNOWN',
    title: 'Could not access microphone',
    message: msg || 'An unexpected error occurred while starting voice recording.',
    steps: [
      'Check browser microphone permissions in the address bar.',
      'Click "Try Again" to retry.',
    ],
  };
}

export function useMediaCapture() {
  // Audio Recording States
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingMic, setIsRequestingMic] = useState(false);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [micError, setMicError] = useState<MicCaptureError | null>(null);
  const isRequestingMicRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Camera States
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const clearMicError = useCallback(() => {
    setMicError(null);
  }, []);

  // --- Task 1: Dynamic MIME Type Resolver ---
  // Browsers support different audio codecs. We probe in priority order:
  //   1. audio/webm;codecs=opus – Chrome, Firefox, Edge
  //   2. audio/mp4              – Safari, iOS (AAC codec)
  //   3. audio/ogg;codecs=opus  – Firefox (alternative)
  //   4. audio/webm             – Generic WebM fallback
  //   5. ''                     – Let the browser pick its default
  const getSupportedAudioMimeType = (): string => {
    const types = [
      'audio/webm;codecs=opus',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/webm',
    ];
    for (const type of types) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  };

  // Derive a safe file extension from the MIME type string
  const getExtensionForMime = (mimeType: string): string => {
    if (mimeType.startsWith('audio/mp4')) return 'mp4';
    if (mimeType.startsWith('audio/ogg')) return 'ogg';
    return 'webm'; // covers audio/webm and browser default
  };

  // --- Task 2: Hardened Recording Logic ---
  const startRecording = useCallback(async () => {
    if (isRequestingMicRef.current || mediaRecorderRef.current) {
      return;
    }

    setMicError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      const unsupportedErr = classifyMicrophoneError(
        new Error('mediaDevices or MediaRecorder is not supported in this context')
      );
      setMicError(unsupportedErr);
      throw unsupportedErr;
    }

    isRequestingMicRef.current = true;
    setIsRequestingMic(true);
    let stream: MediaStream | null = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const mimeType = getSupportedAudioMimeType();

      // Only pass mimeType if the browser confirmed it's supported; otherwise
      // let MediaRecorder pick its own default to avoid NotSupportedError.
      const options: MediaRecorderOptions = mimeType ? { mimeType } : {};
      const mediaRecorder = new MediaRecorder(stream, options);

      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.start(250);
      setIsRecording(true);
      setRecordingDuration(0);

      timerIntervalRef.current = setInterval(() => {
        setRecordingDuration((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
      const classified = classifyMicrophoneError(err);
      setMicError(classified);
      console.warn('Failed to start audio recording:', classified.code, err);
      throw classified;
    } finally {
      isRequestingMicRef.current = false;
      setIsRequestingMic(false);
    }
  }, []);

  const stopRecording = useCallback((): Promise<File | null> => {
    return new Promise((resolve) => {
      const recorder = mediaRecorderRef.current;
      if (!recorder) {
        resolve(null);
        return;
      }

      if (recorder.state === 'inactive') {
        recorder.stream.getTracks().forEach((track) => track.stop());
        mediaRecorderRef.current = null;
        setIsRecording(false);
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
        setRecordingDuration(0);
        resolve(null);
        return;
      }

      // Capture the MIME type *before* stopping; after stop the recorder
      // state may be cleared in some browser implementations.
      const chosenMimeType = recorder.mimeType || 'audio/webm';

      recorder.onstop = () => {
        // Build the Blob with the exact same MIME type that was used during
        // recording. This guarantees the container format matches the encoded
        // data, which is the root cause of playback failures.
        const audioBlob = new Blob(audioChunksRef.current, { type: chosenMimeType });

        // Cleanup stream tracks so the mic indicator disappears
        recorder.stream.getTracks().forEach((track) => track.stop());

        setIsRecording(false);
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
        setRecordingDuration(0);
        mediaRecorderRef.current = null;
        audioChunksRef.current = [];

        if (audioBlob.size === 0) {
          resolve(null);
          return;
        }

        const ext = getExtensionForMime(chosenMimeType);
        const audioFile = new File(
          [audioBlob],
          `audio_${Date.now()}.${ext}`,
          { type: chosenMimeType }
        );

        resolve(audioFile);
      };

      recorder.stop();
    });
  }, []);

  const cancelRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      try {
        recorder.stop();
      } catch (err) {
        console.error('Error stopping recorder during cancel:', err);
      }
      try {
        recorder.stream.getTracks().forEach((track) => track.stop());
      } catch (err) {
        console.error('Error stopping stream tracks during cancel:', err);
      }
    }
    mediaRecorderRef.current = null;
    audioChunksRef.current = [];
    setIsRecording(false);
    if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    timerIntervalRef.current = null;
    setRecordingDuration(0);
  }, []);

  // --- Camera Logic ---
  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setIsCameraOpen(true);
    } catch (err) {
      console.error('Failed to start camera:', err);
      throw err;
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraOpen(false);
  }, []);

  const capturePhoto = useCallback((): File | null => {
    if (!videoRef.current || !streamRef.current) return null;

    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');
    
    if (ctx) {
      ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      
      // Convert DataURL to File
      const arr = dataUrl.split(',');
      const mimeMatch = arr[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const bstr = atob(arr[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      
      const file = new File([u8arr], `photo_${Date.now()}.jpg`, { type: mime });
      stopCamera();
      return file;
    }
    
    return null;
  }, [stopCamera]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        mediaRecorderRef.current.stream.getTracks().forEach((t) => t.stop());
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  return {
    // Audio
    isRecording,
    isRequestingMic,
    recordingDuration,
    micError,
    clearMicError,
    startRecording,
    stopRecording,
    cancelRecording,
    // Camera
    isCameraOpen,
    videoRef,
    startCamera,
    stopCamera,
    capturePhoto,
  };
}
