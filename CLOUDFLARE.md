# Deploying News Discover on Cloudflare

The site runs on Cloudflare as one Worker with static assets:

- Everything in `dist/` (JavaScript, CSS, icons, the app shell) is served by
  Cloudflare's static assets layer. These requests are free and unlimited and
  never start the Worker.
- Every other request (pages, `/api/*`, sitemaps, `rss.xml`, `robots.txt`) goes
  to `worker/index.ts`. It applies the redirects and rewrites from `vercel.json`
  and runs the same `/api` handlers as Vercel, with real Node request and
  response objects (Cloudflare's `node:http` support). `vercel.json` stays the
  only place where routes are defined, so the Vercel deployment keeps working.

This uses Workers rather than the older Pages product: Cloudflare's Pages build
does not apply the compatibility date to Pages Functions, so `node:http` (and
with it the existing handlers and Express) cannot run there. Static bandwidth is
free and unlimited on both.

## 1. Create the Worker from GitHub

Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository**
→ `AliNSheikh/worldnews`.

| Setting | Value |
| --- | --- |
| Project name | `newsdiscover` (must match `name` in `wrangler.toml`) |
| Production branch | `main` |
| Build command | `npm run build:cloudflare` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

Every push to `main` then rebuilds and deploys.

## 2. Add variables and secrets

Worker → **Settings** → **Variables and Secrets**. Add each as a **Secret**:

- `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`
- `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`
- `CRON_SECRET`
- `APP_URL` = `https://www.newsdiscover.org`
- `GOOGLE_INDEXING_CLIENT_EMAIL`, `GOOGLE_INDEXING_PRIVATE_KEY` (optional)
- `GEMINI_API_KEY` (optional)

`GOOGLE_SITE_VERIFICATION` is read while the site is built, so add it under
**Settings → Build → Variables and secrets** instead.

Then open **Deployments** and retry the latest build, and check
`https://newsdiscover.<your-subdomain>.workers.dev/api/health`.

## 3. Move the domain

`newsdiscover.org` currently uses Vercel's DNS. A custom domain on a Worker
needs the domain's DNS on Cloudflare:

1. Cloudflare dashboard → **Add a domain** → `newsdiscover.org` → Free plan.
   Cloudflare copies the existing DNS records; check that any TXT (Google
   verification) and MX (email) records came across.
2. At the registrar, replace the Vercel nameservers with the two Cloudflare
   nameservers shown.
3. Once the domain is active: Worker → **Settings** → **Domains & Routes** →
   **Add** → **Custom domain** → `www.newsdiscover.org`, and again for
   `newsdiscover.org`.
4. Optional: **Rules → Redirect Rules** → redirect `newsdiscover.org/*` to
   `https://www.newsdiscover.org/${1}` (301), matching the canonical URLs.
5. Remove the domain from the Vercel project once the Cloudflare site is live.

The hourly GitHub Actions crawler calls `vars.NEWS_DISCOVER_URL` (default
`https://www.newsdiscover.org`), so it follows the domain automatically.

## Free plan limits

- 100,000 Worker requests per day. Each page view and API call is one request;
  static files do not count.
- 10 ms of CPU time per request. Waiting on the database or other sites does
  not count, so normal page views fit.
- 50 outgoing requests (database queries and fetches) per request. A full
  crawler run across many sources makes more than 50, so it fails on the free
  plan. Single-source imports from the admin fit. The Workers Paid plan
  ($5/month) raises this to 10,000.

## Local testing

```bash
npm run build:cloudflare
npx wrangler dev          # http://localhost:8787, uses .dev.vars for secrets
```

Create `.dev.vars` (ignored by git) with the same keys as `.env.example`.
