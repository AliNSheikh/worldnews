// Runs the hourly crawler inside GitHub Actions instead of on the web host.
//
// A full crawl makes many outgoing requests (feeds, article pages, database
// writes). Cloudflare's free plan allows only 50 per request, so the crawl
// runs here, on the GitHub runner, using the same handler the site uses
// (api/direct-crawler.ts, action=cron). It writes to the same Turso database.
//
// Google/IndexNow submission for new articles also runs here when the
// GOOGLE_INDEXING_* secrets are present (the daily bulk-indexing workflow
// already uses them), so it never goes through the site either.
//
// Usage: npx tsx scripts/run-crawler.ts
// Needs: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN. Optional: APP_URL,
// GOOGLE_INDEXING_CLIENT_EMAIL, GOOGLE_INDEXING_PRIVATE_KEY.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import crawler from '../api/direct-crawler';
import indexingPublish from '../api/indexing-publish';

type Captured = { status: number; body: string };

function call(handler: (req: any, res: any) => unknown, options: {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}): Promise<Captured> {
  const req: any = Readable.from(options.body ? [Buffer.from(options.body)] : []);
  req.method = options.method;
  req.url = options.url;
  req.headers = Object.fromEntries(Object.entries(options.headers).map(([k, v]) => [k.toLowerCase(), v]));
  if (options.body) req.body = options.body;

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let done = false;
    const res: any = {
      statusCode: 200,
      headersSent: false,
      setHeader: () => res,
      getHeader: () => undefined,
      write(chunk: unknown) {
        if (chunk !== undefined && chunk !== null) chunks.push(Buffer.from(String(chunk)));
        return true;
      },
      end(chunk?: unknown) {
        if (done) return res;
        res.write(chunk);
        done = true;
        res.headersSent = true;
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
        return res;
      },
    };
    Promise.resolve(handler(req, res)).then(() => {
      if (!done) res.end();
    }, reject);
  });
}

function required(name: string): string {
  const value = String(process.env[name] || '').trim();
  if (!value) {
    console.error(`::error::${name} is not set. Add it under Settings → Secrets and variables → Actions.`);
    process.exit(1);
  }
  return value;
}

async function main() {
  required('TURSO_DATABASE_URL');
  required('TURSO_AUTH_TOKEN');
  process.env.APP_URL = String(process.env.APP_URL || 'https://www.newsdiscover.org').replace(/\/$/, '');

  // One-off secrets that only exist inside this process: one authorises the
  // crawler call below, the other signs the crawler's indexing request.
  process.env.CRON_SECRET = crypto.randomBytes(32).toString('hex');
  process.env.ADMIN_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

  const indexingEndpoint = process.env.APP_URL + '/api/indexing-publish';
  const indexLocally = Boolean(process.env.GOOGLE_INDEXING_CLIENT_EMAIL && process.env.GOOGLE_INDEXING_PRIVATE_KEY);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    if (url !== indexingEndpoint) return realFetch(input, init);
    if (!indexLocally) {
      console.log('Indexing skipped: GOOGLE_INDEXING_* secrets are not set.');
      return new Response(JSON.stringify({ skipped: true }), { status: 200 });
    }
    const result = await call(indexingPublish, {
      method: 'POST',
      url: '/api/indexing-publish',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: String(init?.body || ''),
    });
    return new Response(result.body, { status: result.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const result = await call(crawler, {
    method: 'GET',
    url: '/api/cron/hourly?action=cron',
    headers: { authorization: 'Bearer ' + process.env.CRON_SECRET, accept: 'application/json' },
  });

  let payload: any = null;
  try {
    payload = JSON.parse(result.body);
  } catch {}
  console.log(JSON.stringify(payload ?? result.body, null, 2));

  if (result.status < 200 || result.status >= 300 || payload?.success === false) {
    console.error(`::error::Crawler failed (HTTP ${result.status}).`);
    process.exit(1);
  }
  if (payload?.skipped) {
    console.log('Crawl skipped: the last run was less than an hour ago.');
  } else {
    console.log(`Crawler finished. Imported: ${payload?.newArticlesCount ?? 0}. ${payload?.message ?? ''}`);
  }
}

main().catch((error) => {
  console.error('::error::Crawler crashed:', error);
  process.exit(1);
});
