"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  RefreshCw,
  AlertTriangle,
  X,
  ScanFace,
} from "lucide-react";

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
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);

  const startCamera = async () => {
    setCameraError(null);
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
          width: { ideal: 480 },
          height: { ideal: 480 },
        },
        audio: false,
      });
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

  useEffect(() => {
    let activeStream: MediaStream | null = null;
    let cancelled = false;
    const timer = isOpen
      ? setTimeout(() => {
          void startCamera().then((s) => {
            if (cancelled && s) {
              s.getTracks().forEach((t) => t.stop());
            } else {
              activeStream = s;
            }
          });
        }, 0)
      : null;
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (activeStream) {
        activeStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCapture = () => {
    if (!cameraActive || !videoRef.current || !canvasRef.current) {
      setCameraError(
        "Live camera feed is required to capture and verify your face."
      );
      return;
    }

    setCapturing(true);
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    canvas.width = 256;
    canvas.height = 256;

    if (!ctx) {
      setCapturing(false);
      return;
    }

    const video = videoRef.current;
    const vw = video.videoWidth || 256;
    const vh = video.videoHeight || 256;
    const side = Math.min(vw, vh);
    const sx = (vw - side) / 2;
    const sy = (vh - side) / 2;
    ctx.drawImage(video, sx, sy, side, side, 0, 0, 256, 256);

    const imgData = ctx.getImageData(0, 0, 256, 256).data;
    const grid = 8;
    const cellW = 256 / grid;
    const descriptor: number[] = [];

    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        let lumSum = 0;
        let count = 0;
        for (
          let y = Math.floor(gy * cellW);
          y < Math.floor((gy + 1) * cellW);
          y += 2
        ) {
          for (
            let x = Math.floor(gx * cellW);
            x < Math.floor((gx + 1) * cellW);
            x += 2
          ) {
            const idx = (y * 256 + x) * 4;
            const r = imgData[idx] || 0;
            const g = imgData[idx + 1] || 0;
            const b = imgData[idx + 2] || 0;
            lumSum += (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            count++;
          }
        }
        descriptor.push(Number((lumSum / Math.max(1, count)).toFixed(4)));
      }
    }

    const photoDataUrl = canvas.toDataURL("image/jpeg", 0.85);
    setCapturing(false);
    onCaptureSuccess({
      photoDataUrl,
      faceDescriptor: JSON.stringify(descriptor),
    });
  };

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

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="relative w-full max-w-[260px] aspect-square mx-auto rounded-[2rem] overflow-hidden bg-[#060d1f] border-2 border-cyan-400/70 shadow-[0_0_32px_-6px_rgba(6,182,212,0.45)] flex items-center justify-center">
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
            <div className="absolute inset-4 rounded-full border-2 border-dashed border-cyan-300/65 pointer-events-none" />
          </div>

          <canvas ref={canvasRef} className="hidden" />

          {cameraError && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/40 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={() => startCamera()}
                  className="text-[11px] font-extrabold underline cursor-pointer"
                >
                  Retry Camera Access
                </button>
              </div>
            </div>
          )}

          {verificationError && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/15 border border-rose-400/45 text-rose-800 dark:text-rose-200 text-xs font-bold">
              <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
              <p className="flex-1">{verificationError}</p>
            </div>
          )}

          <p className="text-[11px] text-center text-slate-600 dark:text-slate-300/80">
            {mode === "REGISTER"
              ? "Registration face capture is stored strictly for face verification and is never used as your Profile Photo (DP)."
              : "Face capture is matched server-side against your registration face data. Ensure even lighting and face the camera directly."}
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
              onClick={handleCapture}
              disabled={capturing || submitting || !cameraActive}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-2xl lg-btn lg-btn-electric text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {capturing || submitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{submitting ? "Verifying..." : "Processing..."}</span>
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
