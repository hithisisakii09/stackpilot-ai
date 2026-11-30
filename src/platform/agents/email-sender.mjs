import { createHash } from 'node:crypto';
import { evaluateVendorOutreachEligibility } from './outreach-cadence.mjs';

export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
export const OUTREACH_FROM = 'StackPilot AI <hello@stackpilotai.app>';
export const OUTREACH_OPTOUT_LINE = "Reply 'stop' anytime and we won't follow up again.";

const EMAIL_PATTERN = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i;
const safeFailure = () => Object.freeze({ sent: false, status: null, messageId: null });

/** Sends one plain-text message to the fixed Resend API only after explicit double opt-in. */
export async function sendOutreachEmail({
  to,
  subject,
  text,
  allowLiveSend = false,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  cadenceRecord,
  nowIso
} = {}) {
  if (allowLiveSend !== true || typeof apiKey !== 'string' || !apiKey.trim()) {
    return Object.freeze({
      sent: false,
      status: null,
      messageId: null,
      reason: 'live_outreach_send_disabled'
    });
  }
  const eligibility = evaluateVendorOutreachEligibility(cadenceRecord, nowIso);
  if (!eligibility.eligible) {
    return Object.freeze({ sent: false, status: null, messageId: null, reason: eligibility.reason });
  }
  if (typeof to !== 'string' || to.length > 254 || !EMAIL_PATTERN.test(to)) {
    throw new TypeError('Invalid outreach recipient email');
  }
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 140 || /[\r\n]/.test(subject)) {
    throw new TypeError('Invalid outreach subject');
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 5000) {
    throw new TypeError('Invalid outreach text');
  }
  if (typeof fetchImpl !== 'function') return safeFailure();

  const bodyText = text.includes(OUTREACH_OPTOUT_LINE)
    ? text
    : `${text.trim()}\n\n${OUTREACH_OPTOUT_LINE}`;
  const payload = {
    from: OUTREACH_FROM,
    to: [to],
    subject: subject.trim(),
    text: bodyText
  };

  try {
    const response = await fetchImpl(RESEND_EMAILS_URL, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `outreach-${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`
      },
      body: JSON.stringify(payload)
    });
    const status = Number.isInteger(response?.status) && response.status >= 100 && response.status <= 599
      ? response.status
      : null;
    if (!response?.ok) return Object.freeze({ sent: false, status, messageId: null });
    let messageId = null;
    try {
      const parsed = await response.json();
      if (parsed && typeof parsed.id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(parsed.id)) {
        messageId = parsed.id;
      }
    } catch {
      return Object.freeze({ sent: false, status, messageId: null });
    }
    if (!messageId) return Object.freeze({ sent: false, status, messageId: null });
    return Object.freeze({ sent: true, status, messageId });
  } catch {
    // Never return or log fetch errors; providers may include credentials in their messages.
    return safeFailure();
  }
}