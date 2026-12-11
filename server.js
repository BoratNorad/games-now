'use strict';

const express = require('express');
const path = require('path');

const PORT = process.env.PORT || 3000;
const TZ = 'America/New_York';
const CACHE_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports';

// key = filter chip the league belongs to.
const LEAGUES = [
  { id: 'nba', name: 'NBA', sport: 'basketball', key: 'NBA', path: 'basketball/nba' },
  { id: 'wnba', name: 'WNBA', sport: 'basketball', key: 'WNBA', path: 'basketball/wnba' },
  { id: 'ncaam', name: 'NCAAM', sport: 'basketball', key: 'NCAAM', path: 'basketball/mens-college-basketball', query: 'groups=50&limit=400' },
  { id: 'ncaaw', name: 'NCAAW', sport: 'basketball', key: 'NCAAW', path: 'basketball/womens-college-basketball', query: 'groups=50&limit=400' },
  { id: 'nfl', name: 'NFL', sport: 'football', key: 'NFL', path: 'football/nfl' },
  { id: 'cfb-fbs', name: 'CFB', sport: 'football', key: 'CFB', path: 'football/college-football', query: 'groups=80' },
  { id: 'cfb-fcs', name: 'FCS', sport: 'football', key: 'CFB', path: 'football/college-football', query: 'groups=81' },
  { id: 'nhl', name: 'NHL', sport: 'hockey', key: 'NHL', path: 'hockey/nhl' },
  { id: 'mlb', name: 'MLB', sport: 'baseball', key: 'MLB', path: 'baseball/mlb' },
  { id: 'mls', name: 'MLS', sport: 'soccer', key: 'Soccer', path: 'soccer/usa.1' },
  { id: 'epl', name: 'EPL', sport: 'soccer', key: 'Soccer', path: 'soccer/eng.1' },
  { id: 'laliga', name: 'La Liga', sport: 'soccer', key: 'Soccer', path: 'soccer/esp.1' },
  { id: 'bundesliga', name: 'Bundesliga', sport: 'soccer', key: 'Soccer', path: 'soccer/ger.1' },
  { id: 'seriea', name: 'Serie A', sport: 'soccer', key: 'Soccer', path: 'soccer/ita.1' },
  { id: 'ligue1', name: 'Ligue 1', sport: 'soccer', key: 'Soccer', path: 'soccer/fra.1' },
  { id: 'ucl', name: 'UCL', sport: 'soccer', key: 'Soccer', path: 'soccer/uefa.champions' },
  { id: 'uel', name: 'UEL', sport: 'soccer', key: 'Soccer', path: 'soccer/uefa.europa' },
];

// ---------- date helpers (all "days" are America/New_York days) ----------

function etParts(d) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t) => p.find((x) => x.type === t).value;
  return { ymd: `${get('year')}${get('month')}${get('day')}`, hour: Number(get('hour')) };
}

function etDate(offsetDays, now = new Date()) {
  // Noon ET today, shifted by whole days, avoids DST edge cases.
  const { ymd } = etParts(now);
  const base = Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8), 17);
  return etParts(new Date(base + offsetDays * 86400000)).ymd;
}

// ---------- ESPN fetching with a 60s cache ----------

const cache = new Map(); // url -> { at, data, promise }

async function fetchJson(url) {
  const hit = cache.get(url);
  if (hit && hit.data && Date.now() - hit.at < CACHE_MS) return hit.data;
  if (hit && hit.promise) return hit.promise;

  const promise = (async () => {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'on-now/1.0', Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  })();
  cache.set(url, { ...(hit || {}), promise });
  try {
    const data = await promise;
    cache.set(url, { at: Date.now(), data });
    return data;
  } catch (err) {
    // Keep serving stale data if we have it; otherwise drop the entry.
    if (hit && hit.data) {
      cache.set(url, { at: hit.at, data: hit.data });
      return hit.data;
    }
    cache.delete(url);
    throw err;
  }
}

function leagueUrl(lg, ymd) {
  return `${ESPN}/${lg.path}/scoreboard?dates=${ymd}${lg.query ? `&${lg.query}` : ''}`;
}

// ---------- normalization ----------

const MARKET_ORDER = { national: 0, home: 1, away: 2 };

function broadcastsOf(comp) {
  const out = [];
  const seen = new Set();
  const add = (name, market, kind) => {
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    out.push({ name, market: (market || 'national').toLowerCase(), kind });
  };

  // geoBroadcasts tells us TV vs Streaming vs Radio; skip radio.
  const kindByName = {};
  for (const g of comp.geoBroadcasts || []) {
    const name = g.media && g.media.shortName;
    const kind = ((g.type && g.type.shortName) || '').toLowerCase();
    if (name) kindByName[name.toLowerCase()] = kind;
  }

  const b = [...(comp.broadcasts || [])].sort(
    (x, y) => (MARKET_ORDER[x.market] ?? 3) - (MARKET_ORDER[y.market] ?? 3),
  );
  for (const entry of b) {
    for (const name of entry.names || []) {
      const kind = kindByName[name.toLowerCase()] || 'tv';
      if (kind === 'radio') continue;
      add(name, entry.market, kind);
    }
  }
  // Fallback: some events only populate geoBroadcasts.
  if (!out.length) {
    for (const g of comp.geoBroadcasts || []) {
      const kind = ((g.type && g.type.shortName) || '').toLowerCase();
      if (kind === 'radio') continue;
      add(g.media && g.media.shortName, g.market && g.market.type, kind || 'tv');
    }
  }
  return out;
}

function teamOf(c) {
  const t = c.team || {};
  return {
    name: t.shortDisplayName || t.displayName || t.name || '',
    fullName: t.displayName || '',
    abbr: t.abbreviation || '',
    logo: t.logo || (t.logos && t.logos[0] && t.logos[0].href) || '',
    score: c.score != null && c.score !== '' ? String(c.score) : null,
    winner: c.winner === true,
    rank: c.curatedRank && c.curatedRank.current && c.curatedRank.current < 99 ? c.curatedRank.current : null,
    homeAway: c.homeAway,
  };
}

function normalize(ev, lg) {
  const comp = (ev.competitions || [])[0];
  if (!comp || !ev.status || !ev.status.type) return null;
  const st = ev.status.type;
  const competitors = [...(comp.competitors || [])].sort(
    (a, b) => (a.homeAway === 'away' ? -1 : 1) - (b.homeAway === 'away' ? -1 : 1),
  );
  if (competitors.length < 2) return null;
  const [away, home] = competitors.map(teamOf);
  return {
    id: `${lg.id}-${ev.id}`,
    league: lg.name,
    leagueId: lg.id,
    sport: lg.sport,
    filterKey: lg.key,
    name: ev.shortName || ev.name,
    start: ev.date,
    state: st.state, // pre | in | post
    completed: !!st.completed,
    statusName: st.name,
    // shortDetail: "Q3 5:21", "2nd - 12:00", "67'", "Halftime", "Final/OT", "12/11 - 8:00 PM EST"
    detail: st.shortDetail || st.detail || st.description || '',
    clock: ev.status.displayClock || null,
    period: ev.status.period || null,
    away,
    home,
    tv: broadcastsOf(comp),
    note: (comp.notes && comp.notes[0] && comp.notes[0].headline) || null,
    link: (ev.links && ev.links[0] && ev.links[0].href) || null,
  };
}

async function loadLeague(lg, dates) {
  const results = await Promise.allSettled(dates.map((d) => fetchJson(leagueUrl(lg, d))));
  const games = [];
  const errors = [];
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      errors.push(`${lg.id} ${dates[i]}: ${r.reason && r.reason.message}`);
      return;
    }
    for (const ev of r.value.events || []) {
      try {
        const g = normalize(ev, lg);
        if (g) games.push(g);
      } catch (e) {
        errors.push(`${lg.id} event ${ev && ev.id}: ${e.message}`);
      }
    }
  });
  return { games, errors };
}

async function getNow() {
  const now = new Date();
  const today = etDate(0, now);
  const tomorrow = etDate(1, now);
  const yesterday = etDate(-1, now);
  // Yesterday's late games can still be going after midnight ET.
  const dates = [today, tomorrow];
  if (etParts(now).hour < 5) dates.push(yesterday);

  const perLeague = await Promise.all(LEAGUES.map((lg) => loadLeague(lg, dates)));
  const byId = new Map();
  const errors = [];
  for (const { games, errors: e } of perLeague) {
    errors.push(...e);
    for (const g of games) byId.set(g.id, g); // dedupe across date queries
  }

  const games = [...byId.values()]
    .map((g) => ({ ...g, day: etParts(new Date(g.start)).ymd }))
    // Keep: anything live; today's games; tomorrow's (for "next up"); drop yesterday's finals.
    .filter((g) => g.state === 'in' || g.day === today || g.day === tomorrow)
    .sort((a, b) => new Date(a.start) - new Date(b.start));

  return {
    updated: now.toISOString(),
    timezone: TZ,
    today,
    tomorrow,
    count: games.length,
    errors,
    games,
  };
}

// ---------- app ----------

const app = express();
app.disable('x-powered-by');

let nowBody = null;
let nowAt = 0;
let inflight = null;

function getNowCached() {
  if (nowBody && Date.now() - nowAt < CACHE_MS) return Promise.resolve(nowBody);
  if (!inflight) {
    inflight = getNow()
      .then((body) => {
        nowBody = body;
        nowAt = Date.now();
        return body;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

app.get('/api/now', async (req, res) => {
  try {
    const body = await getNowCached();
    res.set('Cache-Control', 'no-cache');
    res.json(body);
  } catch (err) {
    console.error('/api/now failed', err);
    if (nowBody) return res.json(nowBody); // stale beats broken
    res.status(502).json({ error: 'Could not load games', games: [], errors: [String(err.message || err)] });
  }
});

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.use(express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));

if (require.main === module) {
  app.listen(PORT, () => console.log(`On Now listening on http://localhost:${PORT}`));
}

module.exports = { app, getNow, normalize, etDate };
