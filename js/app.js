(() => {
  'use strict';

  const els = {
    listView: document.getElementById('list-view'),
    detailView: document.getElementById('detail-view'),
    detailContent: document.getElementById('detail-content'),
    jobList: document.getElementById('job-list'),
    resultsCount: document.getElementById('results-count'),
    emptyState: document.getElementById('empty-state'),
    loadingState: document.getElementById('loading-state'),
    keywordInput: document.getElementById('keyword-input'),
    promptChips: document.getElementById('prompt-chips'),
    parsedChips: document.getElementById('parsed-chips'),
    emptyClearBtn: document.getElementById('empty-clear'),
    year: document.getElementById('year'),
  };

  let allJobs = [];
  let filtered = [];
  let heroImages = {}; // employer name -> image path, curated separately from the feed
  let locationLookup = [];   // [{ display, needle }] sorted longest-first
  let categoryLookup = [];   // [{ category, needle }] sorted longest-first

  // parsed = what we understood from the free-text query.
  // disabled = dimensions the candidate has explicitly switched off via chip removal.
  let parsed = { location: null, category: null, jobType: null, keyword: '' };
  let disabled = new Set();

  els.year.textContent = new Date().getFullYear();

  // ---------------- Synonyms for conversational parsing ----------------
  const CATEGORY_SYNONYMS = {
    'Accountancy': ['accountancy', 'accounting', 'accountant', 'bookkeeping', 'bookkeeper'],
    'Administration': ['administration', 'admin', 'receptionist', 'secretary', 'office assistant', 'office manager'],
    'Catering': ['catering', 'chef', 'cook', 'kitchen'],
    'Charities': ['charity', 'charities', 'non-profit', 'nonprofit', 'ngo', 'voluntary sector'],
    'Childcare': ['childcare', 'nursery', 'nanny', 'childminder'],
    'Construction / Property': ['construction', 'property', 'building site', 'surveyor', 'estate agent', 'housing'],
    'Consultancy': ['consultancy', 'consultant', 'consulting', 'advisory'],
    'Customer Service': ['customer service', 'customer support', 'call centre', 'call center', 'helpdesk', 'help desk'],
    'Education': ['education', 'teaching', 'teacher', 'school', 'university', 'lecturer', 'tutor', 'academic'],
    'Electrical': ['electrical', 'electrician'],
    'Engineering': ['engineering', 'engineer', 'mechanical'],
    'Environmental/Waste Management': ['environmental', 'waste management', 'recycling', 'sustainability'],
    'Financial services': ['financial services', 'finance', 'banking', 'insurance', 'financial'],
    'Healthcare / Socialcare': ['healthcare', 'health care', 'social care', 'socialcare', 'care worker', 'carer', 'care assistant', 'nurse', 'nursing', 'support worker'],
    'Human Resources': ['human resources', 'hr', 'recruitment', 'talent'],
    'IT': ['it', 'tech', 'technology', 'software', 'developer', 'programmer', 'data'],
    'Manufacturing': ['manufacturing', 'factory', 'production line'],
    'Marketing': ['marketing', 'digital marketing', 'seo', 'content', 'brand', 'social media'],
    'Media / PR': ['media', 'public relations', ' pr ', 'journalism', 'communications'],
    'Retail': ['retail', 'shop assistant', 'store', 'sales assistant'],
    'Sales': ['sales', 'business development', 'account manager', 'telesales'],
    'Services': ['services'],
    'Transport & Logistics': ['transport', 'logistics', 'driver', 'delivery', 'courier', 'warehouse'],
  };

  const JOB_TYPE_SYNONYMS = {
    'Part Time': ['part time', 'part-time', 'parttime'],
    'Full time': ['full time', 'full-time', 'fulltime'],
  };

  const FILLER_WORDS = new Set([
    'jobs', 'job', 'role', 'roles', 'work', 'vacancy', 'vacancies', 'position', 'positions',
    'work', 'a', 'an', 'the', 'for', 'in', 'near', 'me', 'around', 'at', 'to', 'of', 'and',
  ]);

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function hasPhrase(haystack, phrase) {
    const esc = escapeRegex(phrase.trim());
    if (!esc) return false;
    return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, 'i').test(haystack);
  }

  function stripPhrase(text, phrase) {
    const esc = escapeRegex(phrase.trim());
    return text.replace(new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, 'i'), ' ').replace(/\s+/g, ' ').trim();
  }

  // ---------------- Data loading ----------------
  const jobsFetch = fetch('data/jobs.json', { cache: 'no-store' }).then((res) => {
    if (!res.ok) throw new Error('Network response was not ok');
    return res.json();
  });

  const heroFetch = fetch('data/hero-images.json', { cache: 'no-store' })
    .then((res) => (res.ok ? res.json() : {}))
    .catch(() => ({}));

  Promise.all([jobsFetch, heroFetch])
    .then(([data, heroMap]) => {
      allJobs = data.jobs || [];
      heroImages = heroMap || {};
      buildLookups(allJobs);
      buildPromptChips(allJobs);
      els.loadingState.hidden = true;
      runSearch();
      handleRoute();
    })
    .catch((err) => {
      console.error('Failed to load jobs', err);
      els.loadingState.textContent = 'Sorry, we couldn’t load jobs right now. Please refresh the page.';
    });

  function buildLookups(jobs) {
    const locations = new Map(); // lowercase -> display
    for (const j of jobs) {
      if (j.city) locations.set(j.city.toLowerCase(), j.city);
      if (j.county) locations.set(j.county.toLowerCase(), j.county);
    }
    locationLookup = Array.from(locations.entries())
      .map(([needle, display]) => ({ needle, display }))
      .sort((a, b) => b.needle.length - a.needle.length);

    categoryLookup = [];
    for (const [category, synonyms] of Object.entries(CATEGORY_SYNONYMS)) {
      for (const s of synonyms) categoryLookup.push({ category, needle: s.trim() });
    }
    categoryLookup.sort((a, b) => b.needle.length - a.needle.length);
  }

  function buildPromptChips(jobs) {
    const catCounts = new Map();
    const cityCounts = new Map();
    for (const j of jobs) {
      if (j.category) catCounts.set(j.category, (catCounts.get(j.category) || 0) + 1);
      if (j.city) cityCounts.set(j.city, (cityCounts.get(j.city) || 0) + 1);
    }
    const topCats = Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => c);
    const topCities = Array.from(cityCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => c);

    const prompts = [];
    if (topCats[0]) prompts.push(`${topCats[0]} jobs`);
    if (topCities[0]) prompts.push(`Work near ${topCities[0]}`);
    prompts.push('Part-time roles');
    if (topCats[1] && topCities[0]) prompts.push(`${topCats[1]} in ${topCities[0]}`);
    else if (topCats[1]) prompts.push(`${topCats[1]} jobs`);

    els.promptChips.innerHTML = '';
    for (const p of prompts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'prompt-chip';
      btn.textContent = p;
      btn.addEventListener('click', () => {
        els.keywordInput.value = p;
        els.keywordInput.focus();
        onQueryChanged();
      });
      els.promptChips.appendChild(btn);
    }
  }

  // ---------------- Conversational parsing ----------------
  function parseQuery(rawQuery) {
    let text = ` ${rawQuery.toLowerCase().trim()} `;
    const result = { location: null, category: null, jobType: null, keyword: '' };

    for (const [type, synonyms] of Object.entries(JOB_TYPE_SYNONYMS)) {
      const hit = synonyms.find((s) => hasPhrase(text, s));
      if (hit) {
        result.jobType = type;
        text = stripPhrase(text, hit);
        break;
      }
    }

    for (const loc of locationLookup) {
      if (hasPhrase(text, loc.needle)) {
        result.location = loc.display;
        text = stripPhrase(text, loc.needle);
        break;
      }
    }

    for (const cat of categoryLookup) {
      if (hasPhrase(text, cat.needle)) {
        result.category = cat.category;
        text = stripPhrase(text, cat.needle);
        break;
      }
    }

    const leftover = text
      .split(/\s+/)
      .filter((w) => w && !FILLER_WORDS.has(w))
      .join(' ')
      .trim();
    result.keyword = leftover;

    return result;
  }

  // ---------------- Search wiring ----------------
  let debounceTimer;
  els.keywordInput.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(onQueryChanged, 180);
  });

  function onQueryChanged() {
    disabled = new Set();
    parsed = parseQuery(els.keywordInput.value);
    runSearch();
  }

  els.emptyClearBtn.addEventListener('click', () => {
    els.keywordInput.value = '';
    disabled = new Set();
    parsed = { location: null, category: null, jobType: null, keyword: '' };
    runSearch();
  });

  function removeChip(dim) {
    disabled.add(dim);
    runSearch();
  }

  function runSearch() {
    filtered = allJobs.filter((job) => {
      if (parsed.location && !disabled.has('location') && job.city !== parsed.location) return false;
      if (parsed.category && !disabled.has('category') && job.category !== parsed.category) return false;
      if (parsed.jobType && !disabled.has('jobType') && job.jobType !== parsed.jobType) return false;
      if (parsed.keyword && !disabled.has('keyword')) {
        const haystack = `${job.title} ${job.employer} ${job.category} ${job.city} ${job.excerpt}`.toLowerCase();
        if (!haystack.includes(parsed.keyword)) return false;
      }
      return true;
    });

    renderParsedChips();
    renderList();
  }

  function renderParsedChips() {
    const chips = [];
    if (parsed.location && !disabled.has('location')) chips.push({ dim: 'location', icon: '📍', label: parsed.location });
    if (parsed.category && !disabled.has('category')) chips.push({ dim: 'category', icon: '🏷️', label: parsed.category });
    if (parsed.jobType && !disabled.has('jobType')) chips.push({ dim: 'jobType', icon: '🕐', label: parsed.jobType });
    if (parsed.keyword && !disabled.has('keyword')) chips.push({ dim: 'keyword', icon: '🔎', label: `“${parsed.keyword}”` });

    els.parsedChips.innerHTML = '';
    if (chips.length === 0) {
      els.parsedChips.hidden = true;
      return;
    }
    els.parsedChips.hidden = false;

    const label = document.createElement('span');
    label.className = 'parsed-chips__label';
    label.textContent = 'Searching for';
    els.parsedChips.appendChild(label);

    for (const chip of chips) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'parsed-chip';
      btn.innerHTML = `<span>${chip.icon} ${escapeHtml(chip.label)}</span>`;
      const x = document.createElement('span');
      x.className = 'parsed-chip__x';
      x.textContent = '✕';
      btn.appendChild(x);
      btn.addEventListener('click', () => removeChip(chip.dim));
      els.parsedChips.appendChild(btn);
    }
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  // ---------------- Rendering: list ----------------
  function renderList() {
    els.jobList.innerHTML = '';

    if (filtered.length === 0) {
      els.emptyState.hidden = false;
      els.resultsCount.textContent = '';
      return;
    }
    els.emptyState.hidden = true;

    const total = allJobs.length;
    els.resultsCount.textContent = filtered.length === total
      ? `${total} open role${total === 1 ? '' : 's'} right now`
      : `${filtered.length} of ${total} roles match`;

    const frag = document.createDocumentFragment();
    for (const job of filtered) {
      frag.appendChild(buildCard(job));
    }
    els.jobList.appendChild(frag);
  }

  function buildCard(job) {
    const card = document.createElement('a');
    card.href = `#/job/${job.id}`;
    card.className = 'job-card';

    const top = document.createElement('div');
    top.className = 'job-card__top';

    const title = document.createElement('h2');
    title.className = 'job-card__title';
    title.textContent = job.title;
    top.appendChild(title);

    const closingSoon = isClosingSoon(job.expiryDate);
    if (closingSoon) {
      const badge = document.createElement('span');
      badge.className = 'badge badge--closing';
      badge.textContent = 'Closing soon';
      top.appendChild(badge);
    }
    card.appendChild(top);

    const meta = document.createElement('p');
    meta.className = 'job-card__meta';
    meta.textContent = [job.employer, [job.city, job.county].filter(Boolean).join(', ')]
      .filter(Boolean).join(' · ');
    card.appendChild(meta);

    if (job.salary) {
      const salary = document.createElement('p');
      salary.className = 'job-card__salary';
      salary.textContent = job.salary;
      card.appendChild(salary);
    }

    const tags = document.createElement('div');
    tags.className = 'job-card__tags';
    if (job.jobType) tags.appendChild(makeTag(job.jobType, 'tag--type'));
    if (job.category) tags.appendChild(makeTag(job.category, 'tag--category'));
    card.appendChild(tags);

    if (job.excerpt) {
      const excerpt = document.createElement('p');
      excerpt.className = 'job-card__excerpt';
      excerpt.textContent = job.excerpt;
      card.appendChild(excerpt);
    }

    const footer = document.createElement('div');
    footer.className = 'job-card__footer';
    const cta = document.createElement('span');
    cta.className = 'job-card__cta';
    cta.textContent = 'View details →';
    footer.appendChild(cta);
    if (job.expiryDate) {
      const closing = document.createElement('span');
      closing.className = 'job-card__closing-text';
      closing.textContent = `Closes ${formatDate(job.expiryDate)}`;
      footer.appendChild(closing);
    }
    card.appendChild(footer);

    return card;
  }

  function makeTag(text, extraClass) {
    const span = document.createElement('span');
    span.className = extraClass ? `tag ${extraClass}` : 'tag';
    span.textContent = text;
    return span;
  }

  function isClosingSoon(expiryDate) {
    if (!expiryDate) return false;
    const days = (new Date(expiryDate) - new Date()) / 86400000;
    return days >= 0 && days <= 7;
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // ---------------- Rendering: detail ----------------
  function renderDetail(job) {
    document.title = `${job.title} at ${job.employer} | Get Staffed Jobs`;

    els.detailContent.innerHTML = '';

    // --- Full-bleed hero: background image (or brand-gradient fallback) with
    // the key facts overlaid, so candidates get the gist before scrolling.
    const hero = document.createElement('div');
    hero.className = 'detail-hero';
    const heroImg = heroImages[job.employer];
    if (heroImg) {
      hero.style.backgroundImage = `url('${heroImg}')`;
    }

    const back = document.createElement('a');
    back.href = '#/';
    back.className = 'detail-hero__back';
    back.innerHTML = '&larr; Back to all jobs';
    hero.appendChild(back);

    const content = document.createElement('div');
    content.className = 'detail-hero__content';

    if (job.category) {
      const kicker = document.createElement('span');
      kicker.className = 'detail-hero__kicker';
      kicker.textContent = job.category;
      content.appendChild(kicker);
    }

    const h1 = document.createElement('h1');
    h1.className = 'detail-hero__title';
    h1.textContent = job.title;
    content.appendChild(h1);

    const employer = document.createElement('p');
    employer.className = 'detail-hero__meta';
    employer.textContent = [job.employer, [job.city, job.county].filter(Boolean).join(', ')]
      .filter(Boolean).join(' · ');
    content.appendChild(employer);

    const factsRow = document.createElement('div');
    factsRow.className = 'detail-hero__facts';
    if (job.salary) factsRow.appendChild(makeHeroFact('💷', job.salary));
    factsRow.appendChild(makeHeroFact('🕐', [job.jobType, job.tenure].filter(Boolean).join(' · ')));
    factsRow.appendChild(makeHeroFact('📅', job.expiryDate ? `Closes ${formatDate(job.expiryDate)}` : 'Ongoing'));
    content.appendChild(factsRow);

    hero.appendChild(content);
    els.detailContent.appendChild(hero);

    // --- Body: apply / description / apply again, in the normal readable width.
    const body = document.createElement('div');
    body.className = 'wrap detail-body-wrap';

    const applyTop = document.createElement('div');
    applyTop.className = 'detail-apply';
    applyTop.appendChild(makeApplyButton(job));
    body.appendChild(applyTop);

    const desc = document.createElement('div');
    desc.className = 'detail-body';
    desc.innerHTML = job.descriptionHtml || '<p>Full details are available on application.</p>';
    body.appendChild(desc);

    const applyBottom = document.createElement('div');
    applyBottom.className = 'detail-apply detail-apply--bottom';
    applyBottom.appendChild(makeApplyButton(job));
    body.appendChild(applyBottom);

    els.detailContent.appendChild(body);

    const stickyBar = document.createElement('div');
    stickyBar.className = 'detail-apply-sticky';
    stickyBar.appendChild(makeApplyButton(job, true));
    els.detailContent.appendChild(stickyBar);
  }

  function makeHeroFact(icon, text) {
    const span = document.createElement('span');
    span.className = 'hero-fact';
    span.textContent = `${icon} ${text}`;
    return span;
  }

  function makeApplyButton(job, block) {
    const a = document.createElement('a');
    a.className = 'btn btn--primary' + (block ? ' btn--block' : '');
    a.href = job.applyUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = 'Apply now →';
    return a;
  }

  // ---------------- Routing ----------------
  window.addEventListener('hashchange', handleRoute);

  function handleRoute() {
    const hash = window.location.hash || '#/';
    const match = hash.match(/^#\/job\/(.+)$/);

    if (match) {
      const job = allJobs.find((j) => j.id === decodeURIComponent(match[1]));
      if (job) {
        showDetail(job);
        return;
      }
    }
    showList();
  }

  function showList() {
    els.detailView.hidden = true;
    els.listView.hidden = false;
    document.title = 'Get Staffed Jobs | Find your next role';
  }

  function showDetail(job) {
    renderDetail(job);
    els.listView.hidden = true;
    els.detailView.hidden = false;
    window.scrollTo(0, 0);
  }
})();
