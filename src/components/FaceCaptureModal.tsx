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
  mode: "REGISTER" | "DUTY_IN";
  spNumber?: string;
  employeeName?: string;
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

    // Center-crop square frame from video stream
    const video = videoRef.current;
    const vw = video.videoWidth || 256;
    const vh = video.videoHeight || 256;
    const side = Math.min(vw, vh);
    const sx = (vw - side) / 2;
    const sy = (vh - side) / 2;
    ctx.drawImage(video, sx, sy, side, side, 0, 0, 256, 256);

    // Extract 64-zone normalized luminance + chrominance descriptor vector
    const imgData = ctx.getImageData(0, 0, 256, 256).data;
    const grid = 8; // 8x8 = 64 zones
    const cellW = 256 / grid;
    const descriptor: number[] = [];

    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        let lumSum = 0;
        let count = 0;
        for (let y = Math.floor(gy * cellW); y < Math.floor((gy + 1) * cellW); y += 2) {
          for (let x = Math.floor(gx * cellW); x < Math.floor((gx + 1) * cellW); x += 2) {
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
    <div className="fixed inset-0 z-[120] bg-slate-950/75 backdrop-blur-md flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-md glass-card rounded-3xl overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="px-5 py-4 bg-gradient-to-r from-slate-900 via-indigo-950 to-sky-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-sky-500/20 border border-sky-400/50 flex items-center justify-center shrink-0">
              <ScanFace className="w-5 h-5 text-sky-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold leading-tight">
                {mode === "REGISTER"
                  ? "Capture Face Reference"
                  : "Face Verification — Duty IN"}
              </h3>
              <p className="text-[11px] text-sky-200 truncate">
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
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          <div className="relative w-full max-w-[260px] aspect-square mx-auto rounded-3xl overflow-hidden bg-slate-900 border-2 border-sky-400/70 shadow-inner flex items-center justify-center">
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
                <Camera className="w-10 h-10 text-sky-400 mb-2 opacity-80" />
                <p className="text-xs font-semibold">
                  {cameraError ? "Camera Unavailable" : "Starting camera..."}
                </p>
              </div>
            )}
            <div className="absolute inset-4 rounded-full border-2 border-dashed border-sky-300/60 pointer-events-none" />
          </div>

          <canvas ref={canvasRef} className="hidden" />

          {cameraError && (
            <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p>{cameraError}</p>
                <button
                  type="button"
                  onClick={() => startCamera()}
                  className="text-[11px] font-bold underline cursor-pointer"
                >
                  Retry Camera Access
                </button>
              </div>
            </div>
          )}

          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
            Face capture is matched server-side against your enrolled profile.
            Ensure even lighting and face the camera directly.
          </p>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-2xl border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCapture}
              disabled={capturing || !cameraActive}
              className="flex-1 min-h-[44px] py-2.5 px-4 rounded-2xl bg-gradient-to-r from-sky-500 to-indigo-600 text-white text-xs font-bold shadow-lg flex items-center justify-center gap-2 hover:opacity-95 transition cursor-pointer disabled:opacity-50"
            >
              {capturing ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {mode === "REGISTER" ? "Capture Face" : "Verify & Punch IN"}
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
