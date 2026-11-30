import { types } from 'node:util';

export const MAX_OUTREACH_TOUCHES = 3;
export const MIN_OUTREACH_COOLDOWN_DAYS = 7;
export const STOP_OUTREACH_STATUSES = Object.freeze([
  'replied',
  'approved',
  'declined',
  'unsubscribed',
  'portal_only',
  'completed_no_response'
]);

const ALLOWED_STATUSES = new Set([
  'not_contacted',
  'in_progress',
  ...STOP_OUTREACH_STATUSES
]);
const DAY_MS = 24 * 60 * 60 * 1000;

function assertPlainRecord(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || types.isProxy(value)) {
    throw new TypeError(`${label} must be a plain record`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(`${label} must be a plain record`);
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const allowed = new Set(['status', 'touchCount', 'lastSentAt']);
  for (const key of Reflect.ownKeys(descriptors)) {
    const descriptor = descriptors[key];
    if (typeof key !== 'string' || !allowed.has(key) || key === '__proto__' || key === 'constructor' ||
        !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError(`${label} contains an invalid field`);
    }
  }
  if (Object.keys(value).length !== allowed.size || [...allowed].some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`${label} has missing fields`);
  }
  return value;
}

function parseIso(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    throw new TypeError(`${label} must be a UTC ISO timestamp`);
  }
  const epoch = Date.parse(value);
  if (!Number.isFinite(epoch) || new Date(epoch).toISOString() !== value) {
    throw new TypeError(`${label} is invalid`);
  }
  return epoch;
}

export function evaluateVendorOutreachEligibility(record, nowIso) {
  assertPlainRecord(record, 'record');
  const now = parseIso(nowIso, 'nowIso');
  const { status, touchCount, lastSentAt } = record;
  if (typeof status !== 'string' || !ALLOWED_STATUSES.has(status)) {
    throw new TypeError('Invalid outreach status');
  }
  if (!Number.isInteger(touchCount) || touchCount < 0 || touchCount > MAX_OUTREACH_TOUCHES) {
    throw new TypeError('touchCount must be an integer from 0 through 3');
  }
  let lastSent = null;
  if (touchCount === 0) {
    if (lastSentAt !== null) throw new TypeError('lastSentAt must be null before the initial touch');
  } else {
    lastSent = parseIso(lastSentAt, 'lastSentAt');
  }

  if (STOP_OUTREACH_STATUSES.includes(status)) {
    return Object.freeze({ eligible: false, reason: 'stopped_status' });
  }
  if (touchCount > 0 && status !== 'in_progress') {
    throw new TypeError('Sent touches require in_progress status');
  }
  if (touchCount >= MAX_OUTREACH_TOUCHES) {
    return Object.freeze({ eligible: false, reason: 'max_touches_reached' });
  }
  if (lastSent !== null && Math.floor((now - lastSent) / DAY_MS) < MIN_OUTREACH_COOLDOWN_DAYS) {
    return Object.freeze({ eligible: false, reason: 'cooldown_active' });
  }

  const nextTouchNumber = touchCount + 1;
  const touchType = nextTouchNumber === 1
    ? 'initial'
    : nextTouchNumber === 2
      ? 'followup_1'
      : 'final_followup';
  return Object.freeze({ eligible: true, nextTouchNumber, touchType });
}