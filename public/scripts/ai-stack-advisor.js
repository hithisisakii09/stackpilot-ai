const PRIORITY_DEFAULTS = Object.freeze({
  CRM: 'Predictable per-seat pricing and clean CSV export',
  SEO: 'Daily keyword tracking and predictable team-seat costs',
  Hosting: 'Managed WordPress backups, staging, and predictable traffic billing'
});
const DEFAULT_PRIORITY_SET = new Set(Object.values(PRIORITY_DEFAULTS));

function possessive(name) {
  return String(name || '').endsWith('s') ? `${name}'` : `${name}'s`;
}

function byId(id) {
  return document.getElementById(id);
}

function loadEmbeddedData() {
  const el = byId('advisor-catalog-data');
  if (!el || !el.textContent) return { catalog: [], comparisons: [] };
  try {
    const parsed = JSON.parse(el.textContent);
    return {
      catalog: Array.isArray(parsed.catalog) ? parsed.catalog : [],
      comparisons: Array.isArray(parsed.comparisons) ? parsed.comparisons : []
    };
  } catch {
    return { catalog: [], comparisons: [] };
  }
}

function normalizeStartingPrice(raw) {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
}

function estimateMonthlyUsd(item, seats) {
  const price = normalizeStartingPrice(item?.startingPriceUsdPerSeat);
  if (price === null) return null;
  return item.billingModel === 'flat-monthly'
    ? price
    : price * seats;
}

function evaluateWithinBudget(estimatedMonthlyUsd, monthlyBudgetUsd) {
  if (estimatedMonthlyUsd === null) return null;
  if (typeof monthlyBudgetUsd !== 'number' || !Number.isFinite(monthlyBudgetUsd)) return null;
  return monthlyBudgetUsd === 0
    ? estimatedMonthlyUsd === 0
    : estimatedMonthlyUsd <= monthlyBudgetUsd;
}

function formatBudgetClause(entry, monthlyBudgetUsd) {
  if (entry.monthly === null) {
    return 'price unknown — confirm current pricing directly with vendor';
  }
  const bundleMin = entry.item.seatBundleMin || (entry.item.id === 'monday-crm' ? 3 : null);
  if (bundleMin && typeof entry.item.startingPriceUsdPerSeat === 'number') {
    return `list base rate $${entry.item.startingPriceUsdPerSeat}/seat/mo — sold in fixed multi-seat bundles (${bundleMin}-seat min); verify bundle tier against your $${monthlyBudgetUsd}/mo budget`;
  }
  return `${entry.withinBudget ? 'within' : 'above'} your $${monthlyBudgetUsd}/mo budget at ~$${entry.monthly}/mo`;
}

function formatTradeoffLine(entry) {
  const bundleMin = entry.item.seatBundleMin || (entry.item.id === 'monday-crm' ? 3 : null);
  if (bundleMin && typeof entry.item.startingPriceUsdPerSeat === 'number') {
    return `${entry.item.name}: $${entry.item.startingPriceUsdPerSeat}/seat/mo list base rate — sold in fixed multi-seat bundles (${bundleMin}-seat min); verify bundle tier for your exact headcount.`;
  }
  const costText = entry.monthly === null
    ? 'price unknown'
    : `~$${entry.monthly}/mo (${entry.item.billingModel})`;
  return `${entry.item.name}: ${costText}; ${entry.item.highlight}`;
}

function findComparisonSlug(comparisons, firstId, secondId) {
  const match = comparisons.find(
    (c) =>
      (c.firstId === firstId && c.secondId === secondId) ||
      (c.firstId === secondId && c.secondId === firstId)
  );
  return match ? match.slug : null;
}

function computeClientFallback(input, embedded) {
  const candidates = embedded.catalog
    .filter((item) => item.category === input.category)
    .map((item) => ({
      ...item,
      startingPriceUsdPerSeat: normalizeStartingPrice(item.startingPriceUsdPerSeat)
    }));
  const terms = input.priority.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
  const currentLower = (input.currentTool || '').toLowerCase();

  const scored = candidates.map((item) => {
    const monthly = estimateMonthlyUsd(item, input.seats);
    const withinBudget = evaluateWithinBudget(monthly, input.monthlyBudgetUsd);
    const text = `${item.name} ${item.description} ${item.highlight} ${item.docText || ''}`.toLowerCase();
    const keywordHits = terms.reduce((acc, term) => acc + (text.includes(term) ? 1 : 0), 0);
    const wantsExport = /\b(csv|xlsx?|export|portab)/i.test(input.priority);
    const exportNote = wantsExport
      ? (item.exportDocumented || /\b(csv|xlsx?|export)\b/i.test(text)
          ? 'Export/CSV terms are documented in this vendor snapshot.'
          : 'Export/CSV terms are not documented in this snapshot — confirm directly with the vendor.')
      : null;
    const isCurrent = currentLower && (item.id === currentLower || item.name.toLowerCase() === currentLower);

    let score = 0;
    if (withinBudget === true) {
      score += 50;
    } else if (withinBudget === false) {
      const budgetRatio = input.monthlyBudgetUsd > 0 ? monthly / input.monthlyBudgetUsd : monthly + 1;
      score -= Math.min(40, Math.round((budgetRatio - 1) * 20));
    }
    score += keywordHits * 15;
    if (wantsExport && (item.exportDocumented || /\b(csv|xlsx?|export)\b/i.test(text))) score += 10;
    if (item.billingModel === 'flat-monthly' && input.seats >= 10) score += 10;
    if (isCurrent) score -= 5;

    return { item, monthly, withinBudget, exportNote, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.monthly === null && b.monthly !== null) return 1;
    if (a.monthly !== null && b.monthly === null) return -1;
    if (a.monthly !== null && b.monthly !== null && a.monthly !== b.monthly) return a.monthly - b.monthly;
    return a.item.name.localeCompare(b.item.name);
  });
  const top = scored.slice(0, 3);
  const primary = top[0];
  const comparisonSlug = top.length >= 2 ? findComparisonSlug(embedded.comparisons, top[0].item.id, top[1].item.id) : null;

  return {
    ok: true,
    mode: 'grounded-fallback',
    category: input.category,
    seats: input.seats,
    monthlyBudgetUsd: input.monthlyBudgetUsd,
    recommendedIds: top.map((e) => e.item.id),
    recommendations: top.map((e) => ({
      id: e.item.id,
      name: e.item.name,
      category: e.item.category,
      startingPriceUsdPerSeat: e.item.startingPriceUsdPerSeat,
      billingModel: e.item.billingModel,
      seatBundleMin: e.item.seatBundleMin || null,
      estimatedMonthlyUsd: e.monthly,
      estimatedAnnualUsd: e.monthly === null ? null : e.monthly * 12,
      withinBudget: e.withinBudget,
      exportNote: e.exportNote,
      highlight: e.item.highlight,
      profileUrl: `/software/${e.item.id}/`
    })),
    comparisonUrl: comparisonSlug ? `/compare/${comparisonSlug}/` : '/compare/',
    summary: primary
      ? `Based on ${input.category} documentation snapshots for ${input.seats} ${input.seats === 1 ? 'seat' : 'seats'}, ${primary.item.name} (${formatBudgetClause(primary, input.monthlyBudgetUsd)}) is the closest starting-tier match for "${input.priority}".`
      : 'No matching tools found in this category.',
    tradeoffs: top.map(formatTradeoffLine),
    estimatedMonthlyUsd: primary ? primary.monthly : null,
    nextSteps: [
      primary ? `Review ${possessive(primary.item.name)} dated vendor-doc snapshot and limits before requesting a quote.` : 'Browse the software directory.',
      comparisonSlug ? `Compare ${top[0].item.name} vs ${top[1].item.name} side-by-side.` : 'Run the interactive 12-36 month cost calculator with your vendor quotes.',
      'Confirm annual vs. monthly billing and add-on fees directly with each vendor.'
    ]
  };
}

function renderResults(data, submittedInput = null, embedded = null) {
  const resultsEl = byId('advisor-results');
  const summaryEl = byId('advisor-summary');
  const cardsEl = byId('advisor-cards');
  const tradeoffsEl = byId('advisor-tradeoffs');
  const stepsEl = byId('advisor-next-steps');
  const compareCtaEl = byId('advisor-compare-cta');
  if (!resultsEl || !summaryEl || !cardsEl || !tradeoffsEl || !stepsEl || !compareCtaEl) return;

  const embeddedById = new Map(((embedded && embedded.catalog) || []).map((c) => [c.id, c]));
  const wantsExport = /\b(csv|xlsx?|export|portab)/i.test(submittedInput?.priority || '');
  const requestedSeats = submittedInput?.seats || data.seats || 10;

  summaryEl.textContent = `${data.summary} (${data.mode === 'ai' ? 'AI-formatted summary from catalog data' : 'Deterministic catalog score'})`;

  cardsEl.replaceChildren();
  for (const rec of data.recommendations || []) {
    const meta = embeddedById.get(rec.id) || {};
    const bundleMin = rec.seatBundleMin || meta.seatBundleMin || (rec.id === 'monday-crm' ? 3 : null);

    const card = document.createElement('article');
    card.className = 'card';

    const title = document.createElement('h3');
    title.textContent = rec.name;

    const costLine = document.createElement('p');
    const unit = rec.billingModel === 'flat-monthly' ? '/mo flat' : '/seat/mo';
    if (
      typeof rec.startingPriceUsdPerSeat === 'number' &&
      bundleMin
    ) {
      costLine.textContent = `List base rate: $${rec.startingPriceUsdPerSeat}${unit} (sold in fixed multi-seat bundles, ${bundleMin}-seat min — verify bundle tier for ${requestedSeats} seats)`;
    } else if (
      typeof rec.startingPriceUsdPerSeat === 'number' &&
      typeof rec.estimatedMonthlyUsd === 'number' &&
      typeof rec.estimatedAnnualUsd === 'number'
    ) {
      costLine.textContent = `Starting tier: $${rec.startingPriceUsdPerSeat}${unit} · Est. $${rec.estimatedMonthlyUsd.toLocaleString('en-US')}/mo ($${rec.estimatedAnnualUsd.toLocaleString('en-US')}/yr)`;
    } else {
      costLine.textContent = 'Starting tier: price unknown — confirm current pricing directly with vendor';
    }

    const highlight = document.createElement('p');
    highlight.textContent = rec.highlight;

    const children = [title, costLine, highlight];

    const exportNote = rec.exportNote || (wantsExport
      ? (meta.exportDocumented || /\b(csv|xlsx?|export)\b/i.test(`${rec.highlight || ''} ${meta.docText || ''}`)
          ? 'Priority check: CSV/export terms are documented in this vendor snapshot.'
          : 'Priority check: Export terms are not documented in this snapshot — confirm directly with the vendor.')
      : null);
    if (exportNote) {
      const noteEl = document.createElement('p');
      noteEl.className = 'helper';
      noteEl.textContent = exportNote;
      children.push(noteEl);
    }

    const linkWrap = document.createElement('p');
    linkWrap.className = 'card-profile-link';
    const link = document.createElement('a');
    link.href = rec.profileUrl || `/software/${rec.id}/`;
    link.textContent = `View ${rec.name} profile →`;
    linkWrap.append(link);
    children.push(linkWrap);

    card.append(...children);
    cardsEl.append(card);
  }

  tradeoffsEl.replaceChildren();
  for (const item of data.tradeoffs || []) {
    const li = document.createElement('li');
    li.textContent = item;
    tradeoffsEl.append(li);
  }

  stepsEl.replaceChildren();
  for (const step of data.nextSteps || []) {
    const li = document.createElement('li');
    li.textContent = step;
    stepsEl.append(li);
  }

  compareCtaEl.replaceChildren();
  if (data.comparisonUrl) {
    const a = document.createElement('a');
    a.href = data.comparisonUrl;
    a.textContent = 'Open side-by-side comparison →';
    compareCtaEl.append(a);
  }

  resultsEl.hidden = false;
}

function initAdvisor() {
  const form = byId('advisor-form');
  const statusEl = byId('advisor-status');
  const resultsEl = byId('advisor-results');
  const submitBtn = byId('advisor-submit');
  if (!form) return;

  const embedded = loadEmbeddedData();
  const categoryEl = byId('advisor-category');
  const priorityEl = byId('advisor-priority');

  if (categoryEl && priorityEl) {
    categoryEl.addEventListener('change', () => {
      const nextDefault = PRIORITY_DEFAULTS[categoryEl.value] || PRIORITY_DEFAULTS.CRM;
      priorityEl.placeholder = nextDefault;
      const currentVal = priorityEl.value.trim();
      if (!currentVal || DEFAULT_PRIORITY_SET.has(currentVal)) {
        priorityEl.value = nextDefault;
      }
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const category = byId('advisor-category')?.value || 'CRM';
    const seats = Number.parseInt(byId('advisor-seats')?.value || '10', 10);
    const monthlyBudgetUsd = Number.parseFloat(byId('advisor-budget')?.value || '250');
    const priority = (byId('advisor-priority')?.value || '').trim();
    const currentTool = (byId('advisor-current-tool')?.value || '').trim();

    if (!Number.isInteger(seats) || seats < 1 || seats > 500) {
      if (statusEl) statusEl.textContent = 'Enter a whole number of seats between 1 and 500.';
      return;
    }
    if (!Number.isFinite(monthlyBudgetUsd) || monthlyBudgetUsd < 0 || monthlyBudgetUsd > 50000) {
      if (statusEl) statusEl.textContent = 'Enter a monthly budget between $0 and $50,000.';
      return;
    }
    if (!priority || priority.length > 200 || /[<>]/.test(priority)) {
      if (statusEl) statusEl.textContent = 'Enter a priority (1–200 characters, no HTML tags).';
      return;
    }

    const payload = { category, seats, monthlyBudgetUsd, priority, currentTool };
    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'Evaluating catalog snapshots...';

    try {
      const response = await fetch('/api/stack-advisor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        if (data && data.ok) {
          renderResults(data, payload, embedded);
          if (statusEl) statusEl.textContent = `Shortlist ready (${data.recommendations?.length || 0} tools).`;
          return;
        }
      }

      if (response.status === 404 || response.status === 405 || response.status >= 500) {
        const fallback = computeClientFallback(payload, embedded);
        renderResults(fallback, payload, embedded);
        if (statusEl) statusEl.textContent = `Shortlist ready (${fallback.recommendations.length} tools, local catalog scorer).`;
        return;
      }

      const errData = await response.json().catch(() => null);
      if (statusEl) statusEl.textContent = errData?.error || 'Could not evaluate stack request.';
    } catch {
      const fallback = computeClientFallback(payload, embedded);
      renderResults(fallback, payload, embedded);
      if (statusEl) statusEl.textContent = `Shortlist ready (${fallback.recommendations.length} tools, local catalog scorer).`;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  form.addEventListener('reset', () => {
    if (resultsEl) resultsEl.hidden = true;
    if (statusEl) statusEl.textContent = '';
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAdvisor);
} else {
  initAdvisor();
}
