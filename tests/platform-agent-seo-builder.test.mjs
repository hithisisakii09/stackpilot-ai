import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { getVerifiedVendorFactsForProduct, getProductCheckedAtFromFingerprints } from '../src/lib/verified-vendor-facts.mjs';
import { validateAgentBuyerGuides } from '../src/lib/agent-buyer-guides.mjs';
import { buildSitemapXml } from '../src/lib/sitemap-sync.mjs';
import { SITE_ORIGIN } from '../src/lib/site-origin.mjs';
import { runSeoContentBuilder, parseAndValidateAiGuideResponse } from '../src/platform/agents/seo-content-builder.mjs';
import { auditLocalControlPlaneExport } from '../src/lib/local-control-plane-export.mjs';
import { routeAiRequest } from '../src/platform/ai/router.mjs';
import {
  createFreeTierModelRegistry,
  createGeminiFreeAdapter,
  createOpenAIFallbackAdapter
} from '../src/platform/ai/live-adapters.mjs';
import { executeLiveRoutedPrompt } from '../src/platform/ai/live-runner.mjs';

const NOW = '2026-11-27T03:30:00.000Z';
const verifiedFacts = JSON.parse(readFileSync(new URL('../src/data/verified-vendor-facts.json', import.meta.url), 'utf8'));
const backlogData = JSON.parse(readFileSync(new URL('../src/data/seo-topic-backlog.json', import.meta.url), 'utf8'));
const guidesData = JSON.parse(readFileSync(new URL('../src/data/agent-buyer-guides.json', import.meta.url), 'utf8'));

function sampleGuide(overrides = {}) {
  return {
    slug: 'crm-data-export-and-portability-guide',
    title: 'CRM Data Export and Portability Buyer Guide',
    metaDescription: 'Compare HubSpot and Pipedrive CSV/XLSX export capabilities, record limits, and portability checks.',
    publishedAt: '2026-11-27',
    summary: 'Grounded buyer verification guide comparing HubSpot and Pipedrive export and archive capabilities.',
    relatedComparisonSlugs: ['hubspot-vs-pipedrive'],
    sections: [
      {
        heading: 'Export scope and portability evaluation criteria',
        body: 'When evaluating CRM data export and portability between HubSpot and Pipedrive, buyers should treat exit readiness as a formal procurement check before signing an annual agreement. Both platforms support standard spreadsheet formats including CSV, XLS, and XLSX, which enables offline archiving and migration review without custom tooling. However, buyers should verify exactly which records, associations, lists, property histories, and activities export in a single pass, how large import batches are bounded during reversal or parallel migration runs, and which administrative roles hold permission to authorize or block full database downloads. Testing a sample export inside a trial or sandbox environment surfaces missing columns, truncated notes, and permission bottlenecks early while switching costs remain low. Comparing these documented mechanics side by side lets operations teams separate format parity from practical day-to-day portability across real sales workflows.'
      },
      {
        heading: 'HubSpot export mechanics and Super Admin controls',
        body: 'HubSpot documents export records functionality covering CRM records, lists, segments, property history, and individual contact data, with options to include associated records and activity logs depending on the export workflow. Exports can be saved to CSV, XLS, or XLSX formats for auditing or ingestion into downstream spreadsheets. For larger or regulated teams, HubSpot provides optional Super Admin export approvals so administrators can govern bulk downloads of sensitive customer databases before files leave the workspace. Because HubSpot operates as a multi-hub platform spanning CRM, Marketing, Sales, Service, and Content hubs alongside native connectors and REST APIs, buyers should confirm which objects live inside each hub and verify whether all required ticket histories, property audit trails, and association labels export through standard spreadsheet workflows or require supplemental REST API calls on their selected subscription tier.'
      },
      {
        heading: 'Pipedrive spreadsheet limits and archive retention',
        body: 'Pipedrive supports CSV, XLS, and XLSX spreadsheet import and export alongside explicit operational boundaries documented for growing sales pipelines. On the import side, Pipedrive specifies ceilings of up to 50 MB or 50,000 rows per import file, which matters when staging historical databases or running large bulk updates without splitting files manually. For recovery from accidental deletion, Pipedrive offers a 30-day deleted-deal recovery window so administrators can restore removed opportunities during the first month. Long-term historical storage is documented at up to 300,000 archived leads and deals per company, a boundary high-velocity teams should monitor over multi-year contracts. Because Pipedrive centers on pipeline management with visibility groups and more than 400 marketplace integrations, buyers should confirm how visibility rules govern which users can export deals and whether linked app records require separate exports.'
      },
      {
        heading: 'Migration planning and pre-contract verification checks',
        body: 'Before selecting either platform, finance and operations teams should connect portability limits directly to documented licensing structures. HubSpot spans Starter ($20/mo/seat Core), Professional ($50/mo/seat Core; $100/mo/seat Sales or Service Hub), and Enterprise ($75/mo/seat Core; $150/mo/seat Sales or Service Hub), whereas Pipedrive lists tiered monthly per-seat plans ($14 to $79/mo range) with a 14-day free trial and optional add-ons such as LeadBooster. When planning parallel CRM runs during migration, verify whether read-only retention seats require full paid licenses or whether verified CSV, XLS, or XLSX snapshots satisfy internal audit requirements. Request written vendor confirmation covering full property history exports, batch sequencing above 50 MB or 50,000 rows, administrative export approval permissions, and post-cancellation access to archived records and deleted-deal recovery windows before finalizing annual billing commitments. Documenting these four answers in your procurement checklist keeps migration timelines predictable, limits unplanned parallel licensing overlap, and ensures stakeholders can reconcile exported contacts, companies, deals, and historical activities accurately before retiring any legacy CRM environment. Running a small rehearsal export with realistic custom fields, notes, and user roles gives operations leaders concrete confidence ahead of final cutover and supports ongoing quarterly compliance backups throughout the life of the contract. Reviewing those rehearsal files with sales managers confirms that pipeline stages, timestamps, and ownership assignments remain intact before teams rely on the export.'
      }
    ],
    checklist: [
      'Confirm whether custom fields and associations export cleanly to CSV.',
      'Check Super Admin export approval controls before migration.',
      'Test restoring archived or deleted records in a sandbox.'
    ],
    citations: [
      {
        label: 'HubSpot Export Records Docs',
        url: 'https://knowledge.hubspot.com/import-and-export/export-records'
      },
      {
        label: 'Pipedrive Storage & Export Docs',
        url: 'https://support.pipedrive.com/en/article/how-can-i-free-up-space'
      },
      {
        label: 'HubSpot Knowledge Base',
        url: 'https://knowledge.hubspot.com/'
      }
    ],
    ...overrides
  };
}

test('default runSeoContentBuilder fails closed with live_seo_disabled and zero AI calls', async () => {
  let aiCalls = 0;
  const syntheticBacklog = {
    schemaVersion: 1,
    topics: [
      {
        slug: 'crm-data-export-and-portability-guide',
        targetTitle: 'CRM Data Export and Portability Buyer Guide',
        focusKeywords: ['crm data export', 'hubspot pipedrive portability'],
        relatedComparisonSlugs: ['hubspot-vs-pipedrive'],
        status: 'pending'
      }
    ]
  };
  const syntheticGuides = { schemaVersion: 1, guides: [] };

  const res = await runSeoContentBuilder({
    backlog: syntheticBacklog,
    existingGuides: syntheticGuides,
    verifiedVendorFacts: verifiedFacts,
    runAiPrompt: async () => { aiCalls++; throw new Error('Must not call AI'); },
    allowLiveSeo: false,
    allowLiveAi: false,
    now: NOW
  });
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'live_seo_disabled');
  assert.equal(res.estimatedCostMinor, 0);
  assert.equal(aiCalls, 0);
});

test('getVerifiedVendorFactsForProduct returns snapshots for all 6 vendors and /software/* pages render them safely', () => {
  for (const productId of ['hubspot', 'pipedrive', 'semrush', 'ahrefs', 'kinsta', 'cloudways']) {
    const snapshot = getVerifiedVendorFactsForProduct(productId, { today: new Date().toISOString().slice(0, 10) });
    assert.equal(Object.isFrozen(snapshot), true);
    assert.ok(snapshot.rows.length >= 2);
    assert.ok(snapshot.comparisonSlug);

    const distFile = new URL(`../dist/software/${productId}/index.html`, import.meta.url);
    if (existsSync(distFile)) {
      const html = readFileSync(distFile, 'utf8');
      assert.match(html, /Vendor-Doc Checked \(\d{4}-\d{2}-\d{2}\)/);
      for (const row of snapshot.rows) {
        assert.ok(html.includes(`href="${row.entry.sourceUrl}"`), `${productId} missing ${row.entry.sourceUrl}`);
      }
      const section = html.split('id="verified-docs"')[1]?.split('</section>')[0] ?? '';
      assert.match(section, /rel="noopener noreferrer"/);
      assert.match(section, /target="_blank"/);
    }
  }
});

test('validateAgentBuyerGuides accepts grounded guides and rejects hallucinated URLs, HTML tags, collisions, and Proxies', () => {
  const valid = validateAgentBuyerGuides({ schemaVersion: 1, guides: [sampleGuide()] }, verifiedFacts, { today: '2026-11-27' });
  assert.equal(Object.isFrozen(valid), true);
  assert.equal(valid.guides.length, 1);

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ citations: [{ label: 'Invented', url: 'https://invented.example/pricing' }] })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /citation|verified|allowlist/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ citations: [{ label: 'Tracked', url: 'https://knowledge.hubspot.com/import-and-export/export-records?utm_source=x' }] })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /citation|verified|tracking/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ summary: '<script>alert(1)</script> bad html' })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /HTML|unsafe/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ slug: 'crm-migration-checklist' })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /collide|static|reserved/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide(), sampleGuide()]
    }, verifiedFacts, { today: '2026-11-27' }),
    /Duplicate/i
  );

  const validated = validateAgentBuyerGuides({ schemaVersion: 1, guides: [sampleGuide()] }, verifiedFacts, { today: '2026-11-27' });
  assert.equal(validated.guides.length, 1);

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ sections: sampleGuide().sections.slice(0, 3) })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /sections must contain between 4 and 6 items/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({
        sections: [
          { heading: 'Section one', body: 'Short verified HubSpot CSV export note.' },
          { heading: 'Section two', body: 'Short verified Pipedrive XLSX import note.' },
          { heading: 'Section three', body: 'Short verified Super Admin approval note.' },
          { heading: 'Section four', body: 'Short verified 30-day deal recovery note.' }
        ]
      })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /at least 600 words/i
  );

  assert.throws(
    () => validateAgentBuyerGuides({
      schemaVersion: 1,
      guides: [sampleGuide({ citations: sampleGuide().citations.slice(0, 2) })]
    }, verifiedFacts, { today: '2026-11-27' }),
    /at least 3 verified sources/i
  );
  assert.throws(
    () => validateAgentBuyerGuides(new Proxy({ schemaVersion: 1, guides: [] }, {}), verifiedFacts),
    /Invalid/
  );
});

test('getProductCheckedAtFromFingerprints resolves per-vendor oldest timestamp without partner coupling', () => {
  const synthFingerprints = {
    urls: {
      'https://help.ahrefs.com/en/articles/3945807-about-shared-workspaces': { lastCheckedAt: '2026-12-30T09:44:07.799Z' },
      'https://help.ahrefs.com/en/articles/9734884-what-is-the-difference-between-credit-based-plans-and-unlimited-credit-plans': { lastCheckedAt: '2026-12-29T09:44:07.799Z' },
      'https://www.semrush.com/pricing/seo-ai-search/': { lastCheckedAt: '2026-12-30T09:44:07.799Z' },
      'https://www.semrush.com/kb/1409-user-management': { lastCheckedAt: '2026-12-16T13:40:50.431Z' },
      'https://kinsta.com/docs/billing/wordpress-hosting-plans/': { lastCheckedAt: '2026-12-30T09:44:07.799Z' },
      'https://kinsta.com/wordpress-hosting/': { lastCheckedAt: '2026-12-30T09:44:07.799Z' }
      // Cloudways pricing.php intentionally missing -> must fall back to pair.checkedAt
    }
  };
  assert.equal(getProductCheckedAtFromFingerprints('ahrefs', synthFingerprints, { today: '2026-12-30' }), '2026-12-29');
  assert.equal(getProductCheckedAtFromFingerprints('semrush', synthFingerprints, { today: '2026-12-30' }), '2026-12-16');
  assert.equal(getProductCheckedAtFromFingerprints('kinsta', synthFingerprints, { today: '2026-12-30' }), '2026-12-30');
  assert.equal(
    getProductCheckedAtFromFingerprints('cloudways', synthFingerprints, { today: '2026-12-30' }),
    verifiedFacts['kinsta-vs-cloudways'].checkedAt
  );
});

test('runSeoContentBuilder parses fenced AI JSON, appends guide, updates backlog, and syncs sitemap without private routes', async () => {
  const guide = sampleGuide();
  const syntheticBacklog = {
    schemaVersion: 1,
    topics: [
      {
        slug: 'crm-data-export-and-portability-guide',
        targetTitle: 'CRM Data Export and Portability Buyer Guide',
        focusKeywords: ['crm data export', 'hubspot pipedrive portability'],
        relatedComparisonSlugs: ['hubspot-vs-pipedrive'],
        status: 'pending'
      }
    ]
  };
  const syntheticGuides = { schemaVersion: 1, guides: [] };
  const res = await runSeoContentBuilder({
    backlog: syntheticBacklog,
    existingGuides: syntheticGuides,
    verifiedVendorFacts: verifiedFacts,
    allowLiveSeo: true,
    allowLiveAi: true,
    now: NOW,
    runAiPrompt: async () => ({
      ok: true,
      provider: 'gemini',
      selectedModel: 'gemini-3-5-flash-lite',
      estimatedCostMinor: 0,
      text: '```json\n' + JSON.stringify({
        title: guide.title,
        metaDescription: guide.metaDescription,
        summary: guide.summary,
        sections: guide.sections,
        checklist: guide.checklist,
        citations: guide.citations
      }) + '\n```'
    })
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'guide_drafted');
  assert.equal(res.estimatedCostMinor, 0);
  assert.equal(res.updatedGuides.guides.length, 1);
  assert.equal(res.updatedGuides.guides[0].slug, 'crm-data-export-and-portability-guide');
  assert.equal(res.updatedBacklog.topics[0].status, 'drafted');
  assert.equal(res.updatedBacklog.topics[0].generatedAt, '2026-11-27');

  const xml = buildSitemapXml(res.updatedGuides);
  assert.ok(xml.includes(`${SITE_ORIGIN}/guides/crm-data-export-and-portability-guide/`));
  assert.doesNotMatch(xml, /private-uat-worksheet|preview-build|\/research\//);
});

test('agent-seo-builder.mjs --dry-run runs offline and reports dynamic backlog/guides counts with estimatedCostMinor 0', () => {
  const expectedPending = backlogData.topics.filter(t => t.status === 'pending').length;
  const expectedPublished = guidesData.guides.length;
  const expectedNextSlug = backlogData.topics.find(t => t.status === 'pending')?.slug ?? null;
  const out = execFileSync(process.execPath, ['scripts/agent-seo-builder.mjs', '--dry-run'], {
    encoding: 'utf8',
    env: { ...process.env, STACKPILOT_ALLOW_LIVE_SEO: 'false', STACKPILOT_ALLOW_LIVE_AI: 'false' }
  });
  const report = JSON.parse(out);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.ok, true);
  assert.equal(report.pendingTopics, expectedPending);
  assert.equal(report.publishedGuides, expectedPublished);
  assert.equal(report.nextTopicSlug, expectedNextSlug);
  assert.equal(report.estimatedCostMinor, 0);
});

test('agent-seo-builder.yml uses schedule, workflow_dispatch, scoped permissions, and PR flow', () => {
  const wf = readFileSync(new URL('../.github/workflows/agent-seo-builder.yml', import.meta.url), 'utf8');
  assert.match(wf, /cron:\s*'30 3 \* \* 1,3,5'/);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /contents:\s*write/);
  assert.match(wf, /pull-requests:\s*write/);
  assert.match(wf, /gh pr create/);
  assert.doesNotMatch(wf, /git push[^\n]*\bmain\b/);
});

test('static leakage guard blocks Phase 13 SEO builder files and markers from dist/', () => {
  for (const path of ['seo-content-builder.mjs', 'agent-seo-builder.mjs', 'seo-topic-backlog.json']) {
    const res = auditLocalControlPlaneExport([{ path, content: 'clean' }]);
    assert.ok(res.violations.length > 0, `Expected leakage violation for ${path}`);
  }
  const markerRes = auditLocalControlPlaneExport([{ path: 'index.html', content: 'STACKPILOT_ALLOW_LIVE_SEO' }]);
  assert.ok(markerRes.violations.length > 0);
});

test('runSeoContentBuilder wires cleanly through real executeLiveRoutedPrompt, routeAiRequest, and Gemini adapter with mock fetchImpl', async () => {
  const guide = sampleGuide();
  const capturedBodies = [];
  const mockFetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
    capturedBodies.push(JSON.parse(init.body));
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({
          candidates: [
            {
              finishReason: 'STOP',
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: guide.title,
                      metaDescription: guide.metaDescription,
                      summary: guide.summary,
                      sections: guide.sections,
                      checklist: guide.checklist,
                      citations: guide.citations
                    })
                  }
                ]
              }
            }
          ],
          usageMetadata: {
            promptTokenCount: 420,
            candidatesTokenCount: 310
          }
        });
      }
    };
  };

  const adapters = {
    gemini: createGeminiFreeAdapter({ apiKey: 'test-gemini-key-123456', fetchImpl: mockFetch }),
    openai: createOpenAIFallbackAdapter({ apiKey: '', fetchImpl: mockFetch })
  };
  const registry = createFreeTierModelRegistry();

  const syntheticBacklog = {
    schemaVersion: 1,
    topics: [
      {
        slug: 'crm-data-export-and-portability-guide',
        targetTitle: 'CRM Data Export and Portability Buyer Guide',
        focusKeywords: ['crm data export', 'hubspot pipedrive portability'],
        relatedComparisonSlugs: ['hubspot-vs-pipedrive'],
        status: 'pending'
      }
    ]
  };
  const syntheticGuides = { schemaVersion: 1, guides: [] };

  const res = await runSeoContentBuilder({
    backlog: syntheticBacklog,
    existingGuides: syntheticGuides,
    verifiedVendorFacts: verifiedFacts,
    allowLiveSeo: true,
    allowLiveAi: true,
    now: NOW,
    runAiPrompt: (request) => executeLiveRoutedPrompt({
      router: { routeAiRequest },
      adapters,
      registry,
      request: {
        taskClass: request.taskClass,
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        requestedTokens: request.requestedTokens,
        maxOutputTokens: Math.max(Number(request.maxOutputTokens) || 0, 2048)
      },
      allowLiveNetwork: true,
      env: { STACKPILOT_ALLOW_LIVE_AI: 'true' },
      now: NOW
    })
  });

  assert.equal(res.ok, true);
  assert.equal(res.status, 'guide_drafted');
  assert.equal(res.selectedModel, 'gemini-3-5-flash-lite');
  assert.equal(res.estimatedCostMinor, 0);
  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].generationConfig.maxOutputTokens, 2048);
  assert.equal(res.updatedGuides.guides.length, 1);
});

test('parseAndValidateAiGuideResponse normalizes string-array citations and shapes while keeping strict URL allowlist', () => {
  const topic = backlogData.topics[0];
  const guide = sampleGuide();
  const normalized = parseAndValidateAiGuideResponse(JSON.stringify({
    title: guide.title,
    metaDescription: 'Compare HubSpot and Pipedrive CSV and XLSX export capabilities, record limits, Super Admin export approvals, and archive portability checks before CRM migration planning.',
    summary: guide.summary,
    sections: [
      { title: guide.sections[0].heading, content: guide.sections[0].body },
      { title: guide.sections[1].heading, text: guide.sections[1].body },
      { title: guide.sections[2].heading, content: guide.sections[2].body },
      { title: guide.sections[3].heading, text: guide.sections[3].body }
    ],
    checklist: [
      { text: guide.checklist[0] },
      { item: guide.checklist[1] },
      guide.checklist[2]
    ],
    citations: [
      'https://knowledge.hubspot.com/import-and-export/export-records',
      'https://knowledge.hubspot.com/import-and-export/export-records',
      { title: 'Pipedrive Storage & Export Docs', url: 'https://support.pipedrive.com/en/article/how-can-i-free-up-space' },
      'https://knowledge.hubspot.com/'
    ]
  }), topic, verifiedFacts, '2026-11-27');

  assert.ok(normalized.metaDescription.length <= 160);
  assert.ok(normalized.metaDescription.length >= 50);
  assert.equal(normalized.citations.length, 3);
  assert.deepEqual(normalized.citations[0], {
    label: 'HubSpot Export Records Docs',
    url: 'https://knowledge.hubspot.com/import-and-export/export-records'
  });
  assert.deepEqual(normalized.citations[1], {
    label: 'Pipedrive Storage & Export Docs',
    url: 'https://support.pipedrive.com/en/article/how-can-i-free-up-space'
  });
  assert.deepEqual(normalized.citations[2], {
    label: 'HubSpot Knowledge Base',
    url: 'https://knowledge.hubspot.com/'
  });

  const validated = validateAgentBuyerGuides({ schemaVersion: 1, guides: [normalized] }, verifiedFacts, { today: '2026-11-27' });
  assert.equal(validated.guides.length, 1);
});

test('parseAndValidateAiGuideResponse rejects hallucinated string URLs in citations fail-closed', () => {
  const topic = backlogData.topics[0];
  const guide = sampleGuide();
  assert.throws(
    () => parseAndValidateAiGuideResponse(JSON.stringify({
      title: guide.title,
      metaDescription: guide.metaDescription,
      summary: guide.summary,
      sections: guide.sections,
      checklist: guide.checklist,
      citations: ['https://invented.example/pricing']
    }), topic, verifiedFacts, '2026-11-27'),
    /citation|verified|allowlist/i
  );
});
