# On Now

A mobile-first web app that shows what sports are **live right now**, what's **starting soon**, and **where to watch** each game.

- **Live now**: games in progress, with score and clock
- **Starting soon**: games starting in the next 3 hours
- **Later today**: the rest of today's schedule (US Eastern time)
- **Finals**: today's finished games, collapsed at the bottom
- Filter chips by sport, saved in `localStorage`
- Refreshes every 60 seconds, with pull-to-refresh on mobile
- When nothing is live: "Nothing live — next up: X at 7:00 PM on ESPN"

Leagues: NBA, WNBA, NFL, NHL, MLB, men's and women's college basketball (D-I), college football (FBS and FCS), MLS, Premier League, La Liga, Bundesliga, Serie A, Ligue 1, Champions League and Europa League.

## How it works

`server.js` is a small Express server. On `GET /api/now` it fetches ESPN's public scoreboard JSON (`site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard?dates=YYYYMMDD`) for every league in parallel, for today and tomorrow (US Eastern). Between midnight and 5 AM it also fetches yesterday, so late games still in progress keep showing. It normalizes the results and caches them for 60 seconds. The browser only talks to this server and never calls ESPN directly.

If a league fails or comes back empty, it is skipped and listed in `errors`. The page still loads. If ESPN is down entirely, the server keeps serving the last good response.

Where the fields come from in ESPN's JSON:

| Field | ESPN source |
| --- | --- |
| state (`pre` / `in` / `post`) | `events[].status.type.state` |
| clock or period text | `events[].status.type.shortDetail` (e.g. `Q3 5:21`, `82'`, `Final/OT`) |
| start time | `events[].date` (UTC) |
| teams, logos, scores | `competitions[0].competitors[]` (`homeAway`, `team`, `score`) |
| TV / streaming | `competitions[0].broadcasts[]` (`market` + `names`), with `geoBroadcasts[]` used to drop radio |

### `GET /api/now`

```json
{
  "updated": "2026-12-11T21:25:55.827Z",
  "timezone": "America/New_York",
  "today": "20261211",
  "count": 242,
  "errors": [],
  "games": [{
    "league": "NHL", "sport": "hockey", "filterKey": "NHL",
    "state": "pre", "detail": "12/11 - 7:00 PM EST", "start": "2026-12-12T00:00Z",
    "away": { "name": "Rangers", "abbr": "NYR", "logo": "https://…", "score": "0" },
    "home": { "name": "Red Wings", "abbr": "DET", "logo": "https://…", "score": "0" },
    "tv": [{ "name": "NHL Net", "market": "national", "kind": "tv" },
           { "name": "DSN", "market": "home", "kind": "tv" }]
  }]
}
```

## Run locally

Requires Node 18 or newer.

```bash
npm install
npm start
# open http://localhost:3000, or:
curl localhost:3000/api/now
```

Set `PORT` to change the port. If you are behind an HTTPS proxy, Node's built-in `fetch` ignores `HTTPS_PROXY` unless you start it with `NODE_USE_ENV_PROXY=1` (Node 22.21 or newer).

## Deploy to Render

1. Push this repo to GitHub.
2. In Render, choose **New → Blueprint** and pick the repo. Render reads `render.yaml` and creates a Node web service (`npm install`, then `npm start`, with a health check at `/healthz`).
3. When the deploy finishes, open the `*.onrender.com` URL. On iPhone, Share → Add to Home Screen gives you a full-screen app.

Or skip the Blueprint: **New → Web Service**, build command `npm install`, start command `npm start`. Render sets `PORT` for you.

Free Render instances sleep after about 15 minutes idle, so the first load after that takes a few seconds.

## Caveats

ESPN's scoreboard API is unofficial and undocumented. It can change without notice. TV listings are whatever ESPN publishes. Local and regional channels are labeled "local".
