// Cloudflare Worker entry point for every request that is not a static file.
//
// The site was written for Vercel: its API and server-rendered pages live in
// /api as Node-style (req, res) handlers, and vercel.json holds the routing.
// This Worker keeps both as they are. It starts a Node HTTP server inside the
// Worker (Cloudflare's node:http support), applies the redirects and rewrites
// from vercel.json, and calls the matching handler with real Node request and
// response objects, the same way Vercel does.
//
// Static files in dist/ (/assets/*, icons, the app shell) are served by
// Cloudflare's static assets layer before this Worker runs, at no cost and
// without counting towards the Worker request quota.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { handleAsNodeRequest } from 'cloudflare:node';
import vercelConfig from '../vercel.json';

import authLogin from '../api/auth-login';
import authLogout from '../api/auth-logout';
import authSession from '../api/auth-session';
import directCrawler from '../api/direct-crawler';
import directData from '../api/direct-data';
import directHealth from '../api/direct-health';
import directSeo from '../api/direct-seo';
import directSourceTest from '../api/direct-source-test';
import indexingPublish from '../api/indexing-publish';
import testIndexing from '../api/test-indexing';
import apiIndex from '../api/index';

type Handler = (req: any, res: any) => unknown;

interface Env {
  ASSETS: { fetch: (input: Request | string | URL, init?: RequestInit) => Promise<Response> };
  [key: string]: unknown;
}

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

// ---------------------------------------------------------------------------
// vercel.json routing
// ---------------------------------------------------------------------------

type Rule = { source: string; destination: string; permanent?: boolean };
type Compiled = Rule & { regex: RegExp; names: string[] };

function compile(rule: Rule): Compiled {
  const names: string[] = [];
  const pattern = rule.source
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
    .join('/')
    // "/:path*" must also match "/" and "/en" must match "/en/".
    .replace(/\/\(\.\*\)$/, '(?:/(.*))?');
  return { ...rule, names, regex: new RegExp(`^${pattern}/?$`) };
}

const config = vercelConfig as { redirects?: Rule[]; rewrites?: Rule[] };
const redirects = (config.redirects || []).map(compile);
const rewrites = (config.rewrites || []).map(compile);

function fill(rule: Compiled, match: RegExpMatchArray): string {
  let destination = rule.destination;
  // Longest names first so ":path" never clobbers part of ":pathname".
  const ordered = rule.names.map((name, index) => ({ name, value: match[index + 1] ?? '' }));
  ordered.sort((a, b) => b.name.length - a.name.length);
  for (const { name, value } of ordered) {
    destination = destination.split(`:${name}*`).join(value).split(`:${name}`).join(value);
  }
  return destination.replace(/\/{2,}/g, '/');
}

function resolveRewrite(pathname: string): { target: string; query: URLSearchParams } | null {
  if (handlers[pathname]) return { target: pathname, query: new URLSearchParams() };
  for (const rule of rewrites) {
    const match = pathname.match(rule.regex);
    if (!match) continue;
    const [target, search = ''] = fill(rule, match).split('?');
    if (handlers[target]) return { target, query: new URLSearchParams(search) };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Node request handling
// ---------------------------------------------------------------------------

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  if (res.headersSent) return void res.end();
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function dispatch(req: IncomingMessage, res: ServerResponse) {
  const incoming = new URL(req.url || '/', 'http://localhost');
  const method = String(req.method || 'GET').toUpperCase();

  for (const rule of redirects) {
    const match = incoming.pathname.match(rule.regex);
    if (!match) continue;
    res.statusCode = rule.permanent === false ? 307 : 308;
    res.setHeader('Location', fill(rule, match) + incoming.search);
    return void res.end();
  }

  const resolved = resolveRewrite(incoming.pathname);
  if (!resolved) return sendJson(res, 404, { error: 'Not found.' });

  // Like Vercel: the handler sees the original path, with the rewrite's query
  // parameters merged into the original ones.
  const query = new URLSearchParams(incoming.search);
  resolved.query.forEach((value, key) => query.set(key, value));
  const search = query.toString();
  const request = req as any;
  request.url = incoming.pathname + (search ? `?${search}` : '');
  request.query = Object.fromEntries(query.entries());

  // Vercel parses the body before the handler runs; the handlers rely on it.
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await readBody(req);
    if (raw) {
      const type = String(req.headers['content-type'] || '');
      let body: unknown = raw;
      if (type.includes('application/json')) {
        try {
          body = JSON.parse(raw);
        } catch {
          return sendJson(res, 400, { error: 'Invalid JSON body.' });
        }
      }
      request.body = body;
      request._body = true; // tells Express's body parser the body is already read
    }
  }

  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);

  try {
    await handlers[resolved.target](request, res);
  } catch (error) {
    console.error('[cloudflare] handler failed:', resolved.target, error);
    sendJson(res, 500, { error: 'The newsroom request failed.' });
  }
}

const PORT = 8080;
createServer((req, res) => {
  dispatch(req, res).catch((error) => {
    console.error('[cloudflare] dispatch failed:', error);
    sendJson(res, 500, { error: 'The newsroom request failed.' });
  });
}).listen(PORT);

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

let shellPromise: Promise<string> | null = null;

async function handleRequest(request: Request, env: Env): Promise<Response> {
  // Project variables and secrets arrive as bindings; the handlers read process.env.
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') process.env[key] = value;
  }
  // The handlers check VERCEL to mark cookies Secure and to skip the in-process
  // schedulers meant for a long-running local server. (NODE_ENV is fixed to
  // "production" at build time by Wrangler.)
  process.env.VERCEL ||= '1';

  // api/direct-seo.ts renders every page into the built app shell. There is no
  // file system here, so hand it the shell from the static assets instead.
  (globalThis as any).__NEWSDISCOVER_LOAD_SHELL__ = () => {
    shellPromise ||= env.ASSETS.fetch(new URL('/app-shell.html', request.url)).then((response) => {
      if (!response.ok) {
        shellPromise = null;
        throw new Error(`Unable to load the application shell (HTTP ${response.status}).`);
      }
      return response.text();
    });
    return shellPromise;
  };

  return handleAsNodeRequest(PORT, request);
}

export default {
  fetch: handleRequest,
};
