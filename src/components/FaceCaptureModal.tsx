"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  X,
  ScanFace,
  Eye,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { Capacitor } from "@capacitor/core";
import {
  analyzeLiveFaceFrame,
  captureVerifiedBiometric,
  initBiometricEngine,
  LivenessSessionTracker,
  type LiveFrameAnalysis,
} from "@/lib/face-client";
import { FACE_NOT_DETECTED_MESSAGE } from "@/lib/biometrics";

function getModelLoadErrorMessage(): string {
  const isAndroid = (() => {
    try {
      return Capacitor.getPlatform() === "android";
    } catch {
      return false;
    }
  })();
  if (isAndroid || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    return "Unable to load local biometric face recognition models. Please retry or close and reopen the app.";
  }
  return "Unable to load biometric face recognition models. Please check your internet connection and retry.";
}

interface FaceCaptureModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: "REGISTER" | "DUTY_IN" | "DUTY_OUT";
  spNumber?: string;
  employeeName?: string;
  submitting?: boolean;
  verificationError?: string | null;
  onCaptureSuccess: (result: {
    photoDataUrl: string;
    faceDescriptor: string;
  }) => void;
}

export default function FaceCaptureModal({
  isOpen,
  onClose,
  mode,
  spNumber = "",
  employeeName = "",
  submitting = false,
  verificationError = null,
  onCaptureSuccess,
}: FaceCaptureModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackerRef = useRef<LivenessSessionTracker>(new LivenessSessionTracker());
  const streamRef = useRef<MediaStream | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [modelsReady, setModelsReady] = useState(false);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [liveScan, setLiveScan] = useState<LiveFrameAnalysis | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  const startCamera = async (): Promise<MediaStream | null> => {
    stopCameraStream();
    setCameraError(null);
    setCaptureError(null);
    setCameraActive(false);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        "Camera API is not supported in this browser or context. Use HTTPS on a camera-enabled device."
      );
      return null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      return stream;
    } catch (err) {
      const message =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission was denied. Please allow camera access in browser/app settings and retry."
          : "Unable to access device camera. Ensure no other app is using the camera and retry.";
      setCameraError(message);
      setCameraActive(false);
      return null;
    }
  };

  // Start camera and load MediaPipe + ResNet-34 biometric models when modal opens
  useEffect(() => {
    const tracker = trackerRef.current;
    if (!isOpen) {
      stopCameraStream();
      tracker.reset();
      return;
    }

    let cancelled = false;
    tracker.reset();

    const initTimer = window.setTimeout(() => {
      if (cancelled) return;
      setCaptureError(null);
      setLiveScan(null);
      setModelError(null);
      setModelsLoading(true);

      void startCamera().then((stream) => {
        if (cancelled && stream) {
          stream.getTracks().forEach((t) => t.stop());
          if (streamRef.current === stream) {
            streamRef.current = null;
          }
        }
      });

      void initBiometricEngine()
        .then(() => {
          if (!cancelled) {
            setModelsReady(true);
            setModelsLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setModelsLoading(false);
            setModelsReady(false);
            setModelError(getModelLoadErrorMessage());
          }
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(initTimer);
      stopCameraStream();
      tracker.reset();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  // Real-time throttled detection + framing + liveness loop (~5–6 FPS, Android WebView friendly)
  useEffect(() => {
    if (!isOpen || !cameraActive || !modelsReady) return;

    let cancelled = false;
    let timerId: number | null = null;

    const tick = async () => {
      if (cancelled) return;
      if (
        !capturing &&
        !submitting &&
        videoRef.current &&
        canvasRef.current &&
        videoRef.current.readyState >= 2
      ) {
        try {
          const analysis = await analyzeLiveFaceFrame(
            videoRef.current,
            canvasRef.current,
            trackerRef.current
          );
          if (!cancelled) {
            setLiveScan(analysis);
            if (analysis.status === "READY") {
              setCaptureError(null);
            }
          }
        } catch {
          // Ignore transient video frame decode errors
        }
      }
      if (!cancelled) {
        timerId = window.setTimeout(() => {
          void tick();
        }, 180);
      }
    };

    timerId = window.setTimeout(() => {
      void tick();
    }, 220);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isOpen, cameraActive, modelsReady, capturing, submitting]);

  if (!isOpen) return null;

  const handleRetryModels = () => {
    setModelError(null);
    setModelsLoading(true);
    void initBiometricEngine()
      .then(() => {
        if (!mountedRef.current) return;
        setModelsReady(true);
        setModelsLoading(false);
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setModelsLoading(false);
        setModelsReady(false);
        setModelError(getModelLoadErrorMessage());
      });
  };

  const handleCapture = async () => {
    setCaptureError(null);
    if (!cameraActive || !videoRef.current || !canvasRef.current) {
      setCameraError(
        "Live camera feed is required to capture and verify your face."
      );
      return;
    }

    if (!modelsReady) {
      setCaptureError(
        "Biometric recognition models are still loading. Please wait a moment."
      );
      return;
    }

    setCapturing(true);
    try {
      const result = await captureVerifiedBiometric(
        videoRef.current,
        canvasRef.current,
        trackerRef.current
      );

      if (!mountedRef.current) return;
      if (!result.ok) {
        setCaptureError(result.error || FACE_NOT_DETECTED_MESSAGE);
        return;
      }

      onCaptureSuccess({
        photoDataUrl: result.photoDataUrl,
        faceDescriptor: result.faceDescriptor,
      });
    } catch {
      if (mountedRef.current) {
        setCaptureError(FACE_NOT_DETECTED_MESSAGE);
      }
    } finally {
      if (mountedRef.current) {
        setCapturing(false);
      }
    }
  };

  const ovalBorderClass =
    liveScan?.status === "READY"
      ? "border-emerald-400/90 shadow-[0_0_24px_-4px_rgba(16,185,129,0.55)]"
      : liveScan?.status === "NO_FACE" || liveScan?.status === "MULTIPLE_FACES"
        ? "border-rose-400/80"
        : liveScan?.status === "ADJUST_POSITION" ||
            liveScan?.status === "POOR_LIGHTING" ||
            liveScan?.status === "BLURRY"
          ? "border-amber-300/85"
          : "border-cyan-300/65";

  const frameRingClass =
    liveScan?.status === "READY"
      ? "border-emerald-400/80 shadow-[0_0_34px_-6px_rgba(16,185,129,0.5)]"
      : "border-cyan-400/70 shadow-[0_0_32px_-6px_rgba(6,182,212,0.45)]";

  const activeError = captureError || verificationError;

  return (
    <div className="fixed inset-0 z-[120] lg-modal-backdrop flex items-center justify-center p-3 sm:p-5">
      <div className="lg-modal-enter w-full max-w-md glass-card lg-holographic-rim rounded-[2rem] overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="px-5 py-4 bg-gradient-to-r from-[#060d1f] via-[#132557] to-[#0e3a5c] text-white flex items-center justify-between gap-3 border-b border-white/15">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-cyan-500/20 border border-cyan-300/45 flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5 text-cyan-300 lg-icon-glow" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold leading-tight">
                {mode === "REGISTER"
                  ? "Capture Face Reference"
                  : mode === "DUTY_OUT"
                    ? "Face Verification — Duty OUT"
                    : "Face Verification — Duty IN"}
              </h3>
              <p className="text-[11px] text-cyan-200/85 truncate">
                {spNumber
                  ? `${employeeName ? `${employeeName} · ` : ""}${spNumber}`
                  : "Position your face clearly inside the frame"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close camera modal"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center cursor-pointer shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto">
          <div
            className={`relative w-full max-w-[260px] aspect-square mx-auto rounded-[2rem] overflow-hidden bg-[#060d1f] border-2 flex items-center justify-center transition-colors ${frameRingClass}`}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover scale-x-[-1] ${
                cameraActive ? "block" : "hidden"
              }`}
            />
            {!cameraActive && (
              <div className="flex flex-col items-center justify-center text-center p-4 text-slate-300">
                <Camera className="w-10 h-10 text-cyan-400 mb-2 opacity-80 lg-icon-glow" />
                <p className="text-xs font-semibold">
                  {cameraError ? "Camera Unavailable" : "Starting camera..."}
                </p>
              </div>
            )}
            <div
              className={`absolute inset-4 rounded-full border-2 border-dashed pointer-events-none transition-colors ${ovalBorderClass}`}
            />
            {cameraActive && modelsReady && liveScan && (
              <div className="absolute bottom-2.5 inset-x-3 flex justify-center pointer-events-none">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-extrabold backdrop-blur-md border ${
                    liveScan.status === "READY"
                      ? "bg-emerald-600/85 border-emerald-200/50 text-white"
                      : liveScan.status === "NO_FACE" ||
                          liveScan.status === "MULTIPLE_FACES"
                        ? "bg-rose-600/85 border-rose-200/50 text-white"
                        : "bg-slate-900/75 border-cyan-300/40 text-cyan-100"
                  }`}
                >
                  {liveScan.status === "READY" ? (
                    <>
                      <ShieldCheck className="w-3 h-3" />
                      <span>Live Face Ready</span>
                    </>
                  ) : liveScan.status === "NEED_LIVENESS" ? (
                    <>
                      <Eye className="w-3 h-3" />
                      <span>Blink or Turn Slightly</span>
                    </>
                  ) : liveScan.status === "MULTIPLE_FACES" ? (
                    <span>Multiple Faces Detected</span>
                  ) : liveScan.status === "NO_FACE" ? (
                    <span>No Face Detected</span>
                  ) : (
                    <span>Adjust Framing / Light</span>
                  )}
                </span>
              </div>
            )}
          </div>

          <canvas ref={canvasRef} className="hidden" />

          {/* Live Biometric Engine Status / Guidance */}
          {modelsLoading && (
            <div className="flex items-center justify-center gap-2 p-2.5 rounded-2xl bg-blue-500/12 border border-blue-400/35 text-blue-800 dark:text-cyan-200 text-xs font-bold">
              <Loader2 className="w-4 h-4 animate-spin text-cyan-500 shrink-0" />
              <span>Loading biometric face detection &amp; liveness engine...</span>
            </div>
          )}

          {modelError && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p>{modelError}</p>
                <button
                  type="button"
                  onClick={handleRetryModels}
                  className="text-[11px] font-extrabold underline cursor-pointer"
                >
                  Retry Loading Models
                </button>
              </div>
            </div>
          )}

          {cameraActive && modelsReady && liveScan && !activeError && (
            <div
              className={`p-2.5 rounded-2xl border text-xs font-bold text-center ${
                liveScan.status === "READY"
                  ? "bg-emerald-500/15 border-emerald-400/45 text-emerald-900 dark:text-emerald-200"
                  : liveScan.status === "NO_FACE" ||
                      liveScan.status === "MULTIPLE_FACES"
                    ? "bg-amber-500/15 border-amber-400/45 text-amber-900 dark:text-amber-200"
                    : "bg-cyan-500/12 border-cyan-400/35 text-slate-800 dark:text-cyan-100"
              }`}
            >
              {liveScan.guidance}
            </div>
          )}

          {cameraError && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="text-[11px] font-extrabold underline cursor-pointer"
                >
                  Retry Camera Access
                </button>
              </div>
            </div>
          )}

          {activeError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold"
            >
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <p className="flex-1">{activeError}</p>
            </div>
          )}

          <p className="text-[11px] text-center text-slate-600 dark:text-slate-300/80">
            {mode === "REGISTER"
              ? "Biometric face reference is saved exclusively for identity verification and is never used as your Profile Photo (DP)."
              : "Live face detection, liveness check, and server-side biometric matching verify your identity securely."}
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-2xl lg-btn-glass text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleCapture()}
              disabled={capturing || submitting || !cameraActive || !modelsReady}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {capturing || submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{submitting ? "Verifying..." : "Analyzing..."}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {mode === "REGISTER"
                      ? "Capture Face"
                      : mode === "DUTY_OUT"
                        ? "Verify & Punch OUT"
                        : "Verify & Punch IN"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
