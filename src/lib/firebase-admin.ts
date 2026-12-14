import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import {
  getMessaging,
  type Messaging,
  type MulticastMessage,
} from "firebase-admin/messaging";
import { ANDROID_APPROVAL_CHANNEL_ID } from "./push-notifications-types";

interface ParsedFirebaseServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface FirebaseAdminConfigStatus {
  configured: boolean;
  projectId: string | null;
  missingVars: string[];
  planNote: string;
}

export interface FcmTokenSendOutcome {
  token: string;
  success: boolean;
  messageId?: string;
  errorCode?: string;
  errorMessage?: string;
}

export type FcmMulticastSender = (params: {
  tokens: string[];
  title: string;
  body: string;
  eventKey: string;
  data: Record<string, string>;
}) => Promise<FcmTokenSendOutcome[]>;

function parseServiceAccountFromEnv(): {
  account: ParsedFirebaseServiceAccount | null;
  missingVars: string[];
} {
  // Option A: Single JSON env var (`FIREBASE_SERVICE_ACCOUNT_JSON`)
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const projectId = String(parsed.project_id || "").trim();
      const clientEmail = String(parsed.client_email || "").trim();
      const privateKey = String(parsed.private_key || "")
        .replace(/\\n/g, "\n")
        .trim();
      if (projectId && clientEmail && privateKey) {
        return {
          account: { projectId, clientEmail, privateKey },
          missingVars: [],
        };
      }
    } catch {
      // Fall through to individual env vars without logging secret content
    }
  }

  // Option B: Three dedicated Vercel server-only env vars (recommended)
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || "";
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() || "";
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || "")
    .replace(/\\n/g, "\n")
    .trim();

  const missingVars: string[] = [];
  if (!projectId) missingVars.push("FIREBASE_PROJECT_ID");
  if (!clientEmail) missingVars.push("FIREBASE_CLIENT_EMAIL");
  if (!privateKey) missingVars.push("FIREBASE_PRIVATE_KEY");

  if (missingVars.length > 0) {
    return { account: null, missingVars };
  }

  return {
    account: { projectId, clientEmail, privateKey },
    missingVars: [],
  };
}

export function getFirebaseAdminConfigStatus(): FirebaseAdminConfigStatus {
  const { account, missingVars } = parseServiceAccountFromEnv();
  return {
    configured: Boolean(account),
    projectId: account?.projectId ?? null,
    missingVars,
    planNote:
      "Firebase Cloud Messaging HTTP v1 via Firebase Admin SDK (Spark Free Plan — ₹0 messaging cost)",
  };
}

let cachedApp: App | null = null;

function getOrCreateFirebaseApp(): App | null {
  if (cachedApp) return cachedApp;
  const { account } = parseServiceAccountFromEnv();
  if (!account) return null;

  const existing = getApps().find((a) => a.name === "dms-fcm-admin");
  if (existing) {
    cachedApp = existing;
    return cachedApp;
  }

  cachedApp = initializeApp(
    {
      credential: cert({
        projectId: account.projectId,
        clientEmail: account.clientEmail,
        privateKey: account.privateKey,
      }),
      projectId: account.projectId,
    },
    "dms-fcm-admin"
  );
  return cachedApp;
}

export function getFirebaseMessagingClient(): Messaging | null {
  const app = getOrCreateFirebaseApp();
  return app ? getMessaging(app) : null;
}

/**
 * Sends an Android high-priority FCM HTTP v1 multicast notification directly
 * through Firebase Admin SDK (free on Firebase Spark plan — zero legacy server keys).
 */
export const sendFcmMulticastViaFirebaseAdmin: FcmMulticastSender = async ({
  tokens,
  title,
  body,
  eventKey,
  data,
}) => {
  const messaging = getFirebaseMessagingClient();
  if (!messaging) {
    return tokens.map((token) => ({
      token,
      success: false,
      errorCode: "fcm/not-configured",
      errorMessage: "Firebase Admin SDK credentials are not configured.",
    }));
  }

  const outcomes: FcmTokenSendOutcome[] = [];

  // FCM sendEachForMulticast supports up to 500 tokens per batch
  const BATCH_SIZE = 500;
  for (let i = 0; i < tokens.length; i += BATCH_SIZE) {
    const batch = tokens.slice(i, i + BATCH_SIZE);
    const message: MulticastMessage = {
      tokens: batch,
      notification: {
        title,
        body,
      },
      data: {
        ...data,
        eventKey,
        title,
        body,
      },
      android: {
        priority: "high",
        collapseKey: eventKey.slice(0, 64),
        notification: {
          channelId: ANDROID_APPROVAL_CHANNEL_ID,
          sound: "default",
          defaultVibrateTimings: true,
          visibility: "public",
          tag: eventKey.slice(0, 64),
        },
      },
    };

    const batchRes = await messaging.sendEachForMulticast(message);
    batchRes.responses.forEach((resp, idx) => {
      const tok = batch[idx];
      if (resp.success) {
        outcomes.push({
          token: tok,
          success: true,
          messageId: resp.messageId,
        });
      } else {
        outcomes.push({
          token: tok,
          success: false,
          errorCode: resp.error?.code || "messaging/unknown-error",
          errorMessage: resp.error?.message || "FCM delivery failed.",
        });
      }
    });
  }

  return outcomes;
};
