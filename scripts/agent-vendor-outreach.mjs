import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_ORIGIN } from '../src/lib/site-origin.mjs';
import {
  collectAllowedOfficialUrls,
  validateOutreachDrafts,
  selectNextVendorForOutreach,
  runVendorOutreachAgent,
  formatOutreachReportMarkdown
} from '../src/platform/agents/vendor-outreach.mjs';
import { routeAiRequest, redactSecrets } from '../src/platform/ai/router.mjs';
import {
  createFreeTierModelRegistry,
  createGeminiFreeAdapter,
  createOpenAIFallbackAdapter
} from '../src/platform/ai/live-adapters.mjs';
import { executeLiveRoutedPrompt } from '../src/platform/ai/live-runner.mjs';
import {
  evaluateVendorOutreachEligibility
} from '../src/platform/agents/outreach-cadence.mjs';
import { sendOutreachEmail } from '../src/platform/agents/email-sender.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const liveMode = process.argv.includes('--live');
const writeMode = process.argv.includes('--write');
const reportIdx = process.argv.indexOf('--report-out');
const reportOut = reportIdx >= 0 ? process.argv[reportIdx + 1] : null;
const vendorIdx = process.argv.indexOf('--vendor');
const preferredVendor = vendorIdx >= 0 ? process.argv[vendorIdx + 1] : (process.env.OUTREACH_VENDOR || null);
const sendLiveRequested = process.argv.includes('--send-live');

const candidatesPath = join(root, 'src', 'data', 'affiliate-programs.json');
const factsPath = join(root, 'src', 'data', 'verified-vendor-facts.json');
const draftsPath = join(root, 'src', 'data', 'agent-vendor-outreach-drafts.json');
const cadencePath = join(root, 'src', 'data', 'agent-vendor-outreach-state.json');
const productsPath = join(root, 'src', 'data', 'products.json');

const candidates = JSON.parse(readFileSync(candidatesPath, 'utf8'));
const verifiedVendorFacts = JSON.parse(readFileSync(factsPath, 'utf8'));
const existingDrafts = JSON.parse(readFileSync(draftsPath, 'utf8'));
const products = JSON.parse(readFileSync(productsPath, 'utf8'));

const allowedVendorSlugs = candidates.map(c => c.productId);
const allowedOfficialUrls = collectAllowedOfficialUrls(candidates, verifiedVendorFacts);
validateOutreachDrafts(existingDrafts, allowedVendorSlugs, allowedOfficialUrls, { siteOrigin: SITE_ORIGIN });

const now = new Date().toISOString();
const pendingDraftCount = existingDrafts.drafts.filter(d => d.status === 'pending_owner_review').length;
const nextVendor = selectNextVendorForOutreach({ candidates, existingDrafts, preferredVendor });

if (!liveMode) {
  process.stdout.write(JSON.stringify({
    mode: 'dry-run',
    ok: true,
    totalVendors: candidates.length,
    pendingDraftCount,
    nextVendorSlug: nextVendor?.productId ?? null,
    estimatedCostMinor: 0,
    timestamp: now
  }, null, 2) + '\n');
} else {
  const allowLiveOutreach = process.env.STACKPILOT_ALLOW_LIVE_OUTREACH === 'true';
  const allowLiveAi = process.env.STACKPILOT_ALLOW_LIVE_AI === 'true';

  const adapters = {
    gemini: createGeminiFreeAdapter({ apiKey: process.env.GEMINI_API_KEY ?? '' }),
    openai: createOpenAIFallbackAdapter({ apiKey: process.env.OPENAI_API_KEY ?? '' })
  };
  const registry = createFreeTierModelRegistry();

  const result = await runVendorOutreachAgent({
    candidates,
    existingDrafts,
    verifiedVendorFacts,
    siteOrigin: SITE_ORIGIN,
    preferredVendor,
    allowLiveOutreach,
    allowLiveAi,
    now,
    runAiPrompt: (request) => executeLiveRoutedPrompt({
      router: { routeAiRequest },
      adapters,
      registry,
      request: {
        taskClass: request.taskClass,
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        requestedTokens: request.requestedTokens,
        maxOutputTokens: Math.max(Number(request.maxOutputTokens) || 0, 1536)
      },
      allowLiveNetwork: allowLiveAi,
      env: process.env,
      now
    })
  });

  let sendResult = null;
  const allowLiveSend = sendLiveRequested && writeMode &&
    process.env.STACKPILOT_ALLOW_LIVE_OUTREACH_SEND === 'true' &&
    typeof process.env.RESEND_API_KEY === 'string' && process.env.RESEND_API_KEY.trim().length > 0;
  if (sendLiveRequested && !allowLiveSend) {
    sendResult = { sent: false, status: null, messageId: null, reason: 'live_outreach_send_disabled' };
  }
  if (allowLiveSend && result.ok) {
    const state = JSON.parse(readFileSync(cadencePath, 'utf8'));
    if (!state || state.schemaVersion !== 1 || !Array.isArray(state.records)) {
      throw new Error('Invalid outreach cadence state');
    }
    const expectedSlugs = new Set(allowedVendorSlugs);
    const seenSlugs = new Set();
    for (const record of state.records) {
      if (!record || typeof record.vendorSlug !== 'string' || !expectedSlugs.has(record.vendorSlug) || seenSlugs.has(record.vendorSlug) ||
          Object.keys(record).sort().join(',') !== 'lastSentAt,status,touchCount,vendorSlug') {
        throw new Error('Invalid outreach cadence state');
      }
      seenSlugs.add(record.vendorSlug);
      const { vendorSlug, ...cadenceRecord } = record;
      evaluateVendorOutreachEligibility(cadenceRecord, now);
    }
    if (seenSlugs.size !== expectedSlugs.size) throw new Error('Incomplete outreach cadence state');

    const drafts = [result.generatedDraft, ...existingDrafts.drafts].filter(Boolean);
    const sortedVendors = [...candidates].sort((a, b) => a.productId.localeCompare(b.productId, 'en'));
    let selected = null;
    for (const vendor of sortedVendors) {
      const draft = drafts.find(item => item.vendorSlug === vendor.productId);
      const stateRecord = state.records.find(item => item.vendorSlug === vendor.productId);
      if (!draft || !stateRecord) continue;
      const { vendorSlug, ...cadenceRecord } = stateRecord;
      const eligibility = evaluateVendorOutreachEligibility(cadenceRecord, now);
      if (!eligibility.eligible) continue;
      const product = products.find(item => item.id === vendor.productId);
      const email = vendor.contactEmail;
      const source = vendor.contactEmailSourceUrl;
      if (vendor.contactEmailVerified !== true || typeof email !== 'string' || typeof source !== 'string' || !product) continue;
      let emailDomain;
      let officialDomain;
      let sourceUrl;
      try {
        emailDomain = email.trim().toLowerCase().split('@').at(-1);
        officialDomain = new URL(product.website).hostname.toLowerCase().replace(/^www\./, '');
        sourceUrl = new URL(source);
      } catch {
        continue;
      }
      const isOfficialDomain = domain => domain === officialDomain || domain.endsWith('.' + officialDomain);
      if (!email.includes('@') || !isOfficialDomain(emailDomain) || sourceUrl.protocol !== 'https:' ||
          !isOfficialDomain(sourceUrl.hostname.toLowerCase()) || !allowedOfficialUrls.has(source)) continue;
      selected = { vendor, draft, stateRecord, cadenceRecord, eligibility, email };
      break;
    }

    if (!selected) {
      sendResult = { sent: false, status: null, messageId: null, reason: 'no_eligible_verified_contact' };
    } else {
      const { vendor, draft, stateRecord, cadenceRecord, eligibility, email } = selected;
      const text = eligibility.touchType === 'initial'
        ? draft.body
        : eligibility.touchType === 'followup_1'
          ? `Hello ${vendor.productId} Partnerships Team,\n\nI’m following up once on my earlier note about reviewing your public documentation. Please let me know if this is the right channel for that question.\n\nThank you.`
          : `Hello ${vendor.productId} Partnerships Team,\n\nThis is my final follow-up on my earlier documentation question. I’ll close the loop after this message.\n\nThank you.`;
      const subject = eligibility.touchType === 'initial' ? draft.subject : `Following up: ${draft.subject}`.slice(0, 140);
      sendResult = await sendOutreachEmail({
        to: email,
        subject,
        text,
        allowLiveSend: true,
        apiKey: process.env.RESEND_API_KEY,
        cadenceRecord,
        nowIso: now
      });
      if (sendResult.sent) {
        stateRecord.status = 'in_progress';
        stateRecord.touchCount = eligibility.nextTouchNumber;
        stateRecord.lastSentAt = now;
        writeFileSync(cadencePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
      }
    }
  }

  if (result.ok && result.status === 'draft_created' && writeMode) {
    writeFileSync(draftsPath, JSON.stringify(result.updatedDrafts, null, 2) + '\n', 'utf8');
  }

  const markdown = formatOutreachReportMarkdown(result);
  if (reportOut) {
    writeFileSync(reportOut, markdown, 'utf8');
  }

  const sanitizedReason = result.reason ? redactSecrets(String(result.reason)) : null;

  process.stdout.write(JSON.stringify({
    mode: 'live',
    ok: result.ok,
    status: result.status,
    reason: sanitizedReason,
    draftId: result.generatedDraft?.id ?? null,
    vendorSlug: result.generatedDraft?.vendorSlug ?? null,
    estimatedCostMinor: result.estimatedCostMinor,
    executedAt: result.executedAt,
    sendResult
  }, null, 2) + '\n');

  if (!result.ok) {
    process.stderr.write(`[agent-vendor-outreach] failed: ${sanitizedReason ?? 'unknown_error'}\n`);
    process.exitCode = 1;
  }
}
