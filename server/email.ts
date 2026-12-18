const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_EMAIL_FROM = 'SILACIA <noreply@silacia.co.za>';
const EMAIL_TIMEOUT_MS = 10_000;

function getResendApiKey(): string {
  return (process.env.RESEND_API_KEY || '').trim();
}

export function getEmailFrom(): string {
  const configured = (process.env.EMAIL_FROM || '').trim();
  return configured || DEFAULT_EMAIL_FROM;
}

export function isEmailConfigured(): boolean {
  const key = getResendApiKey();
  return key.length >= 10 && !/^MY_/i.test(key);
}

export function isDeliverableEmail(email: string | undefined | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return false;
  return (
    !normalized.endsWith('.local') &&
    !normalized.endsWith('.localhost') &&
    !normalized.endsWith('.invalid')
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendResendEmail(params: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = getResendApiKey();
  if (!isEmailConfigured()) {
    return { ok: false, error: 'Email delivery is not configured.' };
  }
  if (!isDeliverableEmail(params.to)) {
    return { ok: false, error: 'Recipient email address is not deliverable.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);
  try {
    const res = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: getEmailFrom(),
        to: [params.to.trim()],
        subject: params.subject,
        text: params.text,
        html: params.html,
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.error('Transactional email request failed with HTTP status:', res.status);
      return { ok: false, error: 'Unable to deliver verification email right now.' };
    }
    return { ok: true };
  } catch (err) {
    const kind = err instanceof Error ? err.name : 'unknown';
    console.error('Transactional email delivery error:', kind);
    return { ok: false, error: 'Unable to reach email delivery service.' };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendMfaCodeEmail(params: {
  to: string;
  fullName: string;
  code: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const safeName = escapeHtml(params.fullName.trim() || 'Researcher');
  const safeCode = escapeHtml(params.code);
  return sendResendEmail({
    to: params.to,
    subject: 'Your SILACIA verification code',
    text: [
      `Hello ${params.fullName.trim() || 'Researcher'},`,
      '',
      `Your SILACIA 6-digit sign-in verification code is: ${params.code}`,
      '',
      'This code expires in 5 minutes and can only be used once.',
      'If you did not try to sign in, you can safely ignore this email and update your password.',
      '',
      '— SILACIA Security (https://silacia.co.za)',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #101D32; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #4776A8; font-weight: 600; margin: 0 0 12px;">SILACIA Identity</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Verify your sign-in</h1>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Enter the 6-digit code below to finish signing in to your SILACIA workspace:</p>
        <div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; letter-spacing: 0.3em; font-weight: 700; color: #101D32; background: #F5F6F8; padding: 16px 20px; border-radius: 8px; text-align: center; margin: 20px 0;">${safeCode}</div>
        <p style="font-size: 12px; line-height: 1.6; color: #64748B;">This code expires in 5 minutes. If you did not attempt to sign in, ignore this email and change your password.</p>
      </div>
    `.trim(),
  });
}

export async function sendEmailVerificationEmail(params: {
  to: string;
  fullName: string;
  code: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const safeName = escapeHtml(params.fullName.trim() || 'Researcher');
  const safeCode = escapeHtml(params.code);
  return sendResendEmail({
    to: params.to,
    subject: 'Confirm your SILACIA email address',
    text: [
      `Hello ${params.fullName.trim() || 'Researcher'},`,
      '',
      `Your SILACIA 6-digit email confirmation code is: ${params.code}`,
      '',
      'Enter this code in your Token Wallet to confirm your email address and unlock your one-time 100,000-token welcome balance.',
      'This code expires in 15 minutes and can only be used once.',
      'If you did not create a SILACIA account, you can safely ignore this email.',
      '',
      '— SILACIA Security (https://silacia.co.za)',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #101D32; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #4776A8; font-weight: 600; margin: 0 0 12px;">SILACIA Identity</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Confirm your email address</h1>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Enter the 6-digit code below inside your SILACIA Token Wallet to confirm your email and unlock your one-time 100,000-token welcome balance:</p>
        <div style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; letter-spacing: 0.3em; font-weight: 700; color: #101D32; background: #F5F6F8; padding: 16px 20px; border-radius: 8px; text-align: center; margin: 20px 0;">${safeCode}</div>
        <p style="font-size: 12px; line-height: 1.6; color: #64748B;">This code expires in 15 minutes and can only be used once. If you did not create a SILACIA account, you can safely ignore this email.</p>
      </div>
    `.trim(),
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  fullName: string;
  resetToken: string;
  appOrigin: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const safeOrigin = params.appOrigin.replace(/\/+$/, '');
  const resetUrl = `${safeOrigin}/?auth=forgot&reset_token=${encodeURIComponent(params.resetToken)}`;
  const safeName = escapeHtml(params.fullName.trim() || 'Researcher');
  const safeUrl = escapeHtml(resetUrl);
  const safeToken = escapeHtml(params.resetToken);
  return sendResendEmail({
    to: params.to,
    subject: 'Reset your SILACIA password',
    text: [
      `Hello ${params.fullName.trim() || 'Researcher'},`,
      '',
      'We received a request to reset your SILACIA password.',
      `Open this link within 15 minutes: ${resetUrl}`,
      '',
      `Or paste this recovery token into the reset form: ${params.resetToken}`,
      '',
      'If you did not request a password reset, you can ignore this message.',
      '',
      '— SILACIA Security (https://silacia.co.za)',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #101D32; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #4776A8; font-weight: 600; margin: 0 0 12px;">SILACIA Identity</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Reset your password</h1>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Use the link below within 15 minutes to choose a new password for your SILACIA account:</p>
        <p style="margin: 20px 0;"><a href="${safeUrl}" style="display: inline-block; background: #101D32; color: #F5F6F8; text-decoration: none; font-size: 14px; font-weight: 600; padding: 12px 20px; border-radius: 8px;">Reset Password</a></p>
        <p style="font-size: 12px; line-height: 1.6; color: #64748B;">Or paste this recovery token manually: <code style="background: #F5F6F8; padding: 2px 6px; border-radius: 4px; color: #101D32;">${safeToken}</code></p>
        <p style="font-size: 12px; line-height: 1.6; color: #64748B;">If you did not request this reset, you can safely ignore this email.</p>
      </div>
    `.trim(),
  });
}

export async function sendTestEmail(params: {
  to: string;
  fullName: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const safeName = escapeHtml(params.fullName.trim() || 'Administrator');
  const safeFrom = escapeHtml(getEmailFrom());
  const sentAt = new Date().toISOString();
  return sendResendEmail({
    to: params.to,
    subject: 'SILACIA test email — delivery confirmed',
    text: [
      `Hello ${params.fullName.trim() || 'Administrator'},`,
      '',
      'This is a test message sent from the SILACIA Admin Console.',
      `Sender: ${getEmailFrom()}`,
      `Sent at: ${sentAt}`,
      '',
      'If you received this email, transactional delivery is working and you can safely enforce MFA policies.',
    ].join('\n'),
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #101D32; max-width: 520px; margin: 0 auto; padding: 24px;">
        <p style="font-size: 12px; letter-spacing: 0.14em; text-transform: uppercase; color: #4776A8; font-weight: 600; margin: 0 0 12px;">SILACIA Identity</p>
        <h1 style="font-size: 20px; margin: 0 0 12px;">Email delivery confirmed</h1>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">Hello ${safeName},</p>
        <p style="font-size: 14px; line-height: 1.6; color: #334155;">This test message was sent from the SILACIA Admin Console using <strong>${safeFrom}</strong> at ${escapeHtml(sentAt)}.</p>
        <p style="font-size: 13px; line-height: 1.6; color: #475569;">Transactional email delivery is active. You can now safely require email MFA for institutional accounts.</p>
      </div>
    `.trim(),
  });
}
