import crypto from 'crypto';
import Parser from 'rss-parser';
import { createClient } from '@libsql/client';
import { toEmbedUrl } from '../src/shared/articleBody.js';

export const maxDuration = 60;
const COOKIE = 'world_news_admin_session';
const HOUR_MS = 60 * 60 * 1000;
const MINIMUM_LOOKBACK_MS = HOUR_MS;
const MAX_RECOVERY_LOOKBACK_MS = 12 * HOUR_MS;
const SCHEDULE_GUARD_MS = 50 * 60 * 1000;

function buildPublishedArticleUrls(article: any): string[] {
  if (!article || article.status !== 'published') return [];
  const origin = String(process.env.APP_URL || 'https://www.newsdiscover.org').trim().replace(/\/$/, '');
  const category = encodeURIComponent(String(article.category || 'world'));
  const urls: string[] = [];

  for (const [language, translation] of Object.entries(article.translations || {})) {
    const value: any = translation;
    const slug = String(value?.slug || '').trim();
    if (!slug) continue;
    if (value?.translationStatus && value.translationStatus !== 'complete') continue;

    const path =
      language === 'en'
        ? '/news/' + category + '/' + encodeURIComponent(slug)
        : '/' + encodeURIComponent(language) + '/news/' + category + '/' + encodeURIComponent(slug);
    urls.push(origin + path);
  }

  return [...new Set(urls)];
}

async function submitUrlsForIndexingSafely(urls: string[]) {
  if (!urls.length) return null;

  const signingSecret = String(process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || '');
  if (!signingSecret) {
    console.warn('[crawler-indexing] skipped: admin signing secret is not configured.');
    return null;
  }

  const origin = String(process.env.APP_URL || 'https://www.newsdiscover.org').trim().replace(/\/$/, '');
  const body = JSON.stringify({ urls: [...new Set(urls)] });
  const signature = crypto.createHmac('sha256', signingSecret).update(body).digest('hex');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(origin + '/api/indexing-publish', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-NewsDiscover-Indexing-Signature': signature,
      },
      body,
      signal: controller.signal,
    });
    const payload: any = await response.json().catch(() => null);
    if (!response.ok) {
      console.warn('[crawler-indexing] HTTP ' + response.status, payload);
    }
    return payload;
  } catch (indexError: any) {
    console.warn('[crawler-indexing]', indexError?.message || indexError);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function clean(value: string | undefined): string {
  return String(value || '').trim().replace(/^['"]+|['"]+$/g, '');
}

function json(res: any, status: number, value: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.end(JSON.stringify(value));
}

function cookieMap(header = ''): Record<string, string> {
  return Object.fromEntries(
    header.split(';').map((v) => v.trim()).filter(Boolean).map((v) => {
      const i = v.indexOf('=');
      return i >= 0
        ? [decodeURIComponent(v.slice(0, i)), decodeURIComponent(v.slice(i + 1))]
        : [v, ''];
    })
  );
}

function isAdmin(req: any): boolean {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD || '';
  const token = cookieMap(req.headers?.cookie || '')[COOKIE];
  if (!secret || !token) return false;
  const [expiresRaw, signature] = token.split('.');
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || expires <= Date.now() || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(expiresRaw).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

let githubJwksCache: { expiresAt: number; keys: any[] } = {
  expiresAt: 0,
  keys: [],
};

function decodeJwtPart(value: string): any {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

async function verifyGitHubSchedulerOidc(req: any): Promise<boolean> {
  const marker = String(req.headers?.['x-newsdiscover-scheduler'] || '');
  if (marker !== 'github-actions') return false;

  const authorization = String(req.headers?.authorization || '');
  if (!authorization.startsWith('Bearer ')) return false;
  const token = authorization.slice(7).trim();

  const parts = token.split('.');
  if (parts.length !== 3) return false;

  try {
    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);
    const now = Math.floor(Date.now() / 1000);

    if (header.alg !== 'RS256' || !header.kid) return false;
    if (claims.iss !== 'https://token.actions.githubusercontent.com') return false;

    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audience.includes('newsdiscover.org')) return false;

    if (claims.repository !== 'AliNSheikh/worldnews') return false;
    if (claims.ref !== 'refs/heads/main') return false;
    if (!['schedule', 'workflow_dispatch'].includes(String(claims.event_name || ''))) return false;

    const expectedWorkflowRef =
      'AliNSheikh/worldnews/.github/workflows/hourly-crawler.yml@refs/heads/main';
    if (claims.workflow_ref !== expectedWorkflowRef) return false;

    if (typeof claims.exp !== 'number' || claims.exp <= now) return false;
    if (typeof claims.nbf === 'number' && claims.nbf > now + 30) return false;

    if (githubJwksCache.expiresAt <= Date.now() || !githubJwksCache.keys.length) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      try {
        const response = await fetch(
          'https://token.actions.githubusercontent.com/.well-known/jwks',
          {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
          }
        );
        if (!response.ok) return false;
        const jwks: any = await response.json();
        githubJwksCache = {
          expiresAt: Date.now() + 60 * 60 * 1000,
          keys: Array.isArray(jwks.keys) ? jwks.keys : [],
        };
      } finally {
        clearTimeout(timer);
      }
    }

    const jwk = githubJwksCache.keys.find((key: any) => key.kid === header.kid);
    if (!jwk) return false;

    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return crypto.verify(
      'RSA-SHA256',
      Buffer.from(parts[0] + '.' + parts[1]),
      publicKey,
      Buffer.from(parts[2], 'base64url')
    );
  } catch {
    return false;
  }
}

async function isCron(req: any): Promise<boolean> {
  const secret = String(process.env.CRON_SECRET || '');
  if (secret && req.headers?.authorization === 'Bearer ' + secret) return true;
  return verifyGitHubSchedulerOidc(req);
}

function connection() {
  const url = clean(process.env.TURSO_DATABASE_URL);
  const authToken = clean(process.env.TURSO_AUTH_TOKEN || process.env.TURSO_DATABASE_AUTH_TOKEN);
  if (!url || !authToken) throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required.');
  return createClient({ url, authToken });
}

function parsePayload(value: unknown): any {
  if (value && typeof value === 'object') return value;
  return JSON.parse(String(value || '{}'));
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
    rsquo: "'",
    lsquo: "'",
    rdquo: '"',
    ldquo: '"',
    ndash: '-',
    mdash: '—',
    hellip: '…',
  };

  return String(value || '')
    .replace(/&#(x?[0-9a-f]+);?/gi, (_match, code) => {
      const base = String(code).toLowerCase().startsWith('x') ? 16 : 10;
      const numeric = parseInt(base === 16 ? String(code).slice(1) : String(code), base);
      return Number.isFinite(numeric) ? String.fromCodePoint(numeric) : _match;
    })
    .replace(/&([a-z]+);/gi, (match, name) => named[String(name).toLowerCase()] ?? match);
}

function normalizeExtractedText(value: string): string {
  return decodeHtmlEntities(value)
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+'\s*(s|d|m|t|re|ve|ll)\b/gi, "'$1")
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([([{])\s+/g, '$1')
    .replace(/\s+([)\]}])/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function stripHtml(value: string): string {
  const withBlockSpacing = String(value || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/?(?:article|aside|blockquote|br|div|figcaption|figure|footer|h[1-6]|header|li|main|nav|p|section|table|td|th|tr|ul|ol)\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '');
  return normalizeExtractedText(withBlockSpacing);
}

function parseTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(tag))) {
    attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function extractMetaContent(html: string, names: string[]): string {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const attrs = parseTagAttributes(tag);
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (wanted.has(key) && attrs.content) return normalizeExtractedText(attrs.content);
  }
  return '';
}

function absoluteUrl(candidate: string, pageUrl: string): string {
  const raw = decodeHtmlEntities(String(candidate || '').trim());
  if (!raw || /^(?:data|blob|javascript):/i.test(raw)) return '';
  try {
    return new URL(raw, pageUrl).toString();
  } catch {
    return '';
  }
}

function imageKey(value: string): string {
  try {
    const url = new URL(value);
    url.hash = '';
    ['w', 'width', 'h', 'height', 'q', 'quality', 'fit', 'crop', 'format', 'fm']
      .forEach((key) => url.searchParams.delete(key));
    return url.toString();
  } catch {
    return value;
  }
}

function addImage(
  assets: Array<{ url: string; alt?: string; caption?: string; source?: string }>,
  seen: Set<string>,
  rawUrl: string,
  pageUrl: string,
  details: { alt?: string; caption?: string; source?: string } = {}
) {
  const url = absoluteUrl(rawUrl, pageUrl);
  if (!url || !/^https?:\/\//i.test(url)) return;
  // Skip logos, icons, avatars, tracking pixels and vector UI assets.
  if (/\.svg(\?|$)|\/(?:logo|logos|icons?|sprites?|avatars?|badges?)\/|[-_/](?:logo|icon|sprite|avatar|placeholder|pixel|spacer|blank)[-_.]|gravatar\.com|doubleclick|\/ads?\//i.test(url)) return;
  const key = imageKey(url);
  if (seen.has(key)) return;
  seen.add(key);
  assets.push({
    url,
    alt: normalizeExtractedText(details.alt || ''),
    caption: normalizeExtractedText(details.caption || ''),
    source: details.source || 'source-page',
  });
}

function extractJsonLd(html: string): any[] {
  const blocks = html.match(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  const values: any[] = [];
  for (const block of blocks) {
    const raw = block.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
    try {
      const parsed = JSON.parse(raw);
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length) {
        const item = queue.shift();
        if (!item || typeof item !== 'object') continue;
        values.push(item);
        if (Array.isArray(item['@graph'])) queue.push(...item['@graph']);
      }
    } catch {}
  }
  return values;
}

function extractJsonLdImageValues(value: any): string[] {
  if (!value) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(extractJsonLdImageValues);
  if (typeof value === 'object') {
    return [value.url, value.contentUrl, value.thumbnailUrl]
      .filter(Boolean)
      .flatMap(extractJsonLdImageValues);
  }
  return [];
}

function extractPageImages(html: string, pageUrl: string, jsonLd: any[], articleHtml = '') {
  const assets: Array<{ url: string; alt?: string; caption?: string; source?: string }> = [];
  const seen = new Set<string>();

  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    const attrs = parseTagAttributes(tag);
    const key = String(attrs.property || attrs.name || attrs.itemprop || '').toLowerCase();
    if (['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image'].includes(key)) {
      addImage(assets, seen, attrs.content || '', pageUrl, { source: 'metadata' });
    }
  }

  for (const item of jsonLd) {
    for (const candidate of extractJsonLdImageValues(item.image || item.thumbnailUrl)) {
      addImage(assets, seen, candidate, pageUrl, {
        alt: item.headline || item.name || '',
        source: 'structured-data',
      });
    }
  }

  const imageScope = articleHtml || html;
  const imageTags = imageScope.match(/<img\b[^>]*>/gi) || [];
  for (const tag of imageTags) {
    const attrs = parseTagAttributes(tag);
    const width = Number(attrs.width || 0);
    const height = Number(attrs.height || 0);
    if ((width && width < 160) || (height && height < 120)) continue;

    const candidates = [
      attrs.src,
      attrs['data-src'],
      attrs['data-lazy-src'],
      attrs['data-original'],
    ].filter(Boolean) as string[];

    const srcset = attrs.srcset || attrs['data-srcset'] || '';
    if (srcset) {
      const largest = srcset
        .split(',')
        .map((part) => part.trim().split(/\s+/))
        .filter((part) => part[0])
        .sort((a, b) => {
          const aw = Number(String(a[1] || '').replace(/\D/g, '')) || 0;
          const bw = Number(String(b[1] || '').replace(/\D/g, '')) || 0;
          return bw - aw;
        })[0]?.[0];
      if (largest) candidates.unshift(largest);
    }

    for (const candidate of candidates) {
      addImage(assets, seen, candidate, pageUrl, {
        alt: attrs.alt || attrs.title || '',
        source: 'article-body',
      });
      break;
    }
  }

  return assets.slice(0, 24);
}

function collectMediaUrls(value: any): string[] {
  if (!value) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectMediaUrls);
  if (typeof value === 'object') {
    const direct = value.url || value.contentUrl || value?.$?.url;
    const nested = Object.values(value).flatMap(collectMediaUrls);
    return [...(direct ? [String(direct)] : []), ...nested];
  }
  return [];
}

function extractFeedImages(item: any, pageUrl: string) {
  const assets: Array<{ url: string; alt?: string; caption?: string; source?: string }> = [];
  const seen = new Set<string>();
  const enclosure = item?.enclosure?.url;
  if (enclosure) addImage(assets, seen, enclosure, pageUrl, { source: 'rss-enclosure' });

  const mediaCandidates = [
    ...collectMediaUrls(item?.['media:content']),
    ...collectMediaUrls(item?.['media:thumbnail']),
    ...collectMediaUrls(item?.media?.content),
    ...collectMediaUrls(item?.media?.thumbnail),
  ];
  mediaCandidates.forEach((candidate) =>
    addImage(assets, seen, candidate, pageUrl, { source: 'rss-media' })
  );

  const html = String(
    item?.['content:encoded'] || item?.content || item?.summary || item?.description || ''
  );
  for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
    const attrs = parseTagAttributes(tag);
    const candidate = attrs.src || attrs['data-src'] || '';
    addImage(assets, seen, candidate, pageUrl, {
      alt: attrs.alt || '',
      source: 'rss-content',
    });
  }

  return assets;
}

function extractFeedDescription(item: any): string {
  const candidates = [
    item?.contentSnippet,
    item?.summary,
    item?.description,
    item?.['dc:description'],
    item?.content,
    item?.['content:encoded'],
  ];
  for (const value of candidates) {
    const cleaned = stripHtml(String(value || ''));
    if (cleaned.length >= 40) return cleaned;
  }
  return '';
}

function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72) || 'article-' + Date.now();
}

function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = '';
    ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','fbclid','gclid']
      .forEach((key) => url.searchParams.delete(key));
    url.searchParams.sort();
    return url.toString().replace(/\/$/, '');
  } catch {
    return String(raw || '').trim().replace(/#.*$/, '').replace(/\/$/, '');
  }
}

function itemDate(item: any): number {
  const value = item.pubDate || item.isoDate || item.published || item.updated || '';
  const ts = new Date(value).getTime();
  return Number.isFinite(ts) ? ts : 0;
}

async function fetchFeed(rssUrl: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch(rssUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NewsDiscover/1.0; +https://www.newsdiscover.org)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Feed returned HTTP ' + response.status);
    const xml = await response.text();
    const parser = new Parser({
      customFields: {
        item: [
          ['content:encoded', 'content:encoded'],
          ['dc:description', 'dc:description'],
          ['media:content', 'media:content', { keepArray: true }],
          ['media:thumbnail', 'media:thumbnail', { keepArray: true }],
        ],
      },
    });
    return await parser.parseString(xml);
  } finally {
    clearTimeout(timer);
  }
}

const BOILERPLATE = /^(advertisement|ad|related|read more|read also|see also|more:|sign up|subscribe|follow us|share this|click here|watch:|listen:|image:|photo:|copyright|©|all rights reserved|this article|we use cookies|newsletter)/i;

/**
 * Pulls the article's own structure (paragraphs, sub-headings, lists, quotes)
 * from the source HTML and returns it as lightweight markdown lines.
 */
function extractStructuredBlocks(articleHtml: string): string[] {
  const cleaned = String(articleHtml || '')
    .replace(/<(script|style|noscript|svg|form|button|nav|aside|footer|figure|figcaption|iframe)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const blocks: string[] = [];
  const seen = new Set<string>();
  const pattern = /<(p|h2|h3|h4|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(cleaned))) {
    const tag = match[1].toLowerCase();
    const text = stripHtml(match[2]).replace(/\s+/g, ' ').trim();
    if (!text || seen.has(text)) continue;
    if (BOILERPLATE.test(text)) continue;
    if (tag === 'p' && text.length < 40) continue;
    if ((tag === 'h2' || tag === 'h3' || tag === 'h4') && (text.length < 6 || text.length > 120)) continue;
    if (tag === 'li' && (text.length < 25 || text.length > 400)) continue;
    seen.add(text);
    if (tag === 'h2') blocks.push('## ' + text);
    else if (tag === 'h3' || tag === 'h4') blocks.push('### ' + text);
    else if (tag === 'li') blocks.push('- ' + text);
    else if (tag === 'blockquote') blocks.push('> ' + text);
    else blocks.push(text);
    if (blocks.length >= 80) break;
  }
  // Drop headings that ended up with no content after them.
  return blocks.filter((block, index) => !block.startsWith('#') || (blocks[index + 1] && !blocks[index + 1].startsWith('#')));
}

function blocksToMarkdown(blocks: string[]): string {
  const lines: string[] = [];
  blocks.forEach((block, index) => {
    const isList = block.startsWith('- ');
    const previousIsList = index > 0 && blocks[index - 1].startsWith('- ');
    if (lines.length && !(isList && previousIsList)) lines.push('');
    lines.push(block);
  });
  return lines.join('\n');
}

function splitParagraphs(text: string, target = 420): string[] {
  const sentences = String(text || '').replace(/\s+/g, ' ').trim().match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g) || [];
  const paragraphs: string[] = [];
  let current = '';
  for (const sentence of sentences.map((item) => item.trim()).filter(Boolean)) {
    if (current && current.length + sentence.length > target) {
      paragraphs.push(current);
      current = sentence;
    } else {
      current = current ? current + ' ' + sentence : sentence;
    }
  }
  if (current) paragraphs.push(current);
  return paragraphs;
}

type ExtractedVideo = { embedUrl: string; pageUrl: string; thumbnail: string };

/** Finds an embeddable video (YouTube, Vimeo, Dailymotion or MP4) in the source page. */
function extractVideo(html: string, articleHtml: string, jsonLd: any[], pageUrl: string): ExtractedVideo | null {
  const candidates: Array<{ url: string; thumbnail?: string }> = [];
  for (const scope of [articleHtml, html]) {
    if (!scope) continue;
    for (const tag of scope.match(/<iframe\b[^>]*>/gi) || []) {
      const attrs = parseTagAttributes(tag);
      const src = absoluteUrl(attrs.src || attrs['data-src'] || attrs['data-lazy-src'] || '', pageUrl);
      if (src) candidates.push({ url: src });
    }
    if (scope === articleHtml) {
      for (const tag of scope.match(/<(?:video|source)\b[^>]*>/gi) || []) {
        const attrs = parseTagAttributes(tag);
        const src = absoluteUrl(attrs.src || '', pageUrl);
        if (src) candidates.push({ url: src, thumbnail: absoluteUrl(attrs.poster || '', pageUrl) });
      }
    }
    if (candidates.some((candidate) => toEmbedUrl(candidate.url))) break;
  }
  for (const item of jsonLd) {
    const types = ([] as string[]).concat(item?.['@type'] || []);
    const videoNodes = types.includes('VideoObject') ? [item] : ([] as any[]).concat(item?.video || []);
    for (const video of videoNodes) {
      const thumb = extractJsonLdImageValues(video?.thumbnailUrl || video?.thumbnail)[0] || '';
      [video?.embedUrl, video?.contentUrl, video?.url].filter(Boolean).forEach((url: string) =>
        candidates.push({ url: absoluteUrl(url, pageUrl), thumbnail: absoluteUrl(thumb, pageUrl) })
      );
    }
  }
  const ogVideo =
    extractMetaContent(html, ['og:video:secure_url']) ||
    extractMetaContent(html, ['og:video:url']) ||
    extractMetaContent(html, ['og:video']) ||
    extractMetaContent(html, ['twitter:player']);
  if (ogVideo) candidates.push({ url: absoluteUrl(ogVideo, pageUrl) });

  for (const candidate of candidates) {
    const embedUrl = toEmbedUrl(candidate.url);
    if (embedUrl) return { embedUrl, pageUrl: candidate.url, thumbnail: candidate.thumbnail || '' };
  }
  return null;
}

const ENGLISH_MARKERS = new Set(['the', 'and', 'of', 'to', 'in', 'is', 'that', 'for', 'on', 'with', 'was', 'said', 'it', 'as', 'by', 'at', 'from', 'has', 'have', 'are', 'be', 'his', 'her', 'their', 'will', 'were', 'this', 'after', 'but', 'not']);

/** Heuristic language check so the English edition only carries English copy. */
function looksEnglish(text: string): boolean {
  const sample = String(text || '').slice(0, 4000);
  if (!sample.trim()) return false;
  const letters = sample.replace(/[^\p{L}]/gu, '');
  if (!letters.length) return false;
  const latin = letters.replace(/[^A-Za-zÀ-ɏ]/g, '').length;
  if (latin / letters.length < 0.85) return false;
  const words = sample.toLowerCase().match(/[a-z']+/g) || [];
  if (words.length < 8) return true;
  const markers = words.filter((word) => ENGLISH_MARKERS.has(word)).length;
  return markers / words.length >= 0.08;
}

function declaredLanguage(html: string): string {
  const htmlLang = html.match(/<html\b[^>]*\blang=["']?([a-zA-Z-]+)/i)?.[1] || '';
  const ogLocale = extractMetaContent(html, ['og:locale']);
  return (htmlLang || ogLocale || '').toLowerCase().replace('_', '-');
}

async function fetchPageMetadata(url: string) {
  const empty = {
    description: '',
    images: [] as Array<{ url: string; alt?: string; caption?: string; source?: string }>,
    articleText: '',
    blocks: [] as string[],
    video: null as ExtractedVideo | null,
    language: '',
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NewsDiscover/1.0; +https://www.newsdiscover.org)',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en;q=1.0',
      },
      signal: controller.signal,
      redirect: 'follow',
    });

    if (!response.ok) return empty;

    const html = (await response.text()).slice(0, 1_500_000);
    const jsonLd = extractJsonLd(html);

    const structuredDescription = jsonLd
      .map((item) => normalizeExtractedText(String(item.description || item.abstract || '')))
      .find((value) => value.length >= 40) || '';

    const description =
      extractMetaContent(html, ['og:description']) ||
      extractMetaContent(html, ['twitter:description']) ||
      extractMetaContent(html, ['description']) ||
      extractMetaContent(html, ['dc.description']) ||
      structuredDescription;

    const structuredBody = jsonLd
      .map((item) => stripHtml(String(item.articleBody || item.text || '')))
      .find((value) => value.length >= 100) || '';

    const articleBlock =
      html.match(/<(?:main|section|div)\b[^>]*(?:itemprop=["']articleBody["']|class=["'][^"']*(?:article-body|article__body|story-body|post-content|entry-content|article-content|body-text|story-content)[^"']*["'])[^>]*>([\s\S]*?)<\/(?:main|section)>/i)?.[1] ||
      html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
      html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
      '';

    let blocks = extractStructuredBlocks(articleBlock);
    const blockText = blocks.join(' ');
    // JSON-LD articleBody is usually the cleanest full text; use it when the HTML extraction is thin.
    if (structuredBody.length > blockText.length * 1.3) blocks = splitParagraphs(structuredBody);
    if (!blocks.length) blocks = splitParagraphs(stripHtml(articleBlock).slice(0, 16000));

    const articleText = normalizeExtractedText(
      (blocks.map((block) => block.replace(/^(#{2,3}|>|-)\s+/, '')).join('\n\n') || structuredBody || stripHtml(html)).slice(0, 16000)
    );

    const resolvedDescription = normalizeExtractedText(description || articleText.slice(0, 450));

    return {
      description: resolvedDescription,
      images: extractPageImages(html, url, jsonLd, articleBlock),
      articleText,
      blocks,
      video: extractVideo(html, articleBlock, jsonLd, url),
      language: declaredLanguage(html),
    };
  } catch {
    return empty;
  } finally {
    clearTimeout(timer);
  }
}

const SEO_STOPWORDS = new Set('a an and are as at be been but by for from has have he her his in into is it its of on or over says said she that the their them they this to was were will with after before about amid new more than up down out who what when where why how not no amid could would should may might also just over under'.split(' '));

/** Trims to a limit on a word boundary (no cut-off words in titles or snippets). */
function trimToWords(value: string, max: number, ellipsis = true): string {
  const text = normalizeExtractedText(value).replace(/\s+/g, ' ');
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[,;:\-–—\s]+$/, '') + (ellipsis ? '…' : '');
}

/** Short, keyword-led slug without filler words, e.g. "fed-holds-rates-steady-inflation". */
function seoSlug(value: string): string {
  const words = slugify(value).split('-').filter(Boolean);
  const meaningful = words.filter((word) => !SEO_STOPWORDS.has(word));
  const chosen = (meaningful.length >= 3 ? meaningful : words).slice(0, 8);
  return chosen.join('-').slice(0, 70).replace(/-+$/, '') || slugify(value);
}

function keywordsFrom(title: string, body: string): string[] {
  const counts = new Map<string, number>();
  const titleWords = new Set(
    title.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !SEO_STOPWORDS.has(w))
  );
  body.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
    .filter((w) => w.length > 3 && !SEO_STOPWORDS.has(w))
    .forEach((w) => counts.set(w, (counts.get(w) || 0) + 1));
  const ranked = [...counts.entries()]
    .map(([word, count]) => [word, count + (titleWords.has(word) ? 5 : 0)] as const)
    .sort((a, b) => b[1] - a[1])
    .map(([word]) => word);
  return [...new Set([...titleWords, ...ranked])].slice(0, 8);
}

function fallbackEditorial(title: string, description: string, body: string, blocks: string[] = []) {
  const cleanTitle = normalizeExtractedText(title);
  const summary = trimToWords(description || body || cleanTitle, 320);
  const paragraphs = blocks.length ? blocks : splitParagraphs(body || description || cleanTitle);
  const structuredBody = normalizeExtractedText(blocksToMarkdown(paragraphs).slice(0, 12000));
  const keywords = keywordsFrom(cleanTitle, body);
  return {
    title: cleanTitle,
    slug: seoSlug(cleanTitle),
    executiveSummary: summary,
    structuredBody,
    seoTitle: trimToWords(cleanTitle, 60, false),
    metaDescription: trimToWords(description || body || cleanTitle, 155),
    keywords,
    tags: keywords.slice(0, 5),
    imageAlt: cleanTitle,
    faq: [] as Array<{ question: string; answer: string }>,
    entities: [] as string[],
  };
}

async function generateEditorial(
  title: string,
  description: string,
  body: string,
  sourceName: string,
  category: string,
  blocks: string[] = []
) {
  const fallback = fallbackEditorial(title, description, body, blocks);
  const apiKey = clean(process.env.GEMINI_API_KEY);
  if (!apiKey) return fallback;

  const model = clean(process.env.GEMINI_MODEL) || 'gemini-2.5-flash';
  const prompt = [
    'You are a senior English-language news editor and SEO specialist for an international news site.',
    'Write ONLY in English. If the source is in another language, translate faithfully into English.',
    'Use ONLY facts in the supplied source material. Never invent facts, quotations, numbers, dates, names or reactions.',
    'Return a single JSON object with these keys:',
    '- title: a clear, specific headline (55-75 characters) that preserves the exact event and puts the main entity first. No clickbait, no ALL CAPS.',
    '- slug: 3-7 lowercase words joined by hyphens, keyword-first, no stop words or dates.',
    '- seoTitle: at most 60 characters, primary keyword near the start.',
    '- metaDescription: 140-155 characters, a complete sentence summarising who/what/where, ending with a period.',
    '- executiveSummary: 1-2 sentence standfirst (max 300 characters) answering the key question of the story.',
    '- structuredBody: the full article as markdown, 350-900 words where the source supports it. Lead paragraph first (who, what, when, where). Short paragraphs of 2-4 sentences separated by blank lines. Add 2-4 descriptive "## " subheadings that contain relevant keywords. Use "- " bullet lists for key facts where useful and "> " for direct quotes that appear in the source. Do not repeat the headline. Do not add a conclusion that speculates.',
    '- keywords: 5-8 search phrases readers would use (entities, places, topic).',
    '- tags: 3-6 short topic tags.',
    '- imageAlt: a literal description of what the lead image most likely shows, max 120 characters.',
    '- faq: 0-3 objects {question, answer} answerable strictly from the source; return [] if not possible.',
    '- entities: people, organisations and places mentioned.',
    'Source: ' + sourceName,
    'Section: ' + category,
    'Original headline: ' + title,
    'Source description: ' + description,
    'Source article (structured):\n' + (blocks.length ? blocksToMarkdown(blocks) : body).slice(0, 12000),
  ].join('\n\n');

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(model) +
        ':generateContent?key=' +
        encodeURIComponent(apiKey),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (!response.ok) return fallback;
    const payload: any = await response.json();
    const raw = payload?.candidates?.[0]?.content?.parts?.map((part: any) => part?.text || '').join('') || '';
    const parsed = JSON.parse(raw.replace(/^\s*```json\s*|\s*```\s*$/g, '').trim());
    const generatedBody = String(parsed.structuredBody || '').trim();
    // Keep the AI copy only if it is English and at least as substantial as the extracted text.
    const bodyOk = generatedBody.length >= Math.min(600, fallback.structuredBody.length * 0.6) && looksEnglish(generatedBody);
    const generatedTitle = normalizeExtractedText(String(parsed.title || ''));
    return {
      title: generatedTitle && looksEnglish(generatedTitle) ? generatedTitle : fallback.title,
      slug: seoSlug(String(parsed.slug || parsed.title || fallback.slug)),
      executiveSummary: trimToWords(String(parsed.executiveSummary || fallback.executiveSummary), 320),
      structuredBody: bodyOk
        ? generatedBody.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n')
        : fallback.structuredBody,
      seoTitle: trimToWords(String(parsed.seoTitle || parsed.title || fallback.seoTitle), 60, false),
      metaDescription: trimToWords(String(parsed.metaDescription || fallback.metaDescription), 160),
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String).filter(Boolean).slice(0, 10) : fallback.keywords,
      tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).filter(Boolean).slice(0, 8) : fallback.tags,
      imageAlt: trimToWords(String(parsed.imageAlt || parsed.title || fallback.imageAlt), 125),
      faq: Array.isArray(parsed.faq)
        ? parsed.faq
            .filter((item: any) => item?.question && item?.answer)
            .map((item: any) => ({ question: String(item.question), answer: String(item.answer) }))
            .slice(0, 3)
        : [],
      entities: Array.isArray(parsed.entities) ? parsed.entities.map(String).slice(0, 20) : [],
    };
  } catch {
    return fallback;
  }
}

/** Ensures every published slug is unique so URLs never collide. */
async function uniqueSlug(db: ReturnType<typeof createClient>, slug: string, id: string): Promise<string> {
  const existing = await db.execute({
    sql: "SELECT 1 FROM newsroom_articles WHERE json_extract(payload, '$.translations.en.slug') = ? LIMIT 1",
    args: [slug],
  });
  if (!existing.rows.length) return slug;
  return (slug.slice(0, 62) + '-' + id.slice(-6)).toLowerCase();
}

async function latestAutomatedRunAt(db: ReturnType<typeof createClient>): Promise<number | null> {
  const result = await db.execute('SELECT payload FROM newsroom_logs ORDER BY id DESC LIMIT 100');
  const timestamps = result.rows
    .map((row: any) => {
      try {
        return parsePayload(row.payload);
      } catch {
        return null;
      }
    })
    .filter((log: any) => log?.source === 'Hourly Automated AI Wire Retrieval Engine')
    .map((log: any) => new Date(log.completedAt || log.startedAt || 0).getTime())
    .filter((timestamp: number) => Number.isFinite(timestamp) && timestamp > 0);

  return timestamps.length ? Math.max(...timestamps) : null;
}

async function scheduledRunDecision(db: ReturnType<typeof createClient>) {
  const lastRunAt = await latestAutomatedRunAt(db);
  if (!lastRunAt) return { shouldRun: true, lastRunAt: null, elapsedMs: null };

  const elapsedMs = Date.now() - lastRunAt;
  return {
    shouldRun: elapsedMs >= SCHEDULE_GUARD_MS,
    lastRunAt,
    elapsedMs,
  };
}

async function recoveryLookbackMs(db: ReturnType<typeof createClient>, scheduled: boolean) {
  if (!scheduled) return MINIMUM_LOOKBACK_MS;
  const lastRunAt = await latestAutomatedRunAt(db);
  if (!lastRunAt) return 2 * HOUR_MS;
  const elapsed = Math.max(0, Date.now() - lastRunAt);
  return Math.min(
    MAX_RECOVERY_LOOKBACK_MS,
    Math.max(MINIMUM_LOOKBACK_MS, elapsed + 15 * 60 * 1000)
  );
}

async function runCycle(db: ReturnType<typeof createClient>, sourceId?: string, scheduled = false) {
  const startedAt = new Date().toISOString();
  const settingsResult = await db.execute("SELECT payload FROM newsroom_settings WHERE id = 'default' LIMIT 1");
  const settings = settingsResult.rows.length ? parsePayload(settingsResult.rows[0].payload) : {};
  const perSourceLimit = Math.max(1, Math.min(20, Number(settings.articlesPerSourcePerHour || 3)));
  const lookbackMs = await recoveryLookbackMs(db, scheduled);
  const recoveryHours = Math.max(1, Math.ceil(lookbackMs / HOUR_MS));
  const effectivePerSourceLimit = Math.min(40, perSourceLimit * recoveryHours);

  const sourceResult = sourceId
    ? await db.execute({ sql: 'SELECT payload FROM newsroom_sources WHERE id = ? LIMIT 1', args: [sourceId] })
    : await db.execute('SELECT payload FROM newsroom_sources');
  const sources = sourceResult.rows
    .map((row: any) => parsePayload(row.payload))
    .filter((source: any) => sourceId ? true : source.isActive !== false)
    .filter((source: any) => /^https?:\/\//i.test(String(source.rssUrl || '')));

  const existingResult = await db.execute('SELECT original_url FROM newsroom_articles WHERE original_url IS NOT NULL');
  const existing = new Set(existingResult.rows.map((row: any) => normalizeUrl(String(row.original_url || ''))));

  const diagnostics: any[] = [];
  const candidates: any[] = [];

  await Promise.all(
    sources.map(async (source: any) => {
      const diagnostic = {
        sourceId: source.id,
        sourceName: source.name,
        feedUrl: source.rssUrl,
        fetchedItems: 0,
        candidates: 0,
        imported: 0,
        error: null as string | null,
      };
      diagnostics.push(diagnostic);
      try {
        const feed = await fetchFeed(source.rssUrl);
        const feedLanguage = String((feed as any).language || '').toLowerCase();
        if (feedLanguage && !feedLanguage.startsWith('en')) {
          diagnostic.error = 'Feed language is "' + feedLanguage + '"; only English feeds are imported.';
          return;
        }
        const items = Array.isArray(feed.items) ? feed.items : [];
        diagnostic.fetchedItems = items.length;
        const fresh = items
          .filter((item: any) => {
            const ts = itemDate(item);
            if (!ts) return false;
            const age = Date.now() - ts;
            const link = String(item.link || '').trim();
            return age >= 0 && age <= lookbackMs && /^https?:\/\//i.test(link) && !existing.has(normalizeUrl(link));
          })
          .sort((a: any, b: any) => itemDate(b) - itemDate(a))
          .slice(0, effectivePerSourceLimit);
        diagnostic.candidates = fresh.length;
        fresh.forEach((item: any) => candidates.push({ source, item, diagnostic }));
      } catch (error: any) {
        diagnostic.error = error?.message || String(error);
      }
    })
  );

  candidates.sort((a, b) => itemDate(b.item) - itemDate(a.item));

  let imported = 0;
  let published = 0;
  let review = 0;
  let skippedNonEnglish = 0;
  const publishedUrls: string[] = [];
  // Stop starting new imports well before the 60s function limit.
  const deadline = Date.now() + 42_000;
  const sourceCounts = new Map<string, number>();

  const processCandidate = async (candidate: any) => {
    const { source, item, diagnostic } = candidate;
    const originalUrl = String(item.link || '').trim();
    const normalized = normalizeUrl(originalUrl);
    if (!originalUrl || existing.has(normalized)) return;
    existing.add(normalized);

    try {
      const page = await fetchPageMetadata(originalUrl);
      const feedDescription = extractFeedDescription(item);
      const rawTitle = normalizeExtractedText(String(item.title || '').trim());
      const description = normalizeExtractedText(page.description || feedDescription || rawTitle);
      const sourceText = normalizeExtractedText(page.articleText || feedDescription || description);

      // English edition only: skip pages declared or detected as another language.
      const declared = page.language;
      if ((declared && !declared.startsWith('en')) || !looksEnglish(rawTitle + ' ' + sourceText.slice(0, 2000))) {
        skippedNonEnglish += 1;
        diagnostic.error = diagnostic.error || 'Skipped non-English item(s).';
        return;
      }

      if (sourceText.length < 80) {
        diagnostic.error = diagnostic.error || 'Skipped because less than 80 characters of verifiable source text were available.';
        return;
      }

      const blocks = page.blocks && page.blocks.length ? page.blocks : splitParagraphs(sourceText);
      const editorial = await generateEditorial(
        rawTitle,
        description,
        sourceText,
        String(source.name || 'News Source'),
        String(source.category || 'world'),
        blocks
      );

      const now = new Date().toISOString();
      const pubRaw = item.pubDate || item.isoDate || item.published || item.updated || now;
      const publishedAt = Number.isFinite(new Date(pubRaw).getTime()) ? new Date(pubRaw).toISOString() : now;
      const pageImages = Array.isArray(page.images) ? page.images : [];
      const feedImages = extractFeedImages(item, originalUrl);
      const mergedImages: Array<{ url: string; alt?: string; caption?: string; source?: string }> = [];
      const imageSeen = new Set<string>();
      [...pageImages, ...feedImages].forEach((asset) => {
        if (!asset?.url) return;
        const key = imageKey(asset.url);
        if (imageSeen.has(key)) return;
        imageSeen.add(key);
        mergedImages.push({ ...asset, alt: asset.alt || editorial.imageAlt });
      });
      const image = mergedImages[0]?.url || page.video?.thumbnail || '';
      const id = 'wire-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
      const slug = await uniqueSlug(db, editorial.slug, id);
      const bodyWords = editorial.structuredBody.split(/\s+/).filter(Boolean).length;
      // Very short items stay readable on-site but are kept out of search indexes (thin content).
      const thin = bodyWords < 120;
      const video = page.video;
      const article = {
        id,
        category: String(source.category || 'world'),
        editorialType: 'staff',
        originalSource: String(source.name || 'News Source'),
        originalUrl,
        originalDescription: description,
        sourceLanguage: 'en',
        officialImageUrl: image || undefined,
        image,
        images: mergedImages.slice(0, 12),
        imageCredit: image ? String(source.name || 'Upstream editorial image') : 'News Discover',
        imageProvenance: image ? 'Extracted from source/feed metadata' : 'No source image available',
        imageLicense: image ? 'Upstream editorial media; verify publishing rights before monetized use' : 'Not applicable',
        status: 'published',
        isBreaking: false,
        isPinned: false,
        priority: 5,
        views: 0,
        shares: 0,
        publishedAt,
        updatedAt: now,
        byline: 'News Discover International Desk',
        seoNoIndex: thin || undefined,
        translations: {
          en: {
            language: 'en',
            title: editorial.title,
            slug,
            executiveSummary: editorial.executiveSummary,
            structuredBody: editorial.structuredBody,
            seoTitle: editorial.seoTitle,
            metaDescription: editorial.metaDescription,
            keywords: editorial.keywords,
            tags: editorial.tags,
            imageAlt: editorial.imageAlt,
            faq: editorial.faq,
            translationStatus: 'complete',
            entities: editorial.entities,
          },
        },
        hasVideo: Boolean(video),
        videoIframeUrl: video?.embedUrl || undefined,
        videoUrl: video?.pageUrl || undefined,
        videoThumbnail: video?.thumbnail || undefined,
      };

      await db.execute({
        sql: 'INSERT INTO newsroom_articles (id, original_url, category, status, published_at, updated_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [id, originalUrl, article.category, article.status, publishedAt, now, JSON.stringify(article)],
      });
      if (!thin) publishedUrls.push(...buildPublishedArticleUrls(article));
      imported += 1;
      published += 1;
      diagnostic.imported += 1;
      sourceCounts.set(source.id, (sourceCounts.get(source.id) || 0) + 1);
    } catch (error: any) {
      diagnostic.error = error?.message || String(error);
    }
  };

  // Small worker pool: a few pages fetched in parallel, within the time budget.
  const queue = [...candidates];
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length && Date.now() < deadline) {
      await processCandidate(queue.shift());
    }
  });
  await Promise.all(workers);

  // One source-stat write per source instead of one per article.
  for (const source of sources) {
    const added = sourceCounts.get(source.id) || 0;
    if (!added) continue;
    const updatedSource = {
      ...source,
      lastImport: new Date().toISOString(),
      lastError: null,
      articlesCount: Number(source.articlesCount || 0) + added,
    };
    await db.execute({
      sql: 'INSERT INTO newsroom_sources (id, payload) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload',
      args: [source.id, JSON.stringify(updatedSource)],
    });
  }

  const indexingResult = publishedUrls.length
    ? await submitUrlsForIndexingSafely(publishedUrls)
    : null;

  const completedAt = new Date().toISOString();
  const errors = diagnostics.map((d) => d.error).filter(Boolean);
  const log = {
    id: 'log-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'),
    jobType: 'rss_sync',
    source: sourceId ? 'Manual RSS Source Import' : 'Hourly Automated AI Wire Retrieval Engine',
    startedAt,
    completedAt,
    status: imported > 0 ? 'success' : errors.length ? 'warning' : 'success',
    errorMessage: imported > 0 ? null : errors.join(' | ') || 'No new feed items found in the last 60 minutes.',
    importedCount: imported,
  };
  await db.execute({
    sql: 'INSERT INTO newsroom_logs (id, payload) VALUES (?, ?)',
    args: [log.id, JSON.stringify(log)],
  });

  return {
    success: true,
    newArticlesCount: imported,
    count: imported,
    publishedArticlesCount: published,
    reviewArticlesCount: review,
    scrapedSources: sources.map((source: any) => source.name),
    sourceDiagnostics: diagnostics,
    persistenceProvider: 'turso',
    hasMore: false,
    skippedNonEnglish,
    lookbackMinutes: Math.round(lookbackMs / 60000),
    indexing: indexingResult,
    message: imported
      ? 'Crawler persisted ' + imported + ' new article(s) directly to Turso.'
      : 'Crawler completed with no new articles in the current retrieval window.',
    ranAt: completedAt,
  };
}

export default async function handler(req: any, res: any) {
  let stage = 'request-init';
  try {
    const url = new URL(req.url || '/', 'https://local');
    const action = String(url.searchParams.get('action') || 'status');
    const sourceId = String(url.searchParams.get('id') || '');
    const method = String(req.method || 'GET').toUpperCase();

    if (action === 'cron') {
      if (!(await isCron(req))) {
        return json(res, 401, {
          error: 'Unauthorized scheduled crawler request.',
        });
      }
    } else if (action !== 'status' && (method !== 'POST' || !isAdmin(req))) {
      return json(res, 401, { error: 'Administrator authentication required.' });
    }

    const db = connection();

    if (action === 'status') {
      const [articles, logs] = await Promise.all([
        db.execute('SELECT COUNT(*) AS total FROM newsroom_articles'),
        db.execute('SELECT payload FROM newsroom_logs ORDER BY id DESC LIMIT 12'),
      ]);
      const recentLogs = logs.rows.map((row: any) => parsePayload(row.payload));
      return json(res, 200, {
        status: 'healthy',
        isSchedulerActive: true,
        intervalMs: 60 * 60 * 1000,
        persistenceProvider: 'turso',
        tursoDatabaseUrlConfigured: true,
        tursoAuthTokenConfigured: true,
        totalArticlesIngested: Number(articles.rows[0]?.total || 0),
        lastImportedCount: Number(recentLogs[0]?.importedCount || 0),
        lastRunStatus: recentLogs[0]?.status || null,
        enabledLanguages: ['en'],
        recentLogs: recentLogs.map((log: any) => ({
          timestamp: log.completedAt || log.startedAt,
          message: log.errorMessage || (log.source + ': ' + log.importedCount + ' article(s) imported (' + log.status + ').'),
          articlesAdded: log.importedCount,
          status: log.status,
        })),
      });
    }

    if (action === 'translate') {
      return json(res, 200, {
        success: true,
        translatedArticles: 0,
        remaining: 0,
        message: 'English-only mode is enabled. Translation jobs are disabled.',
      });
    }

    if (action === 'import') {
      if (!sourceId) return json(res, 400, { error: 'Source id is required.' });
      return json(res, 200, await runCycle(db, sourceId));
    }

    if (action === 'cron') {
      const decision = await scheduledRunDecision(db);
      if (!decision.shouldRun) {
        return json(res, 200, {
          success: true,
          skipped: true,
          newArticlesCount: 0,
          count: 0,
          persistenceProvider: 'turso',
          message: 'Hourly crawler already ran recently; this redundant scheduler trigger was safely skipped.',
          lastRunAt: decision.lastRunAt ? new Date(decision.lastRunAt).toISOString() : null,
        });
      }
      return json(res, 200, await runCycle(db, undefined, true));
    }

    if (action === 'run') {
      return json(res, 200, await runCycle(db));
    }

    return json(res, 404, { error: 'Unknown crawler action.' });
  } catch (error: any) {
    console.error('[direct-crawler]', stage, error);
    return json(res, 503, {
      success: false,
      code: 'DIRECT_TURSO_CRAWLER_FAILED',
      stage,
      error: { name: error?.name || 'Error', message: error?.message || String(error) },
    });
  }
}
