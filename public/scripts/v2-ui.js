// StackPilot AI v2 Navy/Cobalt UI helpers
// Strictly first-party, zero external calls, zero inline handlers (CSP safe).

(function () {
  // 1. Mobile navigation drawer toggle
  const toggle = document.getElementById('v2-menu-toggle');
  const drawer = document.getElementById('v2-mobile-drawer');
  if (toggle && drawer) {
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!open));
      drawer.hidden = open;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        toggle.setAttribute('aria-expanded', 'false');
        drawer.hidden = true;
        toggle.focus();
      }
    });
  }

  // 2. /tools/ segmented toggle (All | Local-only Tools | Server-assisted Tools)
  const toolToggles = document.querySelectorAll('[data-tool-segment]');
  const toolCards = document.querySelectorAll('[data-tool-runtime]');
  if (toolToggles.length && toolCards.length) {
    toolToggles.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tool-segment');
        toolToggles.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        toolCards.forEach((card) => {
          const runtime = card.getAttribute('data-tool-runtime');
          card.hidden = target !== 'all' && runtime !== target;
        });
      });
    });
  }

  // 3. /guides/ category filter pills
  const guidePills = document.querySelectorAll('[data-guide-filter]');
  const guideCards = document.querySelectorAll('[data-guide-tags]');
  if (guidePills.length && guideCards.length) {
    guidePills.forEach((pill) => {
      pill.addEventListener('click', () => {
        const target = (pill.getAttribute('data-guide-filter') || 'all').toLowerCase();
        guidePills.forEach((p) => p.setAttribute('aria-pressed', String(p === pill)));
        guideCards.forEach((card) => {
          const tags = (card.getAttribute('data-guide-tags') || '').toLowerCase();
          card.hidden = target !== 'all' && !tags.includes(target);
        });
      });
    });
  }

  // 4. Sticky docs sidebar active link highlighting (/privacy/, /terms/)
  const tocLinks = document.querySelectorAll('.v2-docs-toc a[href^="#"]');
  if (tocLinks.length && 'IntersectionObserver' in window) {
    const map = new Map();
    tocLinks.forEach((link) => {
      const id = link.getAttribute('href')?.slice(1);
      if (id) map.set(id, link);
    });
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && map.has(entry.target.id)) {
            tocLinks.forEach((l) => l.classList.remove('is-active'));
            map.get(entry.target.id).classList.add('is-active');
          }
        }
      },
      { rootMargin: '-20% 0px -65% 0px' }
    );
    map.forEach((_link, id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
  }
})();
