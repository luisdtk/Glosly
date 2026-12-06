# Glosly

Gaming Library of Solutions: checked answers to gaming questions, with sources.

https://luisdtk.github.io/Glosly/

## Structure

- `public/` static site (GitHub Pages)
- `public/data/elden-ring.js` knowledge base
- `public/js/search.js` BM25 search
- `public/js/glosly.js` answer / refuse logic
- `public/js/live.js` wiki search for any game (MediaWiki API)
- `public/config.js` API url
- `worker/` Cloudflare Worker, calls Groq (key stays server side)
- `server.py` FastAPI + Groq (local only)
- `public/pricing.html`, `public/account.html`, `public/extension.html`
- `public/js/account.js` accounts (Supabase)
- `supabase/schema.sql` database tables
- `extension/` Chrome extension (side panel, right-click "Ask Glosly")
- `tests/` search tests

## Run

Open `public/index.html`.

## API

```
cd worker
npx wrangler deploy
npx wrangler secret put GROQ_API_KEY
```

Put the worker url in `public/config.js`.

## Tests

```
npm test
npm run holdout
```
