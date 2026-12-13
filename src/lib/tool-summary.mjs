const STATUS_MATCH = /^(?:Status|Outcome|Readiness|Scope result|Hosting cutover planning outcome):\s*(.+)$/i;
const METRIC_VALUE = /(?:^|:\s*)(?:INR|USD|EUR|GBP|[$€£₹])?\s*\d[\d,.]*(?:%|\s*(?:minutes?|months?|seats?|pages?|URLs?|records?))?/i;
const FINDING = /^(?:Blocker:|Unresolved blockers:|.*(?:UNKNOWN|UNVERIFIED|not assessed|not verified|above user|exceeds|excess|discrepancy|within user target|above user target).*)/i;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function outcome(report) {
  const lines = report.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const found = lines.map((line) => ({ line, match: line.match(STATUS_MATCH) })).find((item) => item.match);
  const raw = found?.match?.[1] || '';
  if (/NO[_ -]?GO|ABOVE_USER_CAP|EMPTY_SCOPE|exceeds|failed/i.test(raw)) return { label: raw || 'REVIEW REQUIRED', tone: 'negative' };
  if (/WITHIN_USER_CAP/i.test(raw)) return { label: raw, tone: 'positive' };
  if (/READY|INCOMPLETE|UNKNOWN|unverified/i.test(raw)) return { label: raw || 'READY FOR REVIEW', tone: 'caution' };
  if (/Estimated total over horizon/i.test(found?.line || '')) return { label: 'ESTIMATE READY', tone: 'caution' };
  return { label: 'CHECKLIST READY', tone: 'caution' };
}

/** Render an untrusted, locally generated plain-text report as a safe visual summary. */
export function renderToolSummary(root, report, overrides = {}) {
  if (!root || typeof report !== 'string' || !report.trim()) return clearToolSummary(root);
  const lines = report.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const state = overrides.status ? { label: overrides.status, tone: overrides.tone || outcome(report).tone } : outcome(report);
  const metrics = overrides.metrics || lines
    .filter((line) => line.includes(':') && METRIC_VALUE.test(line) && !STATUS_MATCH.test(line))
    .slice(0, 3)
    .map((line) => {
      const splitAt = line.indexOf(':');
      return [line.slice(0, splitAt).replace(/^\s+/, ''), line.slice(splitAt + 1).trim()];
    });
  const findings = overrides.findings || lines.filter((line) => FINDING.test(line)).slice(0, 6);

  const fragment = document.createDocumentFragment();
  const badge = node('p', state.label, `tool-summary-status is-${state.tone}`);
  badge.setAttribute('aria-label', `Summary status: ${state.label}`);
  fragment.append(badge);

  if (metrics.length) {
    const grid = node('dl', undefined, 'tool-summary-metrics');
    for (const [label, value] of metrics) {
      const tile = node('div', undefined, 'tool-summary-metric');
      tile.append(node('dt', label), node('dd', value));
      grid.append(tile);
    }
    fragment.append(grid);
  }

  const section = node('section', undefined, 'tool-summary-findings');
  section.setAttribute('aria-label', 'Findings and next checks');
  section.append(node('h3', findings.length ? 'Findings and next checks' : 'Next step'));
  const list = node('ul');
  for (const finding of findings) list.append(node('li', String(finding).replace(/^(?:Blocker:|Unresolved blockers:)\s*/i, '')));
  if (!findings.length) list.append(node('li', 'Review the plain-text report and confirm the relevant evidence directly with your team or provider.'));
  section.append(list);
  fragment.append(section);
  root.replaceChildren(fragment);
}

export function clearToolSummary(root) {
  root?.replaceChildren();
}
