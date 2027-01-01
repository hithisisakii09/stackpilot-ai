// Luminous Bento Editorial — First-Party Interactive Module
// Zero external URLs, zero inline handlers, strict CSP compliant.

const BRIEFINGS = {
  'hubspot-vs-salesforce-starter': {
    label: 'CRM Brief · 60s',
    slides: [
      {
        title: '1. Seat & Contact Tier Traps',
        body: 'HubSpot Starter bundles marketing contacts separately from paid Sales seats; Salesforce Starter Suite bills per user with strict record limits.'
      },
      {
        title: '2. Automation & Workflow Ceilings',
        body: 'Confirm whether multi-step sequences and custom objects require an upgrade to Pro or Enterprise tiers before committing annual seats.'
      },
      {
        title: '3. Data Export & Portability',
        body: 'Verify bulk CSV/API export rights for notes, deals, and email logs in writing so switching costs remain predictable.'
      },
      {
        title: '4. Next Step: Audit Your Quotes',
        body: 'Use the Cost-Share Quote Matrix or CRM Seat Audit on StackPilot AI with your own vendor quotes before signing.'
      }
    ]
  },
  'seo-seat-pricing-traps': {
    label: 'SEO Brief · 60s',
    slides: [
      {
        title: '1. Extra User Seats Add Up Fast',
        body: 'Most SEO suites charge a high base tier for 1 user, then add substantial monthly fees for each additional agency analyst.'
      },
      {
        title: '2. Crawl Credits vs Keyword Lookups',
        body: 'Check monthly site-audit crawl caps separately from daily rank-tracking quotas—agencies often hit crawl limits first.'
      },
      {
        title: '3. Reporting & API Add-Ons',
        body: 'Looker Studio connectors and automated white-label PDFs are frequently gated behind higher tiers or paid add-ons.'
      },
      {
        title: '4. Next Step: Scope Your Crawl',
        body: 'Run the SEO Audit Scope Planner locally in your browser to estimate your exact URL inventory before requesting quotes.'
      }
    ]
  },
  'kinsta-vs-wp-engine-cutover': {
    label: 'Hosting Brief · 60s',
    slides: [
      {
        title: '1. Visit Counting vs Bandwidth Overage',
        body: 'Managed WordPress hosts often meter monthly visits differently from raw CDN bandwidth—clarify bot-traffic filtering rules.'
      },
      {
        title: '2. Staging, Backups & Overlap Cost',
        body: 'Budget 14–30 days of dual-hosting overlap and verify off-site backup retention before scheduling DNS cutover.'
      },
      {
        title: '3. Email & DNS Isolation',
        body: 'Keep MX, SPF, DKIM, and DMARC records untouched during web host migrations unless mail is explicitly part of scope.'
      },
      {
        title: '4. Next Step: Verify Cutover Gates',
        body: 'Use the Hosting Cutover Gates and Backup Restore Drill tools to document GO/NO-GO readiness.'
      }
    ]
  }
};

function initReveal() {
  const nodes = [...document.querySelectorAll('.reveal')];
  if (!nodes.length) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduced || !('IntersectionObserver' in window)) {
    nodes.forEach((el) => el.classList.add('visible'));
    return;
  }
  document.documentElement.classList.add('js-ready');
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08 }
  );
  nodes.forEach((el) => observer.observe(el));
}

function initHeroSearch() {
  const form = document.querySelector('#hero-search-form');
  const input = document.querySelector('#hero-search-input');
  if (!form || !input) return;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const q = input.value.trim();
    window.location.href = q ? `/software/?q=${encodeURIComponent(q)}` : '/software/';
  });
}

function initShortlistTile(catalog) {
  const container = document.querySelector('#shortlist-items');
  const buttons = [...document.querySelectorAll('[data-shortlist-cat]')];
  if (!container || !buttons.length || !catalog.length) return;

  function render(category) {
    buttons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.shortlistCat === category));
    });
    container.replaceChildren();
    const matches = catalog.filter((item) => item.category === category);
    for (const item of matches) {
      const link = document.createElement('a');
      link.href = `/software/${item.id}/`;
      link.className = 'shortlist-link';

      const mono = document.createElement('span');
      mono.className = `sw-monogram sw-monogram-sm ${item.badgeClass}`;
      mono.setAttribute('data-monogram', item.monogram);
      mono.setAttribute('aria-hidden', 'true');

      const label = document.createElement('span');
      label.textContent = item.name;

      link.append(mono, label);
      container.append(link);
    }
  }

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => render(btn.dataset.shortlistCat || 'CRM'));
  });
  render('CRM');
}

function formatUsdWhole(cents) {
  const dollars = Math.round(cents / 100);
  return '$' + dollars.toLocaleString('en-US');
}

function setRingStat(el, dotClass, text) {
  if (!el) return;
  const dot = document.createElement('span');
  dot.className = dotClass;
  dot.setAttribute('aria-hidden', 'true');
  const [labelText, ...valueParts] = text.split(':');
  const label = document.createElement('span');
  label.className = 'ring-stat-label';
  label.textContent = `${labelText}:`;
  const value = document.createElement('span');
  value.className = 'ring-stat-value';
  value.textContent = valueParts.join(':').trim();
  el.replaceChildren(dot, label, document.createTextNode(' '), value);
}

function initRadialMatrix(catalog) {
  const root = document.querySelector('#ring-matrix');
  if (!root || !catalog.length) return;

  const catSelect = document.querySelector('#ring-category');
  const selA = document.querySelector('#ring-option-a');
  const selB = document.querySelector('#ring-option-b');
  const seatsInput = document.querySelector('#ring-seats');
  const rateAInput = document.querySelector('#ring-rate-a');
  const rateBInput = document.querySelector('#ring-rate-b');
  const seatsVal = document.querySelector('#ring-seats-val');
  const rateAVal = document.querySelector('#ring-rate-a-val');
  const rateBVal = document.querySelector('#ring-rate-b-val');
  const horizonBtns = [...document.querySelectorAll('[data-horizon]')];
  const arcA = document.querySelector('#ring-arc-a');
  const arcB = document.querySelector('#ring-arc-b');
  const totalAEl = document.querySelector('#ring-total-a');
  const totalBEl = document.querySelector('#ring-total-b');
  const deltaEl = document.querySelector('#ring-delta');

  if (!catSelect || !selA || !selB || !seatsInput || !rateAInput || !rateBInput) return;

  let months = 12;
  const circA = 2 * Math.PI * 84;
  const circB = 2 * Math.PI * 64;
  if (arcA) arcA.style.strokeDasharray = String(circA);
  if (arcB) arcB.style.strokeDasharray = String(circB);

  function applySelectedRates() {
    const itemA = catalog.find((item) => item.id === selA.value);
    const itemB = catalog.find((item) => item.id === selB.value);
    if (itemA && typeof itemA.startingPriceUsdPerSeat === 'number') {
      rateAInput.value = String(Math.max(0, Math.min(250, Math.round(itemA.startingPriceUsdPerSeat))));
    }
    if (itemB && typeof itemB.startingPriceUsdPerSeat === 'number') {
      rateBInput.value = String(Math.max(0, Math.min(250, Math.round(itemB.startingPriceUsdPerSeat))));
    }
  }

  function populateTools(category) {
    const list = catalog.filter((item) => item.category === category);
    [selA, selB].forEach((sel, idx) => {
      sel.replaceChildren();
      list.forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = item.name;
        sel.append(opt);
      });
      if (list.length > idx) sel.selectedIndex = idx;
    });
    applySelectedRates();
  }

  function ensureDistinctSelection(changedSelect) {
    const otherSelect = changedSelect === selA ? selB : selA;
    if (selA.value && selA.value === selB.value && otherSelect.options.length > 1) {
      const currentIdx = otherSelect.selectedIndex;
      const nextIdx = [...otherSelect.options].findIndex(
        (opt, idx) => idx !== currentIdx && opt.value !== changedSelect.value
      );
      if (nextIdx >= 0) otherSelect.selectedIndex = nextIdx;
    }
  }

  function update() {
    const itemA = catalog.find((item) => item.id === selA.value);
    const itemB = catalog.find((item) => item.id === selB.value);
    const billingA = itemA?.billingModel === 'flat-monthly' ? 'flat-monthly' : 'per-seat';
    const billingB = itemB?.billingModel === 'flat-monthly' ? 'flat-monthly' : 'per-seat';
    const parsedSeats = Number.parseInt(seatsInput.value, 10);
    const parsedRateA = Number.parseInt(rateAInput.value, 10);
    const parsedRateB = Number.parseInt(rateBInput.value, 10);
    const seats = Math.max(1, Math.min(100, Number.isFinite(parsedSeats) ? parsedSeats : 1));
    const rateACents = Math.max(0, Math.min(250, Number.isFinite(parsedRateA) ? parsedRateA : 0)) * 100;
    const rateBCents = Math.max(0, Math.min(250, Number.isFinite(parsedRateB) ? parsedRateB : 0)) * 100;

    if (seatsVal) seatsVal.textContent = `${seats} ${seats === 1 ? 'seat' : 'seats'}`;
    if (rateAVal) rateAVal.textContent = `$${rateACents / 100}${billingA === 'flat-monthly' ? '/mo' : '/seat/mo'}`;
    if (rateBVal) rateBVal.textContent = `$${rateBCents / 100}${billingB === 'flat-monthly' ? '/mo' : '/seat/mo'}`;

    const totalACents = (billingA === 'flat-monthly' ? rateACents : seats * rateACents) * months;
    const totalBCents = (billingB === 'flat-monthly' ? rateBCents : seats * rateBCents) * months;
    const maxCents = Math.max(totalACents, totalBCents, 100);

    if (arcA) arcA.style.strokeDashoffset = String(circA * (1 - totalACents / maxCents));
    if (arcB) arcB.style.strokeDashoffset = String(circB * (1 - totalBCents / maxCents));

    const nameA = selA.options[selA.selectedIndex]?.textContent || 'Option A';
    const nameB = selB.options[selB.selectedIndex]?.textContent || 'Option B';

    setRingStat(totalAEl, 'ring-dot-a', `${nameA}: ${formatUsdWhole(totalACents)}`);
    setRingStat(totalBEl, 'ring-dot-b', `${nameB}: ${formatUsdWhole(totalBCents)}`);

    if (deltaEl) {
      const diff = Math.abs(totalACents - totalBCents);
      if (totalACents === 0 && totalBCents === 0) {
        deltaEl.textContent = 'Enter vendor seat quotes above to compare 12–36 month spend';
      } else if (diff === 0) {
        deltaEl.textContent = `Equal ${months}-mo planning quote (${formatUsdWhole(totalACents)})`;
      } else {
        const lower = totalACents < totalBCents ? nameA : nameB;
        deltaEl.textContent = `${lower} is ${formatUsdWhole(diff)} lower over ${months} mo`;
      }
    }
  }

  catSelect.addEventListener('change', () => {
    populateTools(catSelect.value);
    update();
  });
  selA.addEventListener('change', () => {
    ensureDistinctSelection(selA);
    applySelectedRates();
    update();
  });
  selB.addEventListener('change', () => {
    ensureDistinctSelection(selB);
    applySelectedRates();
    update();
  });
  [seatsInput, rateAInput, rateBInput].forEach((el) => {
    el.addEventListener('input', update);
    el.addEventListener('change', update);
  });
  horizonBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      months = Number.parseInt(btn.dataset.horizon || '12', 10) || 12;
      horizonBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      update();
    });
  });

  populateTools(catSelect.value || 'CRM');
  update();
}

function initBriefingsModal() {
  const modal = document.querySelector('#briefing-modal');
  const cards = [...document.querySelectorAll('[data-briefing]')];
  if (!modal || !cards.length) return;

  const closeBtn = document.querySelector('#lb-close');
  const prevBtn = document.querySelector('#lb-prev');
  const nextBtn = document.querySelector('#lb-next');
  const dots = [...document.querySelectorAll('[data-lb-dot]')];
  const progressEl = document.querySelector('#lb-progress');
  const titleEl = document.querySelector('#lb-title');
  const bodyEl = document.querySelector('#lb-body');

  let activeKey = null;
  let slideIdx = 0;
  let lastTrigger = null;

  function renderSlide() {
    const brief = BRIEFINGS[activeKey];
    if (!brief) return;
    const slide = brief.slides[slideIdx];
    if (progressEl) progressEl.textContent = `${brief.label} · Slide ${slideIdx + 1}/${brief.slides.length}`;
    if (titleEl) titleEl.textContent = slide.title;
    if (bodyEl) bodyEl.textContent = slide.body;
    if (nextBtn) {
      nextBtn.textContent = slideIdx < brief.slides.length - 1 ? 'Next slide →' : 'Restart briefing ↺';
    }
    if (prevBtn) prevBtn.disabled = slideIdx === 0;
    dots.forEach((dot, i) => dot.setAttribute('aria-pressed', String(i === slideIdx)));
  }

  function open(key, trigger) {
    if (!BRIEFINGS[key]) return;
    activeKey = key;
    slideIdx = 0;
    lastTrigger = trigger;
    renderSlide();
    modal.hidden = false;
    modal.setAttribute('aria-hidden', 'false');
    closeBtn?.focus();
  }

  function close() {
    modal.hidden = true;
    modal.setAttribute('aria-hidden', 'true');
    activeKey = null;
    lastTrigger?.focus();
  }

  cards.forEach((card) => {
    card.addEventListener('click', (event) => {
      event.preventDefault();
      open(card.dataset.briefing, card);
    });
  });
  closeBtn?.addEventListener('click', close);
  prevBtn?.addEventListener('click', () => {
    const brief = BRIEFINGS[activeKey];
    if (!brief) return;
    slideIdx = slideIdx > 0 ? slideIdx - 1 : brief.slides.length - 1;
    renderSlide();
  });
  dots.forEach((dot) => {
    dot.addEventListener('click', () => {
      const idx = Number(dot.dataset.lbDot);
      if (!Number.isNaN(idx)) {
        slideIdx = idx;
        renderSlide();
      }
    });
  });
  nextBtn?.addEventListener('click', () => {
    const brief = BRIEFINGS[activeKey];
    if (!brief) return;
    slideIdx = (slideIdx + 1) % brief.slides.length;
    renderSlide();
  });
  modal.addEventListener('click', (event) => {
    if (event.target === modal) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !modal.hidden) close();
  });
}

function initSoftwareDirectoryFilter() {
  const dir = document.querySelector('#software-directory');
  if (!dir) return;

  const grid = document.querySelector('#software-grid');
  const cards = [...document.querySelectorAll('[data-software-card]')];
  const pills = [...document.querySelectorAll('[data-filter-cat]')];
  const search = document.querySelector('#software-search');
  const sortSelect = document.querySelector('#software-sort');
  const countEl = document.querySelector('#software-count');
  const emptyEl = document.querySelector('#software-empty');
  const resetBtn = document.querySelector('#software-reset');
  let activeCat = 'All';

  function applySort() {
    if (!grid) return;
    const mode = sortSelect?.value || 'alpha';
    const sorted = [...cards].sort((a, b) => {
      if (mode === 'checked') {
        const da = a.dataset.checkedAt || '';
        const db = b.dataset.checkedAt || '';
        if (db !== da) return db.localeCompare(da);
      }
      return (a.dataset.name || '').localeCompare(b.dataset.name || '');
    });
    for (const card of sorted) {
      grid.append(card);
    }
  }

  function applyFilter() {
    const q = (search?.value || '').trim().toLowerCase();
    let visible = 0;
    for (const card of cards) {
      const cat = card.dataset.category || '';
      const haystack = card.dataset.search || '';
      const catMatch = activeCat === 'All' || cat === activeCat;
      const textMatch = !q || haystack.includes(q);
      const show = catMatch && textMatch;
      card.hidden = !show;
      if (show) visible++;
    }
    if (countEl) {
      countEl.textContent = `Showing ${visible} of ${cards.length} tools`;
    }
    if (emptyEl) {
      emptyEl.hidden = visible > 0;
    }
  }

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      activeCat = pill.dataset.filterCat || 'All';
      pills.forEach((p) => p.setAttribute('aria-pressed', String(p === pill)));
      applyFilter();
    });
  });

  search?.addEventListener('input', applyFilter);
  sortSelect?.addEventListener('change', () => {
    applySort();
    applyFilter();
  });

  resetBtn?.addEventListener('click', () => {
    if (search) search.value = '';
    if (sortSelect) sortSelect.value = 'alpha';
    activeCat = 'All';
    pills.forEach((p) => p.setAttribute('aria-pressed', String((p.dataset.filterCat || '') === 'All')));
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('q')) {
        url.searchParams.delete('q');
        window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history restrictions in sandboxed or synthetic contexts.
    }
    applySort();
    applyFilter();
  });

  const params = new URLSearchParams(window.location.search);
  const initialQ = params.get('q');
  if (initialQ && search) {
    search.value = initialQ;
  }
  applySort();
  applyFilter();
}

function initCompareWidgets() {
  const widgets = [...document.querySelectorAll('[data-compare-widget]')];
  if (!widgets.length) return;

  const circA = 2 * Math.PI * 84;
  const circB = 2 * Math.PI * 64;

  for (const widget of widgets) {
    const nameA = widget.dataset.toolA || 'Option A';
    const nameB = widget.dataset.toolB || 'Option B';
    const billingA = widget.dataset.billingA === 'flat-monthly' ? 'flat-monthly' : 'per-seat';
    const billingB = widget.dataset.billingB === 'flat-monthly' ? 'flat-monthly' : 'per-seat';
    const seatsInput = widget.querySelector('[data-widget-seats]');
    const rateAInput = widget.querySelector('[data-widget-rate-a]');
    const rateBInput = widget.querySelector('[data-widget-rate-b]');
    const seatsVal = widget.querySelector('[data-widget-seats-val]');
    const rateAVal = widget.querySelector('[data-widget-rate-a-val]');
    const rateBVal = widget.querySelector('[data-widget-rate-b-val]');
    const horizonBtns = [...widget.querySelectorAll('[data-widget-horizon]')];
    const arcA = widget.querySelector('[data-widget-arc-a]');
    const arcB = widget.querySelector('[data-widget-arc-b]');
    const totalAEl = widget.querySelector('[data-widget-total-a]');
    const totalBEl = widget.querySelector('[data-widget-total-b]');
    const deltaEl = widget.querySelector('[data-widget-delta]');

    if (!seatsInput || !rateAInput || !rateBInput) continue;
    if (arcA) arcA.style.strokeDasharray = String(circA);
    if (arcB) arcB.style.strokeDasharray = String(circB);

    let months = 12;

    function updateWidget() {
      const parsedSeats = Number.parseInt(seatsInput.value, 10);
      const parsedRateA = Number.parseInt(rateAInput.value, 10);
      const parsedRateB = Number.parseInt(rateBInput.value, 10);
      const seats = Math.max(1, Math.min(100, Number.isFinite(parsedSeats) ? parsedSeats : 1));
      const rateACents = Math.max(0, Math.min(250, Number.isFinite(parsedRateA) ? parsedRateA : 0)) * 100;
      const rateBCents = Math.max(0, Math.min(250, Number.isFinite(parsedRateB) ? parsedRateB : 0)) * 100;

      if (seatsVal) seatsVal.textContent = `${seats} ${seats === 1 ? 'seat' : 'seats'}`;
      if (rateAVal) rateAVal.textContent = `$${rateACents / 100}${billingA === 'flat-monthly' ? '/mo' : '/seat/mo'}`;
      if (rateBVal) rateBVal.textContent = `$${rateBCents / 100}${billingB === 'flat-monthly' ? '/mo' : '/seat/mo'}`;

      const totalACents = (billingA === 'flat-monthly' ? rateACents : seats * rateACents) * months;
      const totalBCents = (billingB === 'flat-monthly' ? rateBCents : seats * rateBCents) * months;
      const maxCents = Math.max(totalACents, totalBCents, 100);

      if (arcA) arcA.style.strokeDashoffset = String(circA * (1 - totalACents / maxCents));
      if (arcB) arcB.style.strokeDashoffset = String(circB * (1 - totalBCents / maxCents));

      setRingStat(totalAEl, 'ring-dot-a', `${nameA}: ${formatUsdWhole(totalACents)}`);
      setRingStat(totalBEl, 'ring-dot-b', `${nameB}: ${formatUsdWhole(totalBCents)}`);

      if (deltaEl) {
        const diff = Math.abs(totalACents - totalBCents);
        if (totalACents === 0 && totalBCents === 0) {
          deltaEl.textContent = 'Enter vendor seat quotes above to compare 12–36 month spend';
        } else if (diff === 0) {
          deltaEl.textContent = `Equal ${months}-mo planning quote (${formatUsdWhole(totalACents)})`;
        } else {
          const lower = totalACents < totalBCents ? nameA : nameB;
          deltaEl.textContent = `${lower} is ${formatUsdWhole(diff)} lower over ${months} mo`;
        }
      }
    }

    [seatsInput, rateAInput, rateBInput].forEach((el) => {
      el.addEventListener('input', updateWidget);
      el.addEventListener('change', updateWidget);
    });
    horizonBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        months = Number.parseInt(btn.dataset.widgetHorizon || '12', 10) || 12;
        horizonBtns.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        updateWidget();
      });
    });

    updateWidget();
  }
}

function initExtendedSectionFilter() {
  const pills = [...document.querySelectorAll('[data-ext-filter]')];
  const cards = [...document.querySelectorAll('[data-ext-comp]')];
  const chips = [...document.querySelectorAll('[data-ext-profile]')];
  const countEl = document.querySelector('#ext-profile-count');
  if (!pills.length) return;

  function applyExtFilter(cat) {
    pills.forEach((p) => p.setAttribute('aria-pressed', String((p.dataset.extFilter || '') === cat)));
    let visibleChips = 0;
    cards.forEach((card) => {
      const match = cat === 'All' || card.dataset.category === cat;
      card.hidden = !match;
    });
    chips.forEach((chip) => {
      const match = cat === 'All' || chip.dataset.category === cat;
      chip.hidden = !match;
      if (match) visibleChips++;
    });
    if (countEl) {
      countEl.textContent = visibleChips + ' profiles shown';
    }
  }

  pills.forEach((pill) => {
    pill.addEventListener('click', () => applyExtFilter(pill.dataset.extFilter || 'All'));
  });
}

function initCompareTray() {
  const toggleBtns = [...document.querySelectorAll('[data-compare-pick]')];
  const tray = document.querySelector('#compare-tray');
  if (!toggleBtns.length || !tray) return;

  const selectedTools = [];
  let activeCat = '';
  const trayNames = tray.querySelector('#tray-names');
  const trayLink = tray.querySelector('#tray-compare-link');
  const trayClear = tray.querySelector('#tray-clear');
  const trayNote = tray.querySelector('#tray-note');

  function updateTray() {
    tray.hidden = selectedTools.length === 0;
    if (trayNames) trayNames.textContent = selectedTools.map((t) => t.name).join(', ');
    if (trayLink) {
      if (selectedTools.length >= 2) {
        trayLink.hidden = false;
        const params = new URLSearchParams({ category: activeCat });
        selectedTools.forEach((tool, index) => params.set(['a', 'b', 'c'][index], tool.id));
        trayLink.href = '/compare/?' + params.toString() + '#interactive-compare';
      } else {
        trayLink.hidden = true;
      }
    }
    toggleBtns.forEach((btn) => {
      const isSelected = selectedTools.some((t) => t.id === btn.dataset.comparePick);
      btn.setAttribute('aria-pressed', String(isSelected));
      btn.textContent = isSelected ? '\u2713 Selected' : '+ Compare';
    });
  }

  function selectTool(id, name, cat) {
    if (cat !== activeCat && selectedTools.length > 0) {
      selectedTools.length = 0;
      activeCat = cat;
      if (trayNote) trayNote.textContent = 'Switched to ' + cat + ' — previous selection cleared.';
    } else {
      activeCat = cat;
      if (trayNote) trayNote.textContent = '';
    }
    const idx = selectedTools.findIndex((t) => t.id === id);
    if (idx !== -1) {
      selectedTools.splice(idx, 1);
    } else if (selectedTools.length < 3) {
      selectedTools.push({ id, name, cat });
    }
    updateTray();
  }

  toggleBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      selectTool(btn.dataset.comparePick, btn.dataset.compareName, btn.dataset.compareCat);
    });
  });

  trayClear?.addEventListener('click', () => {
    selectedTools.length = 0;
    activeCat = '';
    if (trayNote) trayNote.textContent = '';
    updateTray();
  });

  updateTray();
}

function boot() {
  const catalogEl = document.querySelector('#bento-catalog-data');
  let catalog = [];
  if (catalogEl?.textContent) {
    try {
      catalog = JSON.parse(catalogEl.textContent);
    } catch {
      catalog = [];
    }
  }
  initBriefingsModal();
  initReveal();
  initHeroSearch();
  initShortlistTile(catalog);
  initRadialMatrix(catalog);
  initSoftwareDirectoryFilter();
  initCompareWidgets();
  initExtendedSectionFilter();
  initCompareTray();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
