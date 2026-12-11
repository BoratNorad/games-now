(() => {
  'use strict';

  const TZ = 'America/New_York';
  const REFRESH_MS = 60 * 1000;
  const SOON_MS = 3 * 60 * 60 * 1000;
  const STORE_KEY = 'onnow.hidden';
  const CHIP_ORDER = ['NBA', 'NFL', 'NHL', 'MLB', 'NCAAM', 'NCAAW', 'CFB', 'WNBA', 'Soccer'];

  const $ = (id) => document.getElementById(id);
  const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' });
  const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const etDay = (d) => ymdFmt.format(d).replace(/-/g, '');

  let data = null;
  let hidden = new Set(loadHidden());
  let loading = false;

  function loadHidden() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
  }
  function saveHidden() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify([...hidden])); } catch { /* private mode */ }
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- TV ----------
  function tvHtml(g) {
    if (!g.tv || !g.tv.length) return '<div class="tv">No TV listed</div>';
    const national = g.tv.filter((t) => t.market === 'national');
    const local = g.tv.filter((t) => t.market !== 'national');
    const parts = [];
    if (national.length) parts.push(national.map((t) => `<b>${esc(t.name)}</b>`).join(', '));
    if (local.length) {
      const loc = local.map((t) => `<b>${esc(t.name)}</b>`).join(', ');
      parts.push(national.length ? `<span class="loc">· local ${loc}</span>` : `${loc} <span class="loc">(local)</span>`);
    }
    return `<div class="tv">📺 ${parts.join(' ')}</div>`;
  }
  function tvText(g) {
    if (!g.tv || !g.tv.length) return '';
    const nat = g.tv.filter((t) => t.market === 'national');
    return (nat.length ? nat : g.tv).slice(0, 2).map((t) => t.name).join(' / ');
  }

  // ---------- cards ----------
  function startText(g) {
    const d = new Date(g.start);
    const t = timeFmt.format(d);
    return etDay(d) === etDay(new Date()) ? t : `${dayFmt.format(d)} ${t}`;
  }

  function statusText(g) {
    if (g.state === 'pre') {
      // Postponed / delayed / TBD games still show state "pre".
      if (/postponed|canceled|delayed|suspended/i.test(g.statusName)) return g.detail;
      return startText(g);
    }
    return g.detail || (g.state === 'post' ? 'Final' : 'Live');
  }

  function teamHtml(t, g) {
    const showScore = g.state !== 'pre' && t.score != null;
    const win = g.state === 'post' && t.winner;
    const logo = t.logo
      ? `<img src="${esc(t.logo)}" alt="" loading="lazy" width="28" height="28" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph'}))">`
      : '<span class="ph"></span>';
    return `<div class="team${win ? ' win' : ''}">${logo}<span class="nm">${t.rank ? `<span class="rk">${t.rank}</span>` : ''}${esc(t.name)}</span>${showScore ? `<span class="sc">${esc(t.score)}</span>` : ''}</div>`;
  }

  function cardHtml(g) {
    const live = g.state === 'in';
    const tag = g.link ? 'a' : 'div';
    const href = g.link ? ` href="${esc(g.link)}" target="_blank" rel="noopener"` : '';
    return `<${tag} class="card ${esc(g.state)}${live ? ' live' : ''}"${href}>
      <div class="meta"><span class="badge ${esc(g.sport)}">${esc(g.league)}</span><span class="status">${esc(statusText(g))}</span></div>
      ${g.note ? `<div class="note">${esc(g.note)}</div>` : ''}
      ${teamHtml(g.away, g)}
      ${teamHtml(g.home, g)}
      ${tvHtml(g)}
    </${tag}>`;
  }

  // ---------- chips ----------
  function renderChips(games) {
    const today = etDay(new Date());
    const counts = {};
    for (const g of games) {
      if (g.state === 'in' || etDay(new Date(g.start)) === today) counts[g.filterKey] = (counts[g.filterKey] || 0) + 1;
    }
    const keys = CHIP_ORDER.filter((k) => games.some((g) => g.filterKey === k) || hidden.has(k));
    const allOn = keys.every((k) => !hidden.has(k));
    const chips = [`<button class="chip" type="button" data-key="*" aria-pressed="${allOn}">All</button>`]
      .concat(keys.map((k) => `<button class="chip" type="button" data-key="${esc(k)}" aria-pressed="${!hidden.has(k)}">${esc(k)}<span class="n">${counts[k] || 0}</span></button>`));
    $('chips').innerHTML = chips.join('');
  }

  $('chips').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn || !data) return;
    const key = btn.dataset.key;
    if (key === '*') {
      hidden.clear();
    } else {
      // If everything is showing, tapping a chip means "only this one".
      const present = [...new Set(data.games.map((g) => g.filterKey))];
      const allOn = present.every((k) => !hidden.has(k));
      if (allOn) {
        hidden = new Set(present.filter((k) => k !== key));
      } else if (hidden.has(key)) {
        hidden.delete(key);
      } else {
        hidden.add(key);
        if (present.every((k) => hidden.has(k))) hidden.clear(); // never filter to nothing
      }
    }
    saveHidden();
    render();
  });

  // ---------- sections ----------
  function fill(listId, secId, countId, games, emptyText) {
    $(listId).innerHTML = games.length ? games.map(cardHtml).join('') : (emptyText ? `<div class="empty">${esc(emptyText)}</div>` : '');
    $(countId).textContent = games.length ? games.length : '';
    $(secId).hidden = !games.length && !emptyText;
  }

  function render() {
    if (!data) return;
    const now = Date.now();
    const today = etDay(new Date());
    const all = data.games;
    renderChips(all);
    const games = all.filter((g) => !hidden.has(g.filterKey));

    const isPostponed = (g) => /postponed|canceled|cancelled|suspended/i.test(g.statusName || '');
    const live = games.filter((g) => g.state === 'in');
    const upcoming = games.filter((g) => g.state === 'pre' && !isPostponed(g));
    const soon = upcoming.filter((g) => new Date(g.start) - now <= SOON_MS);
    const later = upcoming.filter((g) => new Date(g.start) - now > SOON_MS && etDay(new Date(g.start)) === today);
    const finals = games
      .filter((g) => (g.state === 'post' || isPostponed(g)) && etDay(new Date(g.start)) === today)
      .sort((a, b) => new Date(b.start) - new Date(a.start));

    fill('live', 'live-sec', 'live-count', live, '');
    fill('soon', 'soon-sec', 'soon-count', soon, '');
    fill('later', 'later-sec', 'later-count', later, '');
    fill('final', 'final-sec', 'final-count', finals, '');

    // Banner when nothing is live.
    const banner = $('banner');
    if (!live.length) {
      const next = upcoming.find((g) => new Date(g.start) >= now - 15 * 60 * 1000) || upcoming[0];
      if (next) {
        const tv = tvText(next);
        banner.innerHTML = `Nothing live — next up: <b>${esc(next.away.name)} vs ${esc(next.home.name)}</b> (${esc(next.league)}) at ${esc(startText(next))}${tv ? ` on <b>${esc(tv)}</b>` : ''}`;
      } else {
        banner.textContent = games.length ? 'Nothing live and nothing else scheduled today.' : 'No games today for these sports.';
      }
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  // ---------- loading ----------
  async function load() {
    if (loading) return;
    loading = true;
    $('refresh').classList.add('spin');
    try {
      const res = await fetch('/api/now', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok && !(body.games && body.games.length)) throw new Error(body.error || res.status);
      data = body;
      render();
      $('updated').textContent = `Updated ${timeFmt.format(new Date(body.updated))}`;
    } catch (err) {
      $('updated').textContent = data ? 'Offline — showing last update' : 'Could not load games';
      if (!data) { const b = $('banner'); b.textContent = 'Could not load games. Pull down to try again.'; b.hidden = false; }
    } finally {
      loading = false;
      $('refresh').classList.remove('spin');
    }
  }

  $('refresh').addEventListener('click', load);
  setInterval(load, REFRESH_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  // Re-bucket every 30s so "starting soon" stays accurate between fetches.
  setInterval(render, 30 * 1000);

  // ---------- pull to refresh ----------
  const ptr = $('ptr');
  const THRESHOLD = 70;
  let startY = null;
  let pull = 0;
  window.addEventListener('touchstart', (e) => {
    startY = window.scrollY <= 0 ? e.touches[0].clientY : null;
    pull = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    pull = Math.max(0, Math.min(120, (e.touches[0].clientY - startY) * 0.5));
    ptr.style.height = `${pull}px`;
    ptr.classList.toggle('ready', pull >= THRESHOLD);
    ptr.querySelector('.ptr-text').textContent = pull >= THRESHOLD ? 'Release to refresh' : 'Pull to refresh';
  }, { passive: true });
  window.addEventListener('touchend', () => {
    if (startY != null && pull >= THRESHOLD) {
      ptr.querySelector('.ptr-text').textContent = 'Refreshing…';
      load().finally(() => { ptr.style.height = '0'; });
    } else {
      ptr.style.height = '0';
    }
    startY = null;
    pull = 0;
  });

  load();
})();
