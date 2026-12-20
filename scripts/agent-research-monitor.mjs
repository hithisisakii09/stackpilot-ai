import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectMonitoredVendorUrls,
  runResearchMonitor,
  refreshVerifiedFactsCheckedAt,
  discoverVendorContacts,
  formatMonitorReportMarkdown
} from '../src/platform/agents/research-monitor.mjs';
import { collectAllowedOfficialUrls } from '../src/platform/agents/vendor-outreach.mjs';
import { validateAffiliateCandidates } from '../src/lib/affiliate-readiness.mjs';
import { validateExtendedCatalog } from '../src/lib/extended-catalog.mjs';
import { validateVerifiedVendorFacts } from '../src/lib/verified-vendor-facts.mjs';
import { syncPublicSitemap } from '../src/lib/sitemap-sync.mjs';
import { routeAiRequest, redactSecrets } from '../src/platform/ai/router.mjs';
import {
  createFreeTierModelRegistry,
  createGeminiFreeAdapter,
  createOpenAIFallbackAdapter
} from '../src/platform/ai/live-adapters.mjs';
import { executeLiveRoutedPrompt } from '../src/platform/ai/live-runner.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const liveMode = process.argv.includes('--live');
const updateFingerprints = process.argv.includes('--update-fingerprints');
const reportIdx = process.argv.indexOf('--report-out');
const reportOut = reportIdx >= 0 ? process.argv[reportIdx + 1] : null;

const factsPath = join(root, 'src', 'data', 'verified-vendor-facts.json');
const extendedCatalogPath = join(root, 'src', 'data', 'extended-catalog.json');
const fingerprintsPath = join(root, 'src', 'data', 'vendor-doc-fingerprints.json');
const affiliateProgramsPath = join(root, 'src', 'data', 'affiliate-programs.json');
const productsPath = join(root, 'src', 'data', 'products.json');

const verifiedFacts = JSON.parse(readFileSync(factsPath, 'utf8'));
const fingerprints = JSON.parse(readFileSync(fingerprintsPath, 'utf8'));
const monitored = collectMonitoredVendorUrls(verifiedFacts);
const now = new Date().toISOString();

if (!liveMode) {
  process.stdout.write(JSON.stringify({
    mode: 'dry-run',
    ok: true,
    monitoredUrlCount: monitored.length,
    baselinedUrlCount: Object.keys(fingerprints.urls ?? {}).length,
    estimatedCostMinor: 0,
    timestamp: now
  }, null, 2) + '\n');
} else {
  const allowLiveMonitor = process.env.STACKPILOT_ALLOW_LIVE_MONITOR === 'true';
  const allowLiveAi = process.env.STACKPILOT_ALLOW_LIVE_AI === 'true';

  const adapters = {
    gemini: createGeminiFreeAdapter({ apiKey: process.env.GEMINI_API_KEY ?? '' }),
    openai: createOpenAIFallbackAdapter({ apiKey: process.env.OPENAI_API_KEY ?? '' })
  };
  const registry = createFreeTierModelRegistry();

  const result = await runResearchMonitor({
    verifiedFacts,
    fingerprints,
    allowLiveMonitor,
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
        maxOutputTokens: request.maxOutputTokens
      },
      allowLiveNetwork: allowLiveAi,
      env: process.env,
      now
    })
  });

  let vendorContacts = null;
  if (result.ok && updateFingerprints) {
    const serialized = JSON.stringify(result.updatedFingerprints, null, 2) + '\n';
    writeFileSync(fingerprintsPath, serialized, 'utf8');

    const todayIso = now.slice(0, 10);
    const updatedFacts = refreshVerifiedFactsCheckedAt(verifiedFacts, result, todayIso);
    const prevFactsJson = JSON.stringify(verifiedFacts, null, 2) + '\n';
    const nextFactsJson = JSON.stringify(updatedFacts, null, 2) + '\n';
    const hasFreshlyVerified = (result.counts?.unchanged ?? 0) > 0;
    let factsOrCatalogChanged = false;

    if (nextFactsJson !== prevFactsJson) {
      try {
        validateVerifiedVendorFacts(updatedFacts);
        writeFileSync(factsPath, nextFactsJson, 'utf8');
        factsOrCatalogChanged = true;
      } catch {
        // Keep existing verified-vendor-facts.json untouched if validation fails
      }
    }

    if (hasFreshlyVerified) {
      const extCatalog = JSON.parse(readFileSync(extendedCatalogPath, 'utf8'));
      if (extCatalog && typeof extCatalog === 'object' && extCatalog.checkedAt !== todayIso) {
        const candidateExt = { ...extCatalog, checkedAt: todayIso };
        try {
          validateExtendedCatalog(candidateExt, { today: todayIso });
          writeFileSync(extendedCatalogPath, JSON.stringify(candidateExt, null, 2) + '\n', 'utf8');
          factsOrCatalogChanged = true;
        } catch {
          // Keep existing extended-catalog.json untouched if validation fails
        }
      }
    }

    if (factsOrCatalogChanged) {
      syncPublicSitemap(root, { lastmod: todayIso });
    }

    if (allowLiveMonitor) {
      const candidates = JSON.parse(readFileSync(affiliateProgramsPath, 'utf8'));
      const products = JSON.parse(readFileSync(productsPath, 'utf8'));
      const allowedOfficialUrls = collectAllowedOfficialUrls(candidates, verifiedFacts);
      vendorContacts = await discoverVendorContacts({
        candidates,
        products,
        verifiedVendorFacts: verifiedFacts,
        nowIso: now
      });

      const discoveredByProduct = new Map(
        vendorContacts.discovered
          .filter(d => allowedOfficialUrls.has(d.contactEmailSourceUrl) && d.contactEmailVerified === true)
          .map(d => [d.productId, d])
      );

      if (discoveredByProduct.size > 0) {
        const nextCandidates = candidates.map((entry) => {
          if (entry.contactEmailVerified === true) return entry;
          const found = discoveredByProduct.get(entry.productId);
          if (!found) return entry;
          return {
            ...entry,
            contactEmail: found.contactEmail,
            contactEmailSourceUrl: found.contactEmailSourceUrl,
            contactEmailVerified: true
          };
        });
        try {
          validateAffiliateCandidates(nextCandidates, products, { today: todayIso });
          writeFileSync(affiliateProgramsPath, JSON.stringify(nextCandidates, null, 2) + '\n', 'utf8');
        } catch {
          // Keep existing affiliate-programs.json untouched if validation fails
        }
      }
    }
  }

  const markdown = formatMonitorReportMarkdown(result, vendorContacts);
  if (reportOut) {
    writeFileSync(reportOut, markdown, 'utf8');
  }

  const sanitizedReason = result.reason ? redactSecrets(String(result.reason)) : null;

  process.stdout.write(JSON.stringify({
    mode: 'live',
    ok: result.ok,
    reason: sanitizedReason,
    counts: result.counts,
    estimatedCostMinor: result.estimatedCostMinor,
    updatedAt: result.updatedAt
  }, null, 2) + '\n');

  if (!result.ok) {
    process.stderr.write(`[agent-research-monitor] failed: ${sanitizedReason ?? 'unknown_error'}\n`);
    process.exitCode = 1;
  }
}
