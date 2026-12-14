// Netlify entry point for the Vercel-style handlers in /api.
//
// The handlers in /api use the Node (req, res) signature that Vercel provides.
// This function receives every API and SEO request on Netlify, applies the same
// rewrite table as vercel.json, and calls the matching handler through a small
// req/res shim, so vercel.json stays the single source of routing truth.
import type { Config, Context } from '@netlify/functions';
import { Readable } from 'node:stream';
import vercelConfig from '../../vercel.json' with { type: 'json' };

import authLogin from '../../api/auth-login.ts';
import authLogout from '../../api/auth-logout.ts';
import authSession from '../../api/auth-session.ts';
import directCrawler from '../../api/direct-crawler.ts';
import directData from '../../api/direct-data.ts';
import directHealth from '../../api/direct-health.ts';
import directSeo from '../../api/direct-seo.ts';
import directSourceTest from '../../api/direct-source-test.ts';
import indexingPublish from '../../api/indexing-publish.ts';
import testIndexing from '../../api/test-indexing.ts';
import apiIndex from '../../api/index.ts';

type Handler = (req: any, res: any) => unknown;

// The handlers check VERCEL / NODE_ENV to mark cookies Secure and to skip the
// in-process schedulers meant for a long-running local server. Netlify functions
// are serverless in the same way, so present the same environment.
process.env.VERCEL ||= '1';
process.env.NODE_ENV ||= 'production';

const handlers: Record<string, Handler> = {
  '/api/auth-login': authLogin,
  '/api/auth-logout': authLogout,
  '/api/auth-session': authSession,
  '/api/direct-crawler': directCrawler,
  '/api/direct-data': directData,
  '/api/direct-health': directHealth,
  '/api/direct-seo': directSeo,
  '/api/direct-source-test': directSourceTest,
  '/api/indexing-publish': indexingPublish,
  '/api/test-indexing': testIndexing,
  '/api/index': apiIndex,
};

type Rewrite = { source: string; destination: string };

function compile(source: string) {
  const names: string[] = [];
  const pattern = source
    .split('/')
    .map((segment) => {
      if (segment === '(.*)') {
        names.push('0');
        return '(.*)';
      }
      const star = segment.match(/^:(\w+)\*$/);
      if (star) {
        names.push(star[1]);
        return '(.*)';
      }
      const param = segment.match(/^:(\w+)$/);
      if (param) {
        names.push(param[1]);
        return '([^/]+)';
      }
      return segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return { regex: new RegExp(`^${pattern}/?$`), names };
}

const rewrites = ((vercelConfig as { rewrites: Rewrite[] }).rewrites || []).map((rule) => ({
  ...rule,
  ...compile(rule.source),
}));

function resolve(pathname: string): { target: string; query: URLSearchParams } | null {
  // A direct call to a handler path (e.g. /api/indexing-publish) is served as is.
  if (handlers[pathname]) return { target: pathname, query: new URLSearchParams() };
  for (const rule of rewrites) {
    const match = pathname.match(rule.regex);
    if (!match) continue;
    let destination = rule.destination;
    rule.names.forEach((name, index) => {
      destination = destination.split(`:${name}`).join(match[index + 1] ?? '');
    });
    const [target, search = ''] = destination.split('?');
    if (handlers[target]) return { target, query: new URLSearchParams(search) };
  }
  return null;
}

export default async (request: Request, _context: Context) => {
  const incoming = new URL(request.url);
  const resolved = resolve(incoming.pathname);
  if (!resolved) {
    return new Response(JSON.stringify({ error: 'Not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  // Vercel merges the rewrite's query parameters into the original ones.
  const query = new URLSearchParams(incoming.search);
  resolved.query.forEach((value, key) => query.set(key, value));
  const search = query.toString();

  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    headers[key] = value;
  });
  headers.host ||= incoming.host;
  headers['x-forwarded-host'] ||= incoming.host;
  headers['x-forwarded-proto'] ||= incoming.protocol.replace(':', '');

  const method = request.method.toUpperCase();
  const rawBody = method === 'GET' || method === 'HEAD' ? '' : await request.text();

  const req: any = Readable.from(rawBody ? [Buffer.from(rawBody)] : []);
  req.method = method;
  req.url = `${incoming.pathname}${search ? `?${search}` : ''}`;
  req.originalUrl = req.url;
  req.headers = headers;
  req.query = Object.fromEntries(query.entries());
  // The handlers accept a raw string body and parse JSON themselves.
  if (rawBody) req.body = rawBody;

  return new Promise<Response>((resolveResponse) => {
    const responseHeaders = new Headers();
    const chunks: Buffer[] = [];
    let settled = false;

    const res: any = {
      statusCode: 200,
      headersSent: false,
      setHeader(name: string, value: string | string[]) {
        responseHeaders.delete(name);
        for (const item of Array.isArray(value) ? value : [value]) responseHeaders.append(name, String(item));
        return res;
      },
      getHeader(name: string) {
        return responseHeaders.get(name) ?? undefined;
      },
      removeHeader(name: string) {
        responseHeaders.delete(name);
      },
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json(value: unknown) {
        if (!responseHeaders.has('content-type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(value));
        return res;
      },
      send(value: unknown) {
        if (value !== null && typeof value === 'object' && !Buffer.isBuffer(value)) return res.json(value);
        res.end(value as any);
        return res;
      },
      write(chunk: unknown) {
        if (chunk !== undefined && chunk !== null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        return true;
      },
      end(chunk?: unknown) {
        if (settled) return res;
        res.write(chunk);
        settled = true;
        res.headersSent = true;
        const body = method === 'HEAD' || [204, 304].includes(res.statusCode) ? null : Buffer.concat(chunks);
        resolveResponse(new Response(body, { status: res.statusCode, headers: responseHeaders }));
        return res;
      },
    };

    Promise.resolve(handlers[resolved.target](req, res)).then(
      () => {
        if (!settled) res.end();
      },
      (error) => {
        console.error('[Netlify API adapter] Handler failed:', error);
        if (settled) return;
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'The newsroom API request failed.' }));
      },
    );
  });
};

export const config: Config = {
  path: [
    '/api/*',
    '/sitemap.xml',
    '/category-sitemap.xml',
    '/page-sitemap.xml',
    '/post-sitemap.xml',
    '/news-sitemap.xml',
    '/rss.xml',
    '/robots.txt',
  ],
};
