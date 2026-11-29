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
      mono.textContent = item.monogram;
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
  }

  function update() {
    const seats = Math.max(1, Math.min(100, Number.parseInt(seatsInput.value, 10) || 1));
    const rateACents = Math.max(0, Math.min(250, Number.parseInt(rateAInput.value, 10) || 0)) * 100;
    const rateBCents = Math.max(0, Math.min(250, Number.parseInt(rateBInput.value, 10) || 0)) * 100;

    if (seatsVal) seatsVal.textContent = `${seats} ${seats === 1 ? 'seat' : 'seats'}`;
    if (rateAVal) rateAVal.textContent = `$${rateACents / 100}/seat/mo`;
    if (rateBVal) rateBVal.textContent = `$${rateBCents / 100}/seat/mo`;

    const totalACents = seats * rateACents * months;
    const totalBCents = seats * rateBCents * months;
    const maxCents = Math.max(totalACents, totalBCents, 100);

    if (arcA) arcA.style.strokeDashoffset = String(circA * (1 - totalACents / maxCents));
    if (arcB) arcB.style.strokeDashoffset = String(circB * (1 - totalBCents / maxCents));

    const nameA = selA.options[selA.selectedIndex]?.textContent || 'Option A';
    const nameB = selB.options[selB.selectedIndex]?.textContent || 'Option B';

    if (totalAEl) totalAEl.textContent = `${nameA}: ${formatUsdWhole(totalACents)}`;
    if (totalBEl) totalBEl.textContent = `${nameB}: ${formatUsdWhole(totalBCents)}`;

    if (deltaEl) {
      const diff = Math.abs(totalACents - totalBCents);
      if (diff === 0) {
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
  [selA, selB, seatsInput, rateAInput, rateBInput].forEach((el) => {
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
  const nextBtn = document.querySelector('#lb-next');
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
  }

  function open(key, trigger) {
    if (!BRIEFINGS[key]) return;
    activeKey = key;
    slideIdx = 0;
    lastTrigger = trigger;
    renderSlide();
    modal.hidden = false;
    closeBtn?.focus();
  }

  function close() {
    modal.hidden = true;
    activeKey = null;
    lastTrigger?.focus();
  }

  cards.forEach((card) => {
    card.addEventListener('click', () => open(card.dataset.briefing, card));
  });
  closeBtn?.addEventListener('click', close);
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

  const cards = [...document.querySelectorAll('[data-software-card]')];
  const pills = [...document.querySelectorAll('[data-filter-cat]')];
  const search = document.querySelector('#software-search');
  const countEl = document.querySelector('#software-count');
  let activeCat = 'All';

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
  }

  pills.forEach((pill) => {
    pill.addEventListener('click', () => {
      activeCat = pill.dataset.filterCat || 'All';
      pills.forEach((p) => p.setAttribute('aria-pressed', String(p === pill)));
      applyFilter();
    });
  });

  search?.addEventListener('input', applyFilter);

  const params = new URLSearchParams(window.location.search);
  const initialQ = params.get('q');
  if (initialQ && search) {
    search.value = initialQ;
  }
  applyFilter();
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
  initReveal();
  initHeroSearch();
  initShortlistTile(catalog);
  initRadialMatrix(catalog);
  initBriefingsModal();
  initSoftwareDirectoryFilter();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
