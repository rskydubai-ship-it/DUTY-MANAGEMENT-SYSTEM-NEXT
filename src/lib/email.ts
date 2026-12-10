import nodemailer from "nodemailer";

export type EmailProviderKind = "RESEND" | "SMTP" | "NONE";

export function detectEmailProvider(): EmailProviderKind {
  if (process.env.RESEND_API_KEY?.trim()) {
    return "RESEND";
  }
  if (process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim()) {
    return "SMTP";
  }
  return "NONE";
}

export function isEmailTransportConfigured(): boolean {
  return detectEmailProvider() !== "NONE";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function sendAdminPasswordResetEmail(params: {
  to: string;
  adminName: string;
  resetUrl: string;
  expiresMinutes?: number;
}): Promise<{ provider: EmailProviderKind; messageId: string }> {
  const provider = detectEmailProvider();
  if (provider === "NONE") {
    throw new Error("EMAIL_TRANSPORT_NOT_CONFIGURED");
  }

  const expiresMinutes = params.expiresMinutes ?? 30;
  const subject = "Duty Management System — Admin Password Reset";
  const safeName = escapeHtml(params.adminName || "Administrator");
  const safeUrl = escapeHtml(params.resetUrl);

  const textBody = [
    `Hello ${params.adminName || "Administrator"},`,
    "",
    "We received a request to reset your Duty Management System Administrator password.",
    "",
    `Use this secure single-use link (valid for ${expiresMinutes} minutes):`,
    params.resetUrl,
    "",
    "If you did not request this password reset, you can safely ignore this email and your current password will remain unchanged.",
    "",
    "— Duty Management System Security",
  ].join("\n");

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; background: #f8fafc; color: #0f172a;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px;">
        <h2 style="margin: 0 0 8px; font-size: 20px; color: #0b1630;">Admin Password Reset</h2>
        <p style="margin: 0 0 16px; font-size: 14px; color: #475569;">
          Hello <strong>${safeName}</strong>,
        </p>
        <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #334155;">
          We received a request to reset your Duty Management System administrator password. Click the secure button below to create a new password:
        </p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${safeUrl}" style="display: inline-block; background: linear-gradient(135deg, #0b1630, #1d4ed8); color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 24px; border-radius: 12px;">
            Reset Admin Password
          </a>
        </div>
        <p style="margin: 0 0 12px; font-size: 12px; color: #64748b;">
          This link is <strong>single-use</strong> and expires in <strong>${expiresMinutes} minutes</strong>.
        </p>
        <p style="margin: 0 0 16px; font-size: 12px; color: #64748b; word-break: break-all;">
          If the button does not work, copy and paste this link into your browser:<br />
          <a href="${safeUrl}" style="color: #0284c7;">${safeUrl}</a>
        </p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 18px 0;" />
        <p style="margin: 0; font-size: 11px; color: #94a3b8;">
          If you did not request a password reset, please ignore this email. Your current administrator password has not been changed.
        </p>
      </div>
    </div>
  `;

  if (provider === "RESEND") {
    const apiKey = process.env.RESEND_API_KEY!.trim();
    const from =
      process.env.EMAIL_FROM?.trim() ||
      "Duty Management System <onboarding@resend.dev>";

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });

    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!res.ok) {
      throw new Error(
        `Resend API error (${res.status}): ${json.message || "Email delivery failed"}`
      );
    }
    return { provider: "RESEND", messageId: json.id || "resend-sent" };
  }

  // SMTP via nodemailer (supports Gmail App Password with zero custom DNS)
  const host = process.env.SMTP_HOST?.trim() || "smtp.gmail.com";
  const port = Number(process.env.SMTP_PORT || 465);
  const secure =
    process.env.SMTP_SECURE !== undefined
      ? process.env.SMTP_SECURE.toLowerCase() === "true"
      : port === 465;
  const user = process.env.SMTP_USER!.trim();
  const pass = process.env.SMTP_PASS!.trim();
  const from =
    process.env.EMAIL_FROM?.trim() || `Duty Management System <${user}>`;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });

  const info = await transporter.sendMail({
    from,
    to: params.to,
    subject,
    text: textBody,
    html: htmlBody,
  });

  return { provider: "SMTP", messageId: info.messageId || "smtp-sent" };
}
