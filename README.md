# Recipe site

A public, read-only website for a Nextcloud Cookbook collection: grid or list view, sorting by protein per
100 kcal, protein, calories, time or date, search, and one page per recipe with a link to the original reel.

It copies a (read-only) Nextcloud share over WebDAV every few minutes into its data folder and serves its own copy,
so the site keeps working while Nextcloud is down. Built for the website template (`site.toml`), runs anywhere with
Node 24.

## Run locally

```bash
npm install
cp .env.example .env    # fill in the Nextcloud user and its app password
npm start               # http://localhost:3000
npm test
```

Environment: `NEXTCLOUD_URL`, `NEXTCLOUD_USER`, `NEXTCLOUD_APP_PASSWORD` (an app password of a user that can only
read the recipe share), `PORT` (default 3000), `SITE_DATA` (default `./data`).

## Settings (`settings.toml`)

| Key | Default | What it does |
|---|---|---|
| `title` | `"Recipes"` | Name in the top bar and the browser tab |
| `tagline` | `""` | Short line under the title |
| `base_url` | `"https://recipes.ksi.berlin"` | The site's own address, for link previews; no trailing slash |
| `indexable` | `false` | `false`: search engines are told not to list the site. `true`: listing allowed, `/sitemap.xml` on |
| `language` | `"en"` | `<html lang>`; the texts are in `src/strings.js` |
| `accent` | `"#38bdf8"` | Accent colour |
| `default_view` | `"grid"` | `grid` or `list` for first-time visitors |
| `default_sort` | `"ratio"` | `ratio`, `protein`, `kcal`, `quick`, `newest` |
| `share_path` | `"/Shared/Recipes"` | The Cookbook folder as the Nextcloud user sees it |
| `sync_minutes` | `5` | How often to copy changes from Nextcloud (1–1440) |
| `show_estimated_mark` | `true` | Mark nutrition values that were estimated |
| `credit_creators` | `true` | Show "from a reel by @creator" |

An unknown key or a wrong value stops the app at start with a message naming the key.

## Adding recipes from reel links

The box on the home page sends an Instagram reel/post or YouTube video link to a Nexus hub, which writes the recipe into Cookbook. The site needs
two secrets for it: `NEXUS_HUB_URL` and `NEXUS_HUB_TOKEN` (a hub token scoped to `/api/recipe-site/`). Without them the
box is hidden. `/queue` shows today's links and their state. `submit_enabled` and `ask_for_more` are in
`settings.toml`; the limit (10 links every 3 hours, all visitors together) is set in the hub.

## Event pages with a vote

A finished HTML page in the data folder, `events/<name>.html`, is served at `/<name>` (lowercase letters, digits and
`-`). Like the Impressum, these pages never go into this repo: push them onto the CT
(`pct push <ctid> page.html /srv/site/data/events/<name>.html --user site --group site`). Their inline scripts are
allowed by hash only; no other script runs on them.

A page can collect votes without accounts: `GET /api/votes/<name>` lists `{voters: [{name, picks}]}` and
`POST /api/votes/<name>` with `{token, name, picks}` saves one ballot per browser (a random token the page keeps in
local storage). A ballot may also carry `adds`: up to 5 dishes the visitor typed in without a reel
(`{id: "add-…", name, course, ingredients}`); the page shows them as dishes everyone can vote for. Empty `picks` and
`adds` remove the ballot. Ballots are in `events/<name>.votes.json`; at most 200 voters per
page. Anyone with the link can vote, so the names people type are stored there: mention it on the Datenschutz page if
you use this, and delete the file when the event is over.

A page can also show dishes Nexus adds over time (reels saved in an Instagram folder, `hub/event_menu.py`):
`GET /api/events/<name>/dishes` asks the hub at most every 3 minutes and keeps the last answer in
`events/<name>.extra.json`; `GET /api/events/<name>/img/<shortcode>.jpg` fetches a dish picture once and keeps it in
`events/<name>-img/`. Both need the hub secrets; without the hub the page shows what it got last.

## Impressum and Datenschutz

Name, address and e-mail never go into this repo. Fill in a copy of `impressum.example.toml` and put it into the site's
data folder as `impressum.toml` (on the website template: `pct push <ctid> impressum.toml /srv/site/data/impressum.toml`).
The site picks it up without a restart and adds `/impressum`, `/datenschutz` and their footer links. Without the file
they are left out. Check the wording of both pages yourself; it is a template, not legal advice.
