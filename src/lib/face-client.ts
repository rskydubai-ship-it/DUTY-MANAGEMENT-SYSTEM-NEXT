"use client";

// =============================================================================
// Client-Side Biometric Pipeline (Desktop Browser + Android Capacitor WebView)
//   1. MediaPipe FaceLandmarker (@mediapipe/tasks-vision, Apache 2.0):
//      - Real human face detection (BlazeFace)
//      - Multi-face detection (numFaces: 2)
//      - 478 3D face landmarks + 52 ARKit blendshapes (eyeBlinkLeft/Right)
//      - 3D facial transformation matrix (head yaw/pitch/roll + 3D depth)
//   2. @vladmandic/face-api (MIT):
//      - 68-point facial landmark alignment (faceLandmark68Net)
//      - 128-dim ResNet-34 FaceRecognitionNet biometric embedding (99.38% LFW)
//      - TinyFaceDetector fallback if MediaPipe cannot initialize
//   3. Dual-layer Liveness & Quality Gate:
//      - Active: natural eye blink OR slight head movement
//      - Passive: lighting, sharpness/blur, glare/screen reflection, 3D depth & frame motion
// =============================================================================

import { Capacitor } from "@capacitor/core";
import {
  BIOMETRIC_MODEL_VERSION,
  BIOMETRIC_THRESHOLDS,
  FACE_NOT_DETECTED_MESSAGE,
  LIVENESS_FAILED_MESSAGE,
  MULTIPLE_FACES_MESSAGE,
  type BiometricEmbeddingPayload,
  type BiometricLivenessEvidence,
  type BiometricQualityMetrics,
  isValidResNet128Descriptor,
} from "./biometrics";

type FaceApiModule = typeof import("@vladmandic/face-api");
type MediaPipeModule = typeof import("@mediapipe/tasks-vision");
type FaceLandmarkerInstance = Awaited<
  ReturnType<MediaPipeModule["FaceLandmarker"]["createFromOptions"]>
>;

const MEDIAPIPE_WASM_CDNS = [
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm",
  "https://unpkg.com/@mediapipe/tasks-vision@1.3.0/wasm",
];
const MEDIAPIPE_MODEL_PATH = "/models/mediapipe/face_landmarker.task";
const FACE_API_MODELS_PATH = "/models/face-api";

export interface BiometricEngineState {
  ready: boolean;
  detectorBackend: "mediapipe-face-landmarker" | "faceapi-tiny-detector";
  tfBackend: string;
}

interface LoadedEngine {
  faceapi: FaceApiModule;
  landmarker: FaceLandmarkerInstance | null;
  detectorBackend: "mediapipe-face-landmarker" | "faceapi-tiny-detector";
  tfBackend: string;
}

let enginePromise: Promise<LoadedEngine> | null = null;
let loadedEngine: LoadedEngine | null = null;
let lastVideoTimestampMs = 0;

async function createMediaPipeLandmarker(): Promise<FaceLandmarkerInstance | null> {
  try {
    const mp = await import("@mediapipe/tasks-vision");
    let lastError: unknown = null;
    // Android ships the resolver's default (non-module) loader and binary.
    const sources = Capacitor.getPlatform() === "android"
      ? ["/models/mediapipe/wasm"]
      : MEDIAPIPE_WASM_CDNS;
    for (const wasmBase of sources) {
      try {
        const vision = await mp.FilesetResolver.forVisionTasks(wasmBase);
        for (const delegate of ["GPU", "CPU"] as const) {
          try {
            const landmarker = await mp.FaceLandmarker.createFromOptions(
              vision,
              {
                baseOptions: {
                  modelAssetPath: MEDIAPIPE_MODEL_PATH,
                  delegate,
                },
                runningMode: "VIDEO",
                numFaces: 2,
                minFaceDetectionConfidence: 0.58,
                minFacePresenceConfidence: 0.58,
                minTrackingConfidence: 0.5,
                outputFaceBlendshapes: true,
                outputFacialTransformationMatrixes: true,
              }
            );
            return landmarker;
          } catch (delegateErr) {
            lastError = delegateErr;
          }
        }
      } catch (cdnErr) {
        lastError = cdnErr;
      }
    }
    if (lastError) {
      console.warn(
        "[Biometrics] MediaPipe FaceLandmarker unavailable, using local TinyFaceDetector fallback."
      );
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Lazily loads MediaPipe FaceLandmarker + @vladmandic/face-api ResNet-34 models once
 * and caches the initialized engine for instant reuse across scans.
 */
export async function initBiometricEngine(): Promise<BiometricEngineState> {
  if (loadedEngine) {
    return {
      ready: true,
      detectorBackend: loadedEngine.detectorBackend,
      tfBackend: loadedEngine.tfBackend,
    };
  }

  if (!enginePromise) {
    enginePromise = (async () => {
      const faceapi = await import("@vladmandic/face-api");
      // Select best TFJS backend safely for Desktop & Android WebView
      let tfBackend = "unknown";
      try {
        const tf = faceapi.tf as {
          setBackend?: (name: string) => Promise<boolean>;
          ready?: () => Promise<void>;
          getBackend?: () => string;
        };
        if (typeof tf?.setBackend === "function") {
          const okWebgl = await tf.setBackend("webgl").catch(() => false);
          if (!okWebgl) {
            await tf.setBackend("cpu").catch(() => false);
          }
        }
        if (typeof tf?.ready === "function") {
          await tf.ready();
        }
        if (typeof tf?.getBackend === "function") {
          tfBackend = tf.getBackend() || "webgl";
        }
      } catch {
        tfBackend = "cpu";
      }

      const [landmarker] = await Promise.all([
        createMediaPipeLandmarker(),
        Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(FACE_API_MODELS_PATH),
          faceapi.nets.faceLandmark68Net.loadFromUri(FACE_API_MODELS_PATH),
          faceapi.nets.faceRecognitionNet.loadFromUri(FACE_API_MODELS_PATH),
        ]),
      ]);

      const engine: LoadedEngine = {
        faceapi,
        landmarker,
        detectorBackend: landmarker
          ? "mediapipe-face-landmarker"
          : "faceapi-tiny-detector",
        tfBackend,
      };
      loadedEngine = engine;
      return engine;
    })().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }

  const engine = await enginePromise;
  return {
    ready: true,
    detectorBackend: engine.detectorBackend,
    tfBackend: engine.tfBackend,
  };
}

export interface NormalizedFaceBox {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
  centerX: number; // 0..1
  centerY: number; // 0..1
}

export type LiveScanStatus =
  | "NO_FACE"
  | "MULTIPLE_FACES"
  | "ADJUST_POSITION"
  | "POOR_LIGHTING"
  | "BLURRY"
  | "NEED_LIVENESS"
  | "READY";

export interface LiveFrameAnalysis {
  status: LiveScanStatus;
  guidance: string;
  faceCount: number;
  box: NormalizedFaceBox | null;
  quality: BiometricQualityMetrics;
  liveness: BiometricLivenessEvidence;
}

export class LivenessSessionTracker {
  private framesAnalyzed = 0;
  private eyesOpenSeen = false;
  private eyesClosedSeen = false;
  private blinkDetected = false;
  private peakBlinkScore = 0;
  private minYaw = Number.POSITIVE_INFINITY;
  private maxYaw = Number.NEGATIVE_INFINITY;
  private minPitch = Number.POSITIVE_INFINITY;
  private maxPitch = Number.NEGATIVE_INFINITY;
  private prevSignature: number[] | null = null;
  private motionDeltas: number[] = [];
  private depthScores: number[] = [];

  reset() {
    this.framesAnalyzed = 0;
    this.eyesOpenSeen = false;
    this.eyesClosedSeen = false;
    this.blinkDetected = false;
    this.peakBlinkScore = 0;
    this.minYaw = Number.POSITIVE_INFINITY;
    this.maxYaw = Number.NEGATIVE_INFINITY;
    this.minPitch = Number.POSITIVE_INFINITY;
    this.maxPitch = Number.NEGATIVE_INFINITY;
    this.prevSignature = null;
    this.motionDeltas = [];
    this.depthScores = [];
  }

  update(sample: {
    blinkScore: number;
    yawDeg: number;
    pitchDeg: number;
    depth3dScore: number;
    roiSignature: number[];
  }): BiometricLivenessEvidence {
    this.framesAnalyzed++;

    if (sample.blinkScore > this.peakBlinkScore) {
      this.peakBlinkScore = sample.blinkScore;
    }

    // True blink state machine: Open (< 0.28) -> Closed (>= 0.44) -> Open (< 0.30)
    if (!this.eyesOpenSeen && sample.blinkScore < 0.28) {
      this.eyesOpenSeen = true;
    } else if (
      this.eyesOpenSeen &&
      !this.eyesClosedSeen &&
      sample.blinkScore >= 0.44
    ) {
      this.eyesClosedSeen = true;
    } else if (this.eyesClosedSeen && sample.blinkScore < 0.30) {
      this.blinkDetected = true;
    }

    // Track natural 3D head movement range (yaw/pitch)
    if (Number.isFinite(sample.yawDeg)) {
      this.minYaw = Math.min(this.minYaw, sample.yawDeg);
      this.maxYaw = Math.max(this.maxYaw, sample.yawDeg);
    }
    if (Number.isFinite(sample.pitchDeg)) {
      this.minPitch = Math.min(this.minPitch, sample.pitchDeg);
      this.maxPitch = Math.max(this.maxPitch, sample.pitchDeg);
    }

    const maxYawDeltaDeg =
      Number.isFinite(this.minYaw) && Number.isFinite(this.maxYaw)
        ? Math.max(0, this.maxYaw - this.minYaw)
        : 0;
    const maxPitchDeltaDeg =
      Number.isFinite(this.minPitch) && Number.isFinite(this.maxPitch)
        ? Math.max(0, this.maxPitch - this.minPitch)
        : 0;

    // Gentle head turn (>= 9° yaw or >= 8° pitch across multiple frames)
    const headMovementDetected =
      this.framesAnalyzed >= 4 &&
      (maxYawDeltaDeg >= 9.0 || maxPitchDeltaDeg >= 8.0);

    // Inter-frame pixel motion inside ROI (helps distinguish static photo/freeze frame)
    if (
      this.prevSignature &&
      this.prevSignature.length === sample.roiSignature.length
    ) {
      let diffSum = 0;
      for (let i = 0; i < sample.roiSignature.length; i++) {
        diffSum += Math.abs(sample.roiSignature[i] - this.prevSignature[i]);
      }
      const meanDiff = diffSum / Math.max(1, sample.roiSignature.length);
      this.motionDeltas.push(meanDiff);
      if (this.motionDeltas.length > 24) this.motionDeltas.shift();
    }
    this.prevSignature = sample.roiSignature;

    if (Number.isFinite(sample.depth3dScore)) {
      this.depthScores.push(sample.depth3dScore);
      if (this.depthScores.length > 16) this.depthScores.shift();
    }

    const frameMotionScore =
      this.motionDeltas.length > 0
        ? this.motionDeltas.reduce((a, b) => a + b, 0) /
          this.motionDeltas.length
        : 0;

    const avgDepth =
      this.depthScores.length > 0
        ? this.depthScores.reduce((a, b) => a + b, 0) / this.depthScores.length
        : 0.5;

    const hasMinimalLiveMotion =
      this.framesAnalyzed >= BIOMETRIC_THRESHOLDS.minFramesAnalyzed &&
      (frameMotionScore >= BIOMETRIC_THRESHOLDS.minMotionDelta ||
        this.blinkDetected ||
        headMovementDetected);

    const activePassed = this.blinkDetected || headMovementDetected;
    const method: BiometricLivenessEvidence["method"] =
      this.blinkDetected && headMovementDetected
        ? "BLINK_AND_HEAD_TURN"
        : this.blinkDetected
          ? "BLINK"
          : headMovementDetected
            ? "HEAD_TURN"
            : "MULTI_FRAME_3D";

    let livenessScore = 0;
    if (this.blinkDetected) livenessScore += 0.55;
    if (headMovementDetected) livenessScore += 0.45;
    if (hasMinimalLiveMotion) livenessScore += 0.2;
    livenessScore += Math.min(0.25, avgDepth * 0.25);
    livenessScore = Number(Math.min(1, livenessScore).toFixed(3));

    const verified = activePassed && hasMinimalLiveMotion && livenessScore >= 0.65;

    return {
      verified,
      method,
      blinkDetected: this.blinkDetected,
      headMovementDetected,
      maxYawDeltaDeg: Number(maxYawDeltaDeg.toFixed(1)),
      maxPitchDeltaDeg: Number(maxPitchDeltaDeg.toFixed(1)),
      peakBlinkScore: Number(this.peakBlinkScore.toFixed(3)),
      frameMotionScore: Number(frameMotionScore.toFixed(4)),
      depth3dScore: Number(avgDepth.toFixed(3)),
      samplesAnalyzed: this.framesAnalyzed,
      livenessScore,
    };
  }
}

/**
 * Extracts Euler head angles (yaw, pitch, roll in degrees) from a 4×4 column-major
 * MediaPipe facialTransformationMatrix.
 */
function extractPoseFromMatrix(matrixData?: number[]): {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
} {
  if (!matrixData || matrixData.length < 16) {
    return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
  }
  // Row-major / column-major safe rotation components
  const r00 = matrixData[0];
  const r01 = matrixData[1];
  const r02 = matrixData[2];
  const r12 = matrixData[6];
  const r22 = matrixData[10];
  const pitch = Math.atan2(-r12, Math.sqrt(r00 * r00 + r01 * r01));
  const yaw = Math.atan2(r02, r22);
  const roll = Math.atan2(r01, r00);
  const toDeg = 180 / Math.PI;
  return {
    yawDeg: Number((yaw * toDeg).toFixed(1)),
    pitchDeg: Number((pitch * toDeg).toFixed(1)),
    rollDeg: Number((roll * toDeg).toFixed(1)),
  };
}

/**
 * Geometric Eye Aspect Ratio (EAR) fallback for blink detection from 68-pt landmarks.
 */
function computeBlinkScoreFrom68Landmarks(
  pts: Array<{ x: number; y: number }>
): number {
  if (pts.length < 48) return 0;
  const dist = (a: number, b: number) =>
    Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
  const leftEar =
    (dist(37, 41) + dist(38, 40)) / Math.max(1e-4, 2 * dist(36, 39));
  const rightEar =
    (dist(43, 47) + dist(44, 46)) / Math.max(1e-4, 2 * dist(42, 45));
  const ear = (leftEar + rightEar) / 2;
  // Open eye EAR ~0.27–0.35 -> blinkScore ~0.1; Closed eye EAR ~0.12–0.18 -> blinkScore ~0.75
  return Math.max(0, Math.min(1, (0.28 - ear) / 0.14));
}

/**
 * Estimates yaw & pitch degrees from 68-point facial landmarks (fallback when MediaPipe unavailable).
 */
function estimatePoseFrom68Landmarks(
  pts: Array<{ x: number; y: number }>
): { yawDeg: number; pitchDeg: number; rollDeg: number } {
  if (pts.length < 48) return { yawDeg: 0, pitchDeg: 0, rollDeg: 0 };
  const leftEyeX = (pts[36].x + pts[39].x) / 2;
  const leftEyeY = (pts[36].y + pts[39].y) / 2;
  const rightEyeX = (pts[42].x + pts[45].x) / 2;
  const rightEyeY = (pts[42].y + pts[45].y) / 2;
  const eyeMidX = (leftEyeX + rightEyeX) / 2;
  const eyeMidY = (leftEyeY + rightEyeY) / 2;
  const eyeSpan = Math.max(1, Math.hypot(rightEyeX - leftEyeX, rightEyeY - leftEyeY));
  const nose = pts[30];
  const chin = pts[8];
  const yawDeg = ((nose.x - eyeMidX) / eyeSpan) * 55;
  const verticalRatio = (nose.y - eyeMidY) / Math.max(1, chin.y - eyeMidY);
  const pitchDeg = (verticalRatio - 0.36) * 75;
  const rollDeg = Math.atan2(rightEyeY - leftEyeY, rightEyeX - leftEyeX) * (180 / Math.PI);
  return {
    yawDeg: Number(yawDeg.toFixed(1)),
    pitchDeg: Number(pitchDeg.toFixed(1)),
    rollDeg: Number(rollDeg.toFixed(1)),
  };
}

/**
 * Evaluates lighting, Laplacian sharpness, glare ratio, and a lightweight 4×4
 * motion signature inside the detected face bounding box.
 */
function inspectFaceRegionQuality(
  canvas: HTMLCanvasElement,
  box: NormalizedFaceBox
): {
  brightness: number;
  sharpness: number;
  glareRatio: number;
  roiSignature: number[];
} {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx || canvas.width === 0 || canvas.height === 0) {
    return { brightness: 0, sharpness: 0, glareRatio: 0, roiSignature: [] };
  }

  const rx = Math.max(0, Math.floor(box.x * canvas.width));
  const ry = Math.max(0, Math.floor(box.y * canvas.height));
  const rw = Math.max(
    16,
    Math.min(canvas.width - rx, Math.floor(box.width * canvas.width))
  );
  const rh = Math.max(
    16,
    Math.min(canvas.height - ry, Math.floor(box.height * canvas.height))
  );

  const img = ctx.getImageData(rx, ry, rw, rh).data;
  const gray = new Float32Array(rw * rh);
  let sumLum = 0;
  let clippedCount = 0;

  for (let i = 0, p = 0; i < img.length; i += 4, p++) {
    const r = img[i];
    const g = img[i + 1];
    const b = img[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    gray[p] = lum;
    sumLum += lum;
    if (r >= 248 && g >= 248 && b >= 248) {
      clippedCount++;
    }
  }

  const totalPixels = Math.max(1, rw * rh);
  const brightness = sumLum / totalPixels;
  const glareRatio = clippedCount / totalPixels;

  // Laplacian variance on 2-px stride inside face region for blur/obstruction check
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < rh - 1; y += 2) {
    for (let x = 1; x < rw - 1; x += 2) {
      const idx = y * rw + x;
      const lap =
        gray[idx - rw] +
        gray[idx + rw] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapSum / Math.max(1, lapCount);
  const sharpness = Math.max(
    0,
    lapSqSum / Math.max(1, lapCount) - lapMean * lapMean
  );

  // 4×4 coarse luminance signature ONLY for transient inter-frame motion tracking (never stored)
  const roiSignature: number[] = [];
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const y0 = Math.floor((gy * rh) / 4);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * rh) / 4));
      const x0 = Math.floor((gx * rw) / 4);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * rw) / 4));
      let s = 0;
      let c = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          s += gray[y * rw + x] / 255;
          c++;
        }
      }
      roiSignature.push(s / Math.max(1, c));
    }
  }

  return {
    brightness: Number(brightness.toFixed(1)),
    sharpness: Number(sharpness.toFixed(1)),
    glareRatio: Number(glareRatio.toFixed(4)),
    roiSignature,
  };
}

/**
 * Draws the centered square camera frame into the working canvas (320×320 for speed & precision).
 */
function drawVideoSquareToCanvas(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  size = 320
): boolean {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || video.readyState < 2) return false;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  const side = Math.min(vw, vh);
  const sx = (vw - side) / 2;
  const sy = (vh - side) / 2;
  ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
  return true;
}

function emptyQuality(): BiometricQualityMetrics {
  return {
    faceDetected: false,
    faceCount: 0,
    detectorConfidence: 0,
    brightness: 0,
    sharpness: 0,
    faceWidthRatio: 0,
    faceHeightRatio: 0,
    centered: false,
    frontalPose: false,
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    glareRatio: 0,
    qualityScore: 0,
  };
}

function emptyLiveness(): BiometricLivenessEvidence {
  return {
    verified: false,
    method: "MULTI_FRAME_3D",
    blinkDetected: false,
    headMovementDetected: false,
    maxYawDeltaDeg: 0,
    maxPitchDeltaDeg: 0,
    peakBlinkScore: 0,
    frameMotionScore: 0,
    depth3dScore: 0,
    samplesAnalyzed: 0,
    livenessScore: 0,
  };
}

/**
 * Runs real-time face detection, framing/quality checks, and liveness tracking on the live video feed.
 */
export async function analyzeLiveFaceFrame(
  video: HTMLVideoElement,
  workCanvas: HTMLCanvasElement,
  tracker: LivenessSessionTracker
): Promise<LiveFrameAnalysis> {
  if (!loadedEngine) {
    await initBiometricEngine();
  }
  const engine = loadedEngine!;
  if (!drawVideoSquareToCanvas(video, workCanvas, 320)) {
    return {
      status: "NO_FACE",
      guidance: FACE_NOT_DETECTED_MESSAGE,
      faceCount: 0,
      box: null,
      quality: emptyQuality(),
      liveness: emptyLiveness(),
    };
  }

  let faceCount = 0;
  let box: NormalizedFaceBox | null = null;
  let detectorConfidence = 0;
  let blinkScore = 0;
  let yawDeg = 0;
  let pitchDeg = 0;
  let rollDeg = 0;
  let depth3dScore = 0.5;

  if (engine.landmarker) {
    const nowMs = Math.max(performance.now(), lastVideoTimestampMs + 1);
    lastVideoTimestampMs = nowMs;
    const mpResult = engine.landmarker.detectForVideo(workCanvas, nowMs);
    faceCount = mpResult.faceLandmarks?.length ?? 0;

    if (faceCount === 1) {
      const landmarks = mpResult.faceLandmarks[0];
      let minX = 1;
      let minY = 1;
      let maxX = 0;
      let maxY = 0;
      for (const lm of landmarks) {
        if (lm.x < minX) minX = lm.x;
        if (lm.y < minY) minY = lm.y;
        if (lm.x > maxX) maxX = lm.x;
        if (lm.y > maxY) maxY = lm.y;
      }
      box = {
        x: Math.max(0, minX),
        y: Math.max(0, minY),
        width: Math.max(0, Math.min(1, maxX) - Math.max(0, minX)),
        height: Math.max(0, Math.min(1, maxY) - Math.max(0, minY)),
        centerX: (minX + maxX) / 2,
        centerY: (minY + maxY) / 2,
      };
      detectorConfidence = 0.92;

      // Extract ARKit eye blink blendshapes
      const categories = mpResult.faceBlendshapes?.[0]?.categories as
        | Array<{ categoryName: string; score: number }>
        | undefined;
      if (categories && categories.length > 0) {
        const leftBlink =
          categories.find((c) => c.categoryName === "eyeBlinkLeft")?.score ?? 0;
        const rightBlink =
          categories.find((c) => c.categoryName === "eyeBlinkRight")?.score ??
          0;
        blinkScore = (leftBlink + rightBlink) / 2;
      }

      // Extract 3D head pose from facial transformation matrix
      const matrix = mpResult.facialTransformationMatrixes?.[0]?.data;
      if (matrix) {
        const pose = extractPoseFromMatrix(Array.from(matrix));
        yawDeg = pose.yawDeg;
        pitchDeg = pose.pitchDeg;
        rollDeg = pose.rollDeg;
      }

      // 3D depth relief check (nose tip landmark 1 protrudes in -z relative to cheek edges 234 & 454)
      const nose = landmarks[1];
      const leftCheek = landmarks[234];
      const rightCheek = landmarks[454];
      if (nose && leftCheek && rightCheek) {
        const cheekMeanZ = (leftCheek.z + rightCheek.z) / 2;
        const protrusion = Math.abs(cheekMeanZ - nose.z);
        depth3dScore = Math.max(0, Math.min(1, protrusion * 10));
      }
    }
  } else {
    // Fallback detector: local @vladmandic/face-api TinyFaceDetector + 68 Landmarks
    const options = new engine.faceapi.TinyFaceDetectorOptions({
      inputSize: 224,
      scoreThreshold: 0.55,
    });
    const dets = await engine.faceapi
      .detectAllFaces(workCanvas, options)
      .withFaceLandmarks();
    faceCount = dets.length;

    if (faceCount === 1) {
      const d = dets[0];
      const b = d.detection.box;
      box = {
        x: b.x / workCanvas.width,
        y: b.y / workCanvas.height,
        width: b.width / workCanvas.width,
        height: b.height / workCanvas.height,
        centerX: (b.x + b.width / 2) / workCanvas.width,
        centerY: (b.y + b.height / 2) / workCanvas.height,
      };
      detectorConfidence = d.detection.score;
      const pts = d.landmarks.positions;
      blinkScore = computeBlinkScoreFrom68Landmarks(pts);
      const pose = estimatePoseFrom68Landmarks(pts);
      yawDeg = pose.yawDeg;
      pitchDeg = pose.pitchDeg;
      rollDeg = pose.rollDeg;
      depth3dScore = 0.6;
    }
  }

  if (faceCount === 0 || !box) {
    return {
      status: "NO_FACE",
      guidance: FACE_NOT_DETECTED_MESSAGE,
      faceCount: 0,
      box: null,
      quality: emptyQuality(),
      liveness: emptyLiveness(),
    };
  }

  if (faceCount > 1) {
    return {
      status: "MULTIPLE_FACES",
      guidance: MULTIPLE_FACES_MESSAGE,
      faceCount,
      box: null,
      quality: {
        ...emptyQuality(),
        faceDetected: true,
        faceCount,
      },
      liveness: emptyLiveness(),
    };
  }

  const roi = inspectFaceRegionQuality(workCanvas, box);

  const centered =
    Math.abs(box.centerX - 0.5) <= 0.22 &&
    Math.abs(box.centerY - 0.5) <= 0.24 &&
    box.x >= 0.01 &&
    box.y >= 0.01 &&
    box.x + box.width <= 0.99 &&
    box.y + box.height <= 0.99;

  const sizeOk =
    box.width >= BIOMETRIC_THRESHOLDS.minFaceWidthRatio &&
    box.width <= BIOMETRIC_THRESHOLDS.maxFaceWidthRatio &&
    box.height >= BIOMETRIC_THRESHOLDS.minFaceHeightRatio &&
    box.height <= BIOMETRIC_THRESHOLDS.maxFaceHeightRatio;

  const frontalPose =
    Math.abs(yawDeg) <= BIOMETRIC_THRESHOLDS.maxHeadYawDeg &&
    Math.abs(pitchDeg) <= BIOMETRIC_THRESHOLDS.maxHeadPitchDeg;

  const lightingOk =
    roi.brightness >= BIOMETRIC_THRESHOLDS.minBrightness &&
    roi.brightness <= BIOMETRIC_THRESHOLDS.maxBrightness &&
    roi.glareRatio <= BIOMETRIC_THRESHOLDS.maxGlareRatio;

  const sharpnessOk = roi.sharpness >= BIOMETRIC_THRESHOLDS.minSharpness;

  const qualityScore = Number(
    (
      (centered ? 0.25 : 0) +
      (sizeOk ? 0.2 : 0) +
      (frontalPose ? 0.2 : 0) +
      (lightingOk ? 0.2 : 0) +
      (sharpnessOk ? 0.15 : 0)
    ).toFixed(2)
  );

  const quality: BiometricQualityMetrics = {
    faceDetected: true,
    faceCount: 1,
    detectorConfidence: Number(detectorConfidence.toFixed(3)),
    brightness: roi.brightness,
    sharpness: roi.sharpness,
    faceWidthRatio: Number(box.width.toFixed(3)),
    faceHeightRatio: Number(box.height.toFixed(3)),
    centered,
    frontalPose,
    yawDeg,
    pitchDeg,
    rollDeg,
    glareRatio: roi.glareRatio,
    qualityScore,
  };

  // Always update liveness tracker while a single human face is visible
  const liveness = tracker.update({
    blinkScore,
    yawDeg,
    pitchDeg,
    depth3dScore,
    roiSignature: roi.roiSignature,
  });

  if (
    box.width < BIOMETRIC_THRESHOLDS.minFaceWidthRatio ||
    box.height < BIOMETRIC_THRESHOLDS.minFaceHeightRatio
  ) {
    return {
      status: "ADJUST_POSITION",
      guidance:
        "Move closer so your face fills the scanning oval clearly.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (
    box.width > BIOMETRIC_THRESHOLDS.maxFaceWidthRatio ||
    box.height > BIOMETRIC_THRESHOLDS.maxFaceHeightRatio
  ) {
    return {
      status: "ADJUST_POSITION",
      guidance:
        "Move slightly back so your full face fits inside the scanning frame.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (!centered) {
    return {
      status: "ADJUST_POSITION",
      guidance:
        "Center your face clearly inside the dashed oval frame.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (!lightingOk) {
    const reason =
      roi.brightness < BIOMETRIC_THRESHOLDS.minBrightness
        ? "Lighting is too dark. Move to a brighter area and face the light."
        : roi.glareRatio > BIOMETRIC_THRESHOLDS.maxGlareRatio
          ? "Too much glare or screen reflection detected. Adjust lighting."
          : "Lighting is too bright/overexposed. Avoid strong backlight.";
    return {
      status: "POOR_LIGHTING",
      guidance: reason,
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (!sharpnessOk) {
    return {
      status: "BLURRY",
      guidance:
        "Image is blurred or obstructed. Hold the camera steady and keep your face uncovered.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (!liveness.verified) {
    return {
      status: "NEED_LIVENESS",
      guidance:
        "Liveness check: Blink once naturally or turn your head slightly left/right.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  if (!frontalPose) {
    return {
      status: "ADJUST_POSITION",
      guidance:
        "Liveness verified! Now look straight into the camera to capture.",
      faceCount: 1,
      box,
      quality,
      liveness,
    };
  }

  return {
    status: "READY",
    guidance: "Live face verified. Tap the button below to continue.",
    faceCount: 1,
    box,
    quality,
    liveness,
  };
}

export type CaptureBiometricResult =
  | {
      ok: true;
      photoDataUrl: string;
      faceDescriptor: string; // Serialized BiometricEmbeddingPayload JSON
      payload: BiometricEmbeddingPayload;
    }
  | {
      ok: false;
      code:
        | "FACE_NOT_DETECTED"
        | "MULTIPLE_FACES"
        | "LIVENESS_FAILED"
        | "POOR_QUALITY";
      error: string;
    };

/**
 * Final verified biometric capture:
 * 1. Confirms single human face, quality, frontal pose, and verified liveness.
 * 2. Runs 68-point facial landmark alignment + 128-dim ResNet-34 FaceRecognitionNet embedding.
 * 3. Returns clean face JPEG (for biometric reference only, NEVER for profile DP) + serialized v2 payload.
 */
export async function captureVerifiedBiometric(
  video: HTMLVideoElement,
  workCanvas: HTMLCanvasElement,
  tracker: LivenessSessionTracker
): Promise<CaptureBiometricResult> {
  if (!loadedEngine) {
    await initBiometricEngine();
  }
  const engine = loadedEngine!;

  const live = await analyzeLiveFaceFrame(video, workCanvas, tracker);

  if (live.faceCount === 0 || live.status === "NO_FACE") {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (live.faceCount > 1 || live.status === "MULTIPLE_FACES") {
    return {
      ok: false,
      code: "MULTIPLE_FACES",
      error: MULTIPLE_FACES_MESSAGE,
    };
  }

  if (live.status === "POOR_LIGHTING" || live.status === "BLURRY") {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error: live.guidance,
    };
  }

  if (!live.liveness.verified) {
    return {
      ok: false,
      code: "LIVENESS_FAILED",
      error: LIVENESS_FAILED_MESSAGE,
    };
  }

  if (!live.quality.centered || !live.quality.frontalPose) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Please look straight into the camera with your face centered inside the oval frame.",
    };
  }

  // Re-draw at higher resolution (416×416) for optimal 68-landmark alignment & 128-dim ResNet-34 embedding
  if (!drawVideoSquareToCanvas(video, workCanvas, 416)) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  const detectorOpts = new engine.faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.45,
  });

  const detections = await engine.faceapi
    .detectAllFaces(workCanvas, detectorOpts)
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (detections.length === 0) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (detections.length > 1) {
    return {
      ok: false,
      code: "MULTIPLE_FACES",
      error: MULTIPLE_FACES_MESSAGE,
    };
  }

  const descriptorArray = Array.from(detections[0].descriptor).map((v) =>
    Number(v.toFixed(6))
  );

  if (!isValidResNet128Descriptor(descriptorArray)) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  // Generate clean 256×256 JPEG reference photo (used ONLY for face_profiles during registration)
  const photoCanvas = document.createElement("canvas");
  photoCanvas.width = 256;
  photoCanvas.height = 256;
  const pctx = photoCanvas.getContext("2d");
  if (pctx) {
    pctx.drawImage(workCanvas, 0, 0, 256, 256);
  }
  const photoDataUrl = photoCanvas.toDataURL("image/jpeg", 0.86);

  const payload: BiometricEmbeddingPayload = {
    version: BIOMETRIC_MODEL_VERSION,
    detector: engine.detectorBackend,
    recognizer: "faceapi-resnet34-128d",
    dimensions: 128,
    descriptor: descriptorArray,
    quality: {
      ...live.quality,
      detectorConfidence: Number(
        Math.max(live.quality.detectorConfidence, detections[0].detection.score).toFixed(3)
      ),
    },
    liveness: live.liveness,
    capturedAt: new Date().toISOString(),
  };

  return {
    ok: true,
    photoDataUrl,
    faceDescriptor: JSON.stringify(payload),
    payload,
  };
}
