/* First-party, local-only comparison picker. Uses DOM APIs and textContent only, zero external URLs. */
const form = document.querySelector('#compare-form');
const byId = (id) => document.querySelector('#' + id);
const search = byId('compare-search');
const category = byId('compare-category');
const workflow = byId('compare-workflow');
const first = byId('compare-first');
const second = byId('compare-second');
const third = byId('compare-third');
const result = byId('comparison-result');
const error = byId('comparison-error');
const download = byId('download-comparison-csv');
const downloadStatus = byId('comparison-download-status');
const seats = byId('compare-seats');
const traffic = byId('compare-traffic');
const copyShare = byId('copy-share-link');
const shareStatus = byId('share-link-status');
const pricingNotice = byId('pricing-change-notice');
const copyShareLabel = copyShare ? copyShare.textContent : '';

const safeId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEFAULT_PAIRS = {
  CRM: ['hubspot', 'pipedrive'],
  SEO: ['ahrefs', 'semrush'],
  Hosting: ['cloudways', 'kinsta'],
  'Managed Hosting': ['cloudways', 'kinsta']
};
const normCat = (c) => (c === 'Hosting' ? 'Managed Hosting' : c);
let latestCsv = '';

/* Load catalog from inline JSON script element first; fall back to form dataset (VM test compat). */
let catalog = [];
let comparisons = [];
try {
  const catalogEl = document.querySelector('#compare-catalog-data');
  const raw = catalogEl ? catalogEl.textContent : (form ? form.dataset.catalog : '');
  if (raw) {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      catalog = parsed.filter(
        (item) => item && safeId.test(item.id) && typeof item.name === 'string' && typeof item.category === 'string'
      );
    } else if (parsed && Array.isArray(parsed.products)) {
      catalog = parsed.products.filter(
        (item) => item && safeId.test(item.id) && typeof item.name === 'string' && typeof item.category === 'string'
      );
      comparisons = Array.isArray(parsed.comparisons) ? parsed.comparisons : [];
    }
  }
} catch {
  catalog = [];
  comparisons = [];
}

function clear() {
  latestCsv = '';
  if (download) download.disabled = true;
  if (downloadStatus) downloadStatus.textContent = '';
  result.replaceChildren();
  if (error) error.textContent = '';
}

function candidates() {
  const query = (search ? search.value : '').trim().toLowerCase();
  const activeCat = normCat(category ? category.value : '');
  return catalog.filter((item) => {
    const tags = Array.isArray(item.workflowTags) ? item.workflowTags : [];
    return (
      normCat(item.category) === activeCat &&
      (!workflow || !workflow.value || tags.includes(workflow.value)) &&
      (!query ||
        item.name.toLowerCase().includes(query) ||
        tags.some((tag) => tag.includes(query)))
    );
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function option(select, item, selected) {
  const node = document.createElement('option');
  node.value = item.id;
  node.textContent = item.name;
  node.selected = item.id === selected;
  select.append(node);
}

function syncUrl() {
  try {
    const params = new URLSearchParams(location.search);
    const ids = [
      first ? first.value : '',
      second ? second.value : '',
      third ? third.value : ''
    ].filter(Boolean);
    for (const [key, index] of [['a', 0], ['b', 1], ['c', 2]]) {
      if (ids[index]) params.set(key, ids[index]); else params.delete(key);
    }
    params.delete('tools');
    if (category && category.value) params.set('category', category.value);
    if (seats) params.set('seats', seats.value);
    if (traffic) params.set('traffic', traffic.value);
    const query = params.toString();
    history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + (location.hash || ''));
    updatePricingNotice();
  } catch {
    /* Ignore in sandboxed or restricted contexts */
  }
}

function renderSelections(preserve = []) {
  const activeCat = normCat(category ? category.value : '');
  const tags = [
    ...new Set(
      catalog
        .filter((item) => normCat(item.category) === activeCat)
        .flatMap((item) => (Array.isArray(item.workflowTags) ? item.workflowTags : []))
    )
  ].sort();
  if (workflow) {
    workflow.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'All workflows';
    workflow.append(all);
    for (const tag of tags) option(workflow, { id: tag, name: tag }, (workflow.dataset && workflow.dataset.selected) || '');
    if (workflow.dataset) workflow.dataset.selected = workflow.value;
  }
  const pool = candidates();
  const poolIds = new Set(pool.map((item) => item.id));
  const defaults = DEFAULT_PAIRS[category ? category.value : ''] || DEFAULT_PAIRS[activeCat] || [];
  const defaultFirst = defaults[0] && poolIds.has(defaults[0]) ? defaults[0] : (pool[0]?.id || '');
  const defaultSecond = defaults[1] && poolIds.has(defaults[1]) ? defaults[1] : (pool.find((item) => item.id !== defaultFirst)?.id || '');
  const fallbackDefaults = [defaultFirst, defaultSecond];
  for (const [select, index] of [[first, 0], [second, 1]]) {
    if (!select) continue;
    select.replaceChildren();
    const target = preserve[index] && poolIds.has(preserve[index]) ? preserve[index] : fallbackDefaults[index];
    for (const item of pool) option(select, item, target);
  }
  if (third) {
    third.replaceChildren();
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'No third tool';
    third.append(none);
    for (const item of pool) option(third, item, preserve[2] || '');
  }
  if (first && second && first.value && first.value === second.value) dedupeSelections(first);
  clear();
}

function safeState() {
  const params = new URLSearchParams(location.search);
  const requestedCategory = params.get('category');
  if (requestedCategory && category) {
    const opts = [...category.options];
    const direct = opts.find((o) => o.value === requestedCategory);
    const mapped = !direct && requestedCategory === 'Managed Hosting' ? opts.find((o) => o.value === 'Hosting') : null;
    if (direct) category.value = direct.value;
    else if (mapped) category.value = mapped.value;
  }
  const knownIds = new Set(catalog.map((item) => item.id));
  const requested = ['a', 'b', 'c'].map((key) => params.get(key) || '').filter(Boolean);
  const legacy = (params.get('tools') || '').split(',').filter(Boolean);
  const ids = (requested.length ? requested : legacy).filter((id, index, all) =>
    safeId.test(id) && knownIds.has(id) && all.indexOf(id) === index
  ).slice(0, 3);
  for (const [input, key] of [[seats, 'seats'], [traffic, 'traffic']]) {
    if (!input) continue;
    const value = Number(params.get(key));
    const min = Number(input.min || 0);
    const max = Number(input.max || 1000000);
    const step = Number(input.step || 1);
    const aligned = Number.isFinite(step) && step > 0 && Math.abs((value - min) / step - Math.round((value - min) / step)) < 1e-8;
    if (Number.isFinite(value) && value >= min && value <= max && aligned) input.value = String(value);
  }
  renderSelections(ids);
  updateContextLabels();
  updatePricingNotice();
}

function selectedItems() {
  const ids = [first?.value, second?.value, third?.value].filter(Boolean);
  return ids.map((id) => catalog.find((item) => item.id === id)).filter(Boolean);
}

function updatePricingNotice() {
  if (!pricingNotice) return;
  const items = selectedItems();
  const names = items.map((item) => item.name);
  const subject = names.length ? `Pricing change updates: ${names.join(', ')}` : 'Vendor pricing change updates';
  const body = [
    'Please notify me if public pricing information changes for these software candidates:',
    names.length ? names.map((name) => `- ${name}`).join('\n') : '- (select tools on the comparison page)',
    '',
    `Planning context: ${seats?.value || 'not set'} seats; ${traffic?.value || 'not set'} monthly visits.`,
    'I understand current vendor pricing has not been verified by StackPilot AI.'
  ].join('\n');
  pricingNotice.setAttribute('href', `mailto:hello@stackpilotai.app?${new URLSearchParams({ subject, body })}`);
}

function updateContextLabels() {
  const seatsValue = byId('compare-seats-value');
  const trafficValue = byId('compare-traffic-value');
  if (seatsValue && seats) seatsValue.textContent = seats.value;
  if (trafficValue && traffic) trafficValue.textContent = Number(traffic.value).toLocaleString();
}

function cell(tag, value) {
  const node = document.createElement(tag);
  node.textContent = String(value);
  return node;
}

function csvCell(value) {
  const text = String(value);
  return '"' + (/^[=+\-@\t\r]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

function buildCsv(items) {
  const rows = [['category', 'candidate', 'workflow_tags', 'evidence_status']];
  for (const item of items) {
    const tags = Array.isArray(item.workflowTags) ? item.workflowTags : [];
    rows.push([item.category, item.name, tags.join(';'), 'CANDIDATE_UNVERIFIED']);
  }
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function findDeepDiveSlug(id1, id2) {
  if (!comparisons.length) return null;
  for (const c of comparisons) {
    if (
      (c.firstId === id1 && c.secondId === id2) ||
      (c.firstId === id2 && c.secondId === id1)
    ) {
      return { slug: c.slug, title: c.title };
    }
    const slugPattern = id1 + '-vs-' + id2;
    const slugPatternRev = id2 + '-vs-' + id1;
    if (c.slug === slugPattern || c.slug === slugPatternRev) {
      return { slug: c.slug, title: c.title };
    }
  }
  return null;
}

function dedupeSelections(changedSelect) {
  const slots = [first, second, third].filter(Boolean);
  const changedVal = changedSelect.value;
  if (!changedVal) return;
  for (const slot of slots) {
    if (slot === changedSelect) continue;
    if (slot.value === changedVal) {
      /* Find next distinct value in this slot's options */
      const pool = [...slot.options];
      const nextOpt = pool.find((opt) => opt.value && opt.value !== changedVal);
      if (nextOpt) slot.value = nextOpt.value;
    }
  }
}

function compare(event) {
  event.preventDefault();
  clear();
  const selected = [
    first ? first.value : '',
    second ? second.value : '',
    third ? third.value : ''
  ].filter(Boolean);
  const pool = candidates();
  const items = selected.map((id) => pool.find((item) => item.id === id));
  if (selected.length < 2 || new Set(selected).size !== selected.length || items.some((item) => !item)) {
    if (error) error.textContent = 'Select two or three different tools from the same filtered category.';
    return;
  }

  const title = cell('h3', items.map((item) => item.name).join(' vs '));
  const note = cell('p', 'Candidate-only comparison. Pricing, claims, and suitability remain unverified; no winner is calculated.');
  const wrapper = document.createElement('div');
  wrapper.className = 'table-scroll';
  wrapper.tabIndex = 0;
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute(
    'aria-label',
    (category ? category.value : '') + ' candidate comparison table, scroll horizontally for all columns'
  );

  const table = document.createElement('table');
  table.id = 'comparison-table';
  table.append(cell('caption', (category ? category.value : '') + ' candidate comparison'));

  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.append(cell('th', 'Field'));
  for (const item of items) {
    const th = cell('th', item.name);
    th.scope = 'col';
    headRow.append(th);
  }
  head.append(headRow);
  table.append(head);

  const body = document.createElement('tbody');
  for (const [label, getter] of [
    ['Category', (item) => item.category],
    ['Workflow tags', (item) => (Array.isArray(item.workflowTags) ? item.workflowTags : []).join(', ') || 'Unspecified'],
    ['Evidence status', () => 'Candidate — unverified']
  ]) {
    const row = document.createElement('tr');
    const header = cell('th', label);
    header.scope = 'row';
    row.append(header);
    for (const item of items) row.append(cell('td', getter(item)));
    body.append(row);
  }

  /* Vendor official links row */
  const linksRow = document.createElement('tr');
  const linksHeader = cell('th', 'Official documentation');
  linksHeader.scope = 'row';
  linksRow.append(linksHeader);
  for (const item of items) {
    const td = document.createElement('td');
    if (item.officialUrl && /^https?:\/\//.test(item.officialUrl)) {
      const a = document.createElement('a');
      a.href = item.officialUrl;
      a.textContent = 'Vendor docs ↗';
      a.setAttribute('rel', 'noopener noreferrer');
      a.setAttribute('target', '_blank');
      td.append(a);
    } else {
      td.textContent = 'See vendor site';
    }
    linksRow.append(td);
  }
  body.append(linksRow);

  /* Software profile links row */
  const profileRow = document.createElement('tr');
  const profileHeader = cell('th', 'StackPilot profile');
  profileHeader.scope = 'row';
  profileRow.append(profileHeader);
  for (const item of items) {
    const td = document.createElement('td');
    const a = document.createElement('a');
    a.href = '/software/' + item.id + '/';
    a.textContent = item.name + ' profile';
    td.append(a);
    profileRow.append(td);
  }
  body.append(profileRow);

  table.append(body);
  wrapper.append(table);
  result.append(title, note, wrapper);

  /* Deep-dive banner — only when comparisons catalog has entries */
  if (comparisons.length && items.length >= 2) {
    const deepDive = findDeepDiveSlug(items[0].id, items[1].id);
    if (deepDive) {
      const banner = document.createElement('p');
      banner.className = 'deep-dive-banner';
      const link = document.createElement('a');
      link.href = '/compare/' + deepDive.slug + '/';
      link.textContent = 'View full deep-dive: ' + items[0].name + ' vs ' + items[1].name + ' \u2192';
      banner.append(link);
      result.append(banner);
    }
  }

  latestCsv = buildCsv(items);
  if (download) download.disabled = false;
  syncUrl();
}

if (category) {
  category.addEventListener('change', () => {
    if (workflow && workflow.dataset) workflow.dataset.selected = '';
    renderSelections();
    syncUrl();
  });
}
if (workflow) {
  workflow.addEventListener('change', () => {
    if (workflow.dataset) workflow.dataset.selected = workflow.value;
    renderSelections([
      first ? first.value : '',
      second ? second.value : '',
      third ? third.value : ''
    ]);
    syncUrl();
  });
}
if (search) search.addEventListener('input', () => {
  renderSelections([
    first ? first.value : '',
    second ? second.value : '',
    third ? third.value : ''
  ]);
  syncUrl();
});
for (const select of [first, second, third].filter(Boolean)) {
  select.addEventListener('change', () => {
    clear();
    syncUrl();
    updatePricingNotice();
  });
}
for (const input of [seats, traffic].filter(Boolean)) input.addEventListener('input', () => {
  updateContextLabels();
  syncUrl();
});
if (copyShare) copyShare.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    if (copyShare) copyShare.textContent = 'Link Copied';
    if (shareStatus) shareStatus.textContent = 'Share link copied.';
  } catch {
    if (copyShare) copyShare.textContent = copyShareLabel;
    if (shareStatus) shareStatus.textContent = 'Could not copy automatically. Copy the link from your address bar.';
  }
});
if (form) form.addEventListener('submit', compare);

if (download) {
  download.addEventListener('click', () => {
    if (!latestCsv) return;
    const blob = new Blob([latestCsv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'stackpilot-candidate-comparison-' + (category ? category.value.toLowerCase() : 'comparison') + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (downloadStatus) downloadStatus.textContent = 'CSV saved on your device. No data was sent to StackPilot.';
  });
}

safeState();
