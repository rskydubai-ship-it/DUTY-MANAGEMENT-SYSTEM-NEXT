// =============================================================================
// Biometric Face Recognition Core (Shared Pure TypeScript — Zero DOM/Node I/O)
// Architecture:
//   - Detector & 3D Landmarks/Liveness: Google MediaPipe FaceLandmarker (Apache 2.0)
//   - Recognition Embedding: ResNet-34 128-dim FaceRecognitionNet via @vladmandic/face-api (MIT)
//   - Server-side 1:1 and 1:N matching with Euclidean distance + cosine guard + ambiguity margin
// =============================================================================

export const BIOMETRIC_MODEL_VERSION = "mediapipe-faceapi-resnet34-128d-v2" as const;
export const BIOMETRIC_EMBEDDING_DIM = 128 as const;

// Exact required user-facing messages
export const FACE_NOT_RECOGNIZED_MESSAGE =
  "Face Not Recognized. Please ensure you are registered and position your face correctly within the scanning frame.";

export const FACE_NOT_DETECTED_MESSAGE =
  "Face Not Detected. Please position your face clearly within the scanning frame and try again.";

export const MULTIPLE_FACES_MESSAGE =
  "Multiple faces detected in the camera frame. Please ensure only one face is visible within the scanning frame and try again.";

export const LIVENESS_FAILED_MESSAGE =
  "Live person verification could not be confirmed. Please blink naturally or gently turn your head in front of the live camera.";

export const LEGACY_PROFILE_REENROLL_MESSAGE =
  "Your face profile was captured with an older system version and must be upgraded. Please ask your Administrator to enable Re-register for your SP Number.";

// Calibrated ResNet-34 128-dim L2 Euclidean distance & cosine similarity thresholds
// Standard LFW ResNet-34: same-person ~0.20–0.44, different-person ~0.58–0.92.
// Stricter operating points chosen to minimize False Acceptance Rate (FAR) in 1:N attendance.
export const BIOMETRIC_THRESHOLDS = {
  /** Max Euclidean distance for 1:1 verification (when SP Number is supplied) */
  maxDistance1To1: 0.50,
  /** Max Euclidean distance for 1:N identification (camera-only lookup across all employees) */
  maxDistance1ToN: 0.48,
  /** Minimum cosine similarity sanity check for any positive match */
  minCosineSimilarity: 0.72,
  /** In 1:N identification, minimum gap between best and second-best match unless best is ultra-confident */
  min1ToNDistanceMargin: 0.05,
  /** Ultra-confident distance below which margin check is waived */
  ultraConfidentDistance: 0.36,
  /** Ultra-strict distance used to warn/prevent duplicate cross-SP biometric enrollment */
  duplicateBiometricDistance: 0.38,
  /** Minimum detector confidence */
  minDetectorConfidence: 0.55,
  /** Quality bounds */
  minBrightness: 36,
  maxBrightness: 228,
  minSharpness: 16,
  minFaceWidthRatio: 0.18,
  maxFaceWidthRatio: 0.88,
  minFaceHeightRatio: 0.20,
  maxFaceHeightRatio: 0.90,
  maxHeadYawDeg: 28,
  maxHeadPitchDeg: 25,
  maxGlareRatio: 0.22,
  /** Liveness bounds */
  minLivenessScoreAttendance: 0.65,
  minLivenessScoreRegistration: 0.55,
  minFramesAnalyzed: 3,
  minMotionDelta: 0.0015,
} as const;

export interface BiometricQualityMetrics {
  faceDetected: boolean;
  faceCount: number;
  detectorConfidence: number; // 0..1
  brightness: number; // 0..255 mean ROI luminance
  sharpness: number; // Laplacian variance proxy
  faceWidthRatio: number; // 0..1 relative to frame width
  faceHeightRatio: number; // 0..1 relative to frame height
  centered: boolean;
  frontalPose: boolean;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  glareRatio: number; // 0..1 fraction of clipped bright pixels in ROI
  qualityScore: number; // 0..1 aggregate score
}

export interface BiometricLivenessEvidence {
  verified: boolean;
  method: "BLINK" | "HEAD_TURN" | "BLINK_AND_HEAD_TURN" | "MULTI_FRAME_3D";
  blinkDetected: boolean;
  headMovementDetected: boolean;
  maxYawDeltaDeg: number;
  maxPitchDeltaDeg: number;
  peakBlinkScore: number;
  frameMotionScore: number;
  depth3dScore: number; // Non-planar 3D facial geometry score (0..1)
  samplesAnalyzed: number;
  livenessScore: number; // 0..1 aggregate score
}

export interface BiometricEmbeddingPayload {
  version: typeof BIOMETRIC_MODEL_VERSION;
  detector: "mediapipe-face-landmarker" | "faceapi-tiny-detector";
  recognizer: "faceapi-resnet34-128d";
  dimensions: 128;
  descriptor: number[];
  quality: BiometricQualityMetrics;
  liveness: BiometricLivenessEvidence;
  capturedAt: string;
}

export type ParsedBiometricRecord =
  | {
      format: "RESNET34_128D_V2";
      descriptor: number[];
      payload: BiometricEmbeddingPayload | null;
    }
  | {
      format: "LEGACY_V1_GRID";
      descriptor: number[];
    }
  | {
      format: "INVALID";
      reason: string;
    };

/**
 * Validates that a 128-dim ResNet-34 embedding is mathematically genuine:
 * - Exactly 128 finite numbers
 * - Reasonable L2 norm (ResNet-34 descriptors typically have norm ~0.95–1.35; allow 0.25–4.0)
 * - Contains both negative and positive dimensions (distinguishes neural embeddings from positive pixel grids)
 */
export function isValidResNet128Descriptor(vec: unknown): vec is number[] {
  if (!Array.isArray(vec) || vec.length !== BIOMETRIC_EMBEDDING_DIM) {
    return false;
  }
  let sumSq = 0;
  let hasPositive = false;
  let hasNegative = false;
  for (let i = 0; i < BIOMETRIC_EMBEDDING_DIM; i++) {
    const n = Number(vec[i]);
    if (!Number.isFinite(n) || Math.abs(n) > 10) {
      return false;
    }
    if (n > 0.0001) hasPositive = true;
    if (n < -0.0001) hasNegative = true;
    sumSq += n * n;
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 0.25 || norm > 4.0) {
    return false;
  }
  return hasPositive && hasNegative;
}

/**
 * Parses a stored `face_profiles.face_descriptor` column or incoming request payload.
 * Strictly separates upgraded v2 128-dim ResNet-34 embeddings from legacy 64-dim brightness grids.
 */
export function parseBiometricRecord(raw: unknown): ParsedBiometricRecord {
  if (raw == null || raw === "") {
    return { format: "INVALID", reason: "Empty biometric descriptor." };
  }

  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { format: "INVALID", reason: "Malformed JSON biometric payload." };
    }
  }

  // Case 1: Structured v2 BiometricEmbeddingPayload envelope
  if (
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).version === BIOMETRIC_MODEL_VERSION
  ) {
    const obj = parsed as Partial<BiometricEmbeddingPayload>;
    if (!isValidResNet128Descriptor(obj.descriptor)) {
      return {
        format: "INVALID",
        reason: "Invalid 128-dimensional biometric embedding values.",
      };
    }
    const normalizedDescriptor = obj.descriptor.map((v) =>
      Number(Number(v).toFixed(6))
    );
    return {
      format: "RESNET34_128D_V2",
      descriptor: normalizedDescriptor,
      payload: {
        version: BIOMETRIC_MODEL_VERSION,
        detector:
          obj.detector === "faceapi-tiny-detector"
            ? "faceapi-tiny-detector"
            : "mediapipe-face-landmarker",
        recognizer: "faceapi-resnet34-128d",
        dimensions: 128,
        descriptor: normalizedDescriptor,
        quality: obj.quality as BiometricQualityMetrics,
        liveness: obj.liveness as BiometricLivenessEvidence,
        capturedAt:
          typeof obj.capturedAt === "string"
            ? obj.capturedAt
            : new Date().toISOString(),
      },
    };
  }

  // Case 2: Raw 128-dim float array (v2 embedding without envelope)
  if (Array.isArray(parsed) && parsed.length === BIOMETRIC_EMBEDDING_DIM) {
    if (!isValidResNet128Descriptor(parsed)) {
      return {
        format: "INVALID",
        reason: "Degenerate 128-dimensional vector.",
      };
    }
    return {
      format: "RESNET34_128D_V2",
      descriptor: parsed.map((v) => Number(Number(v).toFixed(6))),
      payload: null,
    };
  }

  // Case 3: Legacy 64-dim brightness grid from pre-upgrade registrations
  if (Array.isArray(parsed) && parsed.length === 64) {
    const nums = parsed.map(Number);
    if (nums.every((n) => Number.isFinite(n))) {
      return {
        format: "LEGACY_V1_GRID",
        descriptor: nums,
      };
    }
  }

  return {
    format: "INVALID",
    reason: "Unsupported biometric descriptor format or dimension.",
  };
}

/**
 * Standard Euclidean (L2) distance between two equal-length biometric embeddings.
 * Lower is more similar (0.0 = identical).
 */
export function computeEuclideanDistance(
  vecA: readonly number[],
  vecB: readonly number[]
): number {
  if (vecA.length !== vecB.length || vecA.length === 0) {
    return Number.POSITIVE_INFINITY;
  }
  let sumSq = 0;
  for (let i = 0; i < vecA.length; i++) {
    const d = vecA[i] - vecB[i];
    sumSq += d * d;
  }
  return Math.sqrt(sumSq);
}

/**
 * Standard Cosine Similarity between two equal-length biometric embeddings (-1..1).
 * Higher is more similar (1.0 = identical direction).
 */
export function computeCosineSimilarity(
  vecA: readonly number[],
  vecB: readonly number[]
): number {
  if (vecA.length !== vecB.length || vecA.length === 0) {
    return 0;
  }
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    dot += vecA[i] * vecB[i];
    magA += vecA[i] * vecA[i];
    magB += vecB[i] * vecB[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/**
 * Converts a ResNet-34 Euclidean distance into a human-readable match confidence percentage.
 * Distance 0.0 -> 100%, 0.35 -> ~82%, 0.50 -> ~68%, >= 0.90 -> 0%.
 */
export function distanceToConfidencePercent(distance: number): number {
  if (!Number.isFinite(distance) || distance < 0) return 0;
  const clamped = Math.max(0, Math.min(1, 1 - distance * 0.64));
  return Number((clamped * 100).toFixed(1));
}

export interface ProbeValidationResult {
  ok: boolean;
  code?:
    | "FACE_NOT_DETECTED"
    | "MULTIPLE_FACES"
    | "POOR_QUALITY"
    | "LIVENESS_FAILED"
    | "INVALID_EMBEDDING";
  error?: string;
  descriptor?: number[];
  payload?: BiometricEmbeddingPayload;
}

/**
 * Server-side validation of an incoming biometric capture probe before
 * enrollment (REGISTER) or attendance verification (DUTY_IN / DUTY_OUT).
 */
export function validateBiometricProbe(
  rawProbe: unknown,
  purpose: "REGISTER" | "ATTENDANCE"
): ProbeValidationResult {
  const parsed = parseBiometricRecord(rawProbe);
  if (parsed.format !== "RESNET34_128D_V2" || !parsed.payload) {
    return {
      ok: false,
      code: "INVALID_EMBEDDING",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  const { quality, liveness } = parsed.payload;
  if (!quality || typeof quality !== "object") {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (!quality.faceDetected || quality.faceCount <= 0) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (quality.faceCount > 1) {
    return {
      ok: false,
      code: "MULTIPLE_FACES",
      error: MULTIPLE_FACES_MESSAGE,
    };
  }

  if (
    !Number.isFinite(quality.detectorConfidence) ||
    quality.detectorConfidence < BIOMETRIC_THRESHOLDS.minDetectorConfidence
  ) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (
    !Number.isFinite(quality.brightness) ||
    quality.brightness < BIOMETRIC_THRESHOLDS.minBrightness
  ) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Lighting is too dark to verify your face clearly. Please move to a better-lit area and try again.",
    };
  }

  if (quality.brightness > BIOMETRIC_THRESHOLDS.maxBrightness) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Lighting is too bright or washed out. Avoid direct glare behind or onto your face and try again.",
    };
  }

  if (
    !Number.isFinite(quality.sharpness) ||
    quality.sharpness < BIOMETRIC_THRESHOLDS.minSharpness
  ) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Camera image is too blurry or obstructed. Clean the lens, hold steady, and try again.",
    };
  }

  if (
    !Number.isFinite(quality.faceWidthRatio) ||
    quality.faceWidthRatio < BIOMETRIC_THRESHOLDS.minFaceWidthRatio ||
    !Number.isFinite(quality.faceHeightRatio) ||
    quality.faceHeightRatio < BIOMETRIC_THRESHOLDS.minFaceHeightRatio
  ) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (
    quality.faceWidthRatio > BIOMETRIC_THRESHOLDS.maxFaceWidthRatio ||
    quality.faceHeightRatio > BIOMETRIC_THRESHOLDS.maxFaceHeightRatio
  ) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Your face is too close to the camera. Move slightly back so your full face fits inside the frame.",
    };
  }

  if (!quality.centered) {
    return {
      ok: false,
      code: "FACE_NOT_DETECTED",
      error: FACE_NOT_DETECTED_MESSAGE,
    };
  }

  if (
    !quality.frontalPose ||
    Math.abs(quality.yawDeg || 0) > BIOMETRIC_THRESHOLDS.maxHeadYawDeg ||
    Math.abs(quality.pitchDeg || 0) > BIOMETRIC_THRESHOLDS.maxHeadPitchDeg
  ) {
    return {
      ok: false,
      code: "POOR_QUALITY",
      error:
        "Please face the camera directly with your face straight inside the scanning frame.",
    };
  }

  if (
    Number.isFinite(quality.glareRatio) &&
    quality.glareRatio > BIOMETRIC_THRESHOLDS.maxGlareRatio
  ) {
    return {
      ok: false,
      code: "LIVENESS_FAILED",
      error:
        "Excessive screen reflection or glare detected. Use the live camera directly in even lighting.",
    };
  }

  // Liveness verification check
  if (!liveness || typeof liveness !== "object" || !liveness.verified) {
    return {
      ok: false,
      code: "LIVENESS_FAILED",
      error: LIVENESS_FAILED_MESSAGE,
    };
  }

  const minLivenessScore =
    purpose === "ATTENDANCE"
      ? BIOMETRIC_THRESHOLDS.minLivenessScoreAttendance
      : BIOMETRIC_THRESHOLDS.minLivenessScoreRegistration;

  if (
    !Number.isFinite(liveness.samplesAnalyzed) ||
    liveness.samplesAnalyzed < BIOMETRIC_THRESHOLDS.minFramesAnalyzed ||
    !Number.isFinite(liveness.livenessScore) ||
    liveness.livenessScore < minLivenessScore
  ) {
    return {
      ok: false,
      code: "LIVENESS_FAILED",
      error: LIVENESS_FAILED_MESSAGE,
    };
  }

  if (
    purpose === "ATTENDANCE" &&
    !liveness.blinkDetected &&
    !liveness.headMovementDetected
  ) {
    return {
      ok: false,
      code: "LIVENESS_FAILED",
      error: LIVENESS_FAILED_MESSAGE,
    };
  }

  return {
    ok: true,
    descriptor: parsed.descriptor,
    payload: parsed.payload,
  };
}

export interface StoredEmployeeBiometric {
  spNumber: string;
  faceDescriptor: string;
}

export type BiometricMatchOutcome =
  | {
      matched: true;
      spNumber: string;
      distance: number;
      cosineSimilarity: number;
      confidenceScore: string;
      secondBestDistance: number | null;
    }
  | {
      matched: false;
      code:
        | "FACE_NOT_RECOGNIZED"
        | "LEGACY_PROFILE_UPGRADE_REQUIRED"
        | "NO_REGISTERED_PROFILES";
      error: string;
      status: number;
      bestDistance: number | null;
    };

/**
 * Performs 1:1 biometric verification against a single registered employee's stored profile.
 */
export function matchBiometric1To1(
  probeDescriptor: readonly number[],
  storedRecord: StoredEmployeeBiometric | null
): BiometricMatchOutcome {
  if (!storedRecord) {
    return {
      matched: false,
      code: "FACE_NOT_RECOGNIZED",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: null,
    };
  }

  const parsed = parseBiometricRecord(storedRecord.faceDescriptor);
  if (parsed.format === "LEGACY_V1_GRID") {
    return {
      matched: false,
      code: "LEGACY_PROFILE_UPGRADE_REQUIRED",
      error: LEGACY_PROFILE_REENROLL_MESSAGE,
      status: 409,
      bestDistance: null,
    };
  }

  if (parsed.format !== "RESNET34_128D_V2") {
    return {
      matched: false,
      code: "FACE_NOT_RECOGNIZED",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: null,
    };
  }

  const distance = computeEuclideanDistance(probeDescriptor, parsed.descriptor);
  const cosine = computeCosineSimilarity(probeDescriptor, parsed.descriptor);

  if (
    distance > BIOMETRIC_THRESHOLDS.maxDistance1To1 ||
    cosine < BIOMETRIC_THRESHOLDS.minCosineSimilarity
  ) {
    return {
      matched: false,
      code: "FACE_NOT_RECOGNIZED",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: Number(distance.toFixed(4)),
    };
  }

  return {
    matched: true,
    spNumber: storedRecord.spNumber,
    distance: Number(distance.toFixed(4)),
    cosineSimilarity: Number(cosine.toFixed(4)),
    confidenceScore: `${distanceToConfidencePercent(distance)}%`,
    secondBestDistance: null,
  };
}

/**
 * Performs 1:N biometric identification across all active registered employees.
 * Never picks a low-confidence "nearest neighbor" and enforces an ambiguity margin
 * when two different employees are closely ranked.
 */
export function matchBiometric1ToN(
  probeDescriptor: readonly number[],
  candidates: readonly StoredEmployeeBiometric[]
): BiometricMatchOutcome {
  let validV2Count = 0;
  let legacyCount = 0;

  let bestSp = "";
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestCosine = -1;
  let secondBestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of candidates) {
    const parsed = parseBiometricRecord(candidate.faceDescriptor);
    if (parsed.format === "LEGACY_V1_GRID") {
      legacyCount++;
      continue;
    }
    if (parsed.format !== "RESNET34_128D_V2") {
      continue;
    }

    validV2Count++;
    const distance = computeEuclideanDistance(
      probeDescriptor,
      parsed.descriptor
    );
    const cosine = computeCosineSimilarity(probeDescriptor, parsed.descriptor);

    if (distance < bestDistance) {
      secondBestDistance = bestDistance;
      bestDistance = distance;
      bestCosine = cosine;
      bestSp = candidate.spNumber;
    } else if (distance < secondBestDistance) {
      secondBestDistance = distance;
    }
  }

  if (validV2Count === 0) {
    if (legacyCount > 0) {
      return {
        matched: false,
        code: "LEGACY_PROFILE_UPGRADE_REQUIRED",
        error: LEGACY_PROFILE_REENROLL_MESSAGE,
        status: 409,
        bestDistance: null,
      };
    }
    return {
      matched: false,
      code: "NO_REGISTERED_PROFILES",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: null,
    };
  }

  const meetsThreshold =
    bestDistance <= BIOMETRIC_THRESHOLDS.maxDistance1ToN &&
    bestCosine >= BIOMETRIC_THRESHOLDS.minCosineSimilarity;

  if (!meetsThreshold || !bestSp) {
    return {
      matched: false,
      code: "FACE_NOT_RECOGNIZED",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: Number.isFinite(bestDistance)
        ? Number(bestDistance.toFixed(4))
        : null,
    };
  }

  // Ambiguity guard: if a second employee is nearly as close and the best match isn't ultra-confident, reject
  if (
    Number.isFinite(secondBestDistance) &&
    bestDistance > BIOMETRIC_THRESHOLDS.ultraConfidentDistance &&
    secondBestDistance - bestDistance < BIOMETRIC_THRESHOLDS.min1ToNDistanceMargin
  ) {
    return {
      matched: false,
      code: "FACE_NOT_RECOGNIZED",
      error: FACE_NOT_RECOGNIZED_MESSAGE,
      status: 401,
      bestDistance: Number(bestDistance.toFixed(4)),
    };
  }

  return {
    matched: true,
    spNumber: bestSp,
    distance: Number(bestDistance.toFixed(4)),
    cosineSimilarity: Number(bestCosine.toFixed(4)),
    confidenceScore: `${distanceToConfidencePercent(bestDistance)}%`,
    secondBestDistance: Number.isFinite(secondBestDistance)
      ? Number(secondBestDistance.toFixed(4))
      : null,
  };
}

/**
 * Checks whether a new biometric embedding strongly collides with a different
 * active registered employee (prevents duplicate biometric associations).
 */
export function findDuplicateBiometricOwner(
  probeDescriptor: readonly number[],
  excludeSpNumber: string,
  candidates: readonly StoredEmployeeBiometric[]
): { spNumber: string; distance: number } | null {
  const excluded = excludeSpNumber.trim().toUpperCase();
  for (const candidate of candidates) {
    if (candidate.spNumber.trim().toUpperCase() === excluded) continue;
    const parsed = parseBiometricRecord(candidate.faceDescriptor);
    if (parsed.format !== "RESNET34_128D_V2") continue;
    const distance = computeEuclideanDistance(
      probeDescriptor,
      parsed.descriptor
    );
    const cosine = computeCosineSimilarity(probeDescriptor, parsed.descriptor);
    if (
      distance <= BIOMETRIC_THRESHOLDS.duplicateBiometricDistance &&
      cosine >= 0.80
    ) {
      return {
        spNumber: candidate.spNumber,
        distance: Number(distance.toFixed(4)),
      };
    }
  }
  return null;
}

/**
 * Strips any legacy registration face image that was mistakenly auto-copied into
 * `employees.profile_photo_url` before strict DP separation, without deleting DB rows.
 */
export function resolveIndependentProfilePhotoUrl(
  profilePhotoUrl: string | null | undefined,
  faceReferencePhotoData: string | null | undefined
): string | null {
  if (!profilePhotoUrl || !profilePhotoUrl.trim()) {
    return null;
  }
  if (
    faceReferencePhotoData &&
    faceReferencePhotoData.trim() &&
    profilePhotoUrl.trim() === faceReferencePhotoData.trim()
  ) {
    return null;
  }
  return profilePhotoUrl;
}
