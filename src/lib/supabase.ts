import { createClient } from "@supabase/supabase-js";

/**
 * Server-only Supabase client using the Service Role key for private Storage
 * bucket operations (employee profile photos, face references, safety passes).
 * NEVER import this file in client components.
 */
export function getSupabaseAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return null;
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function uploadPrivateImageIfConfigured(params: {
  bucket: "profile-photos" | "face-profiles" | "safety-passes";
  path: string;
  dataUrl: string;
}): Promise<string | null> {
  const client = getSupabaseAdminClient();
  if (!client) return null;

  const match = params.dataUrl.match(
    /^data:(image\/(?:png|jpe?g|webp|gif));base64,(.+)$/i
  );
  if (!match) return null;

  const contentType = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");

  const { error } = await client.storage
    .from(params.bucket)
    .upload(params.path, buffer, {
      contentType,
      upsert: true,
    });

  if (error) {
    console.warn(`[Supabase Storage] Upload skipped (${params.bucket}/${params.path}):`, error.message);
    return null;
  }

  return `${params.bucket}/${params.path}`;
}
