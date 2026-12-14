/**
 * Shared helpers for the Vercel API functions.
 * Files under api/_shared are private modules (not deployed as functions).
 */
import { createClient } from '@libsql/client';

export type Db = ReturnType<typeof createClient>;

export const DEFAULT_ORIGIN = 'https://www.newsdiscover.org';

export function cleanEnv(value: string | undefined): string {
  return String(value || '').trim().replace(/^['"]+|['"]+$/g, '');
}

let cachedClient: Db | null = null;

/** Re-uses one libSQL client per warm function instance. */
export function connection(): Db {
  if (cachedClient) return cachedClient;
  const url = cleanEnv(process.env.TURSO_DATABASE_URL);
  const authToken = cleanEnv(process.env.TURSO_AUTH_TOKEN || process.env.TURSO_DATABASE_AUTH_TOKEN);
  if (!url || (!authToken && !url.startsWith('file:'))) {
    throw new Error('TURSO_DATABASE_URL and TURSO_AUTH_TOKEN are required.');
  }
  cachedClient = createClient(authToken ? { url, authToken } : { url });
  return cachedClient;
}

export function parsePayload(value: unknown): any {
  if (value && typeof value === 'object') return value;
  try {
    return JSON.parse(String(value || '{}'));
  } catch {
    return {};
  }
}

export function siteOrigin(req?: any, settings?: any): string {
  const configured = String(settings?.siteUrl || process.env.APP_URL || '').trim().replace(/\/$/, '');
  if (/^https?:\/\//i.test(configured)) return configured;
  if (req) {
    const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
    if (host) return proto + '://' + host;
  }
  return DEFAULT_ORIGIN;
}

export function articlePath(category: string, slug: string): string {
  return '/news/' + encodeURIComponent(category || 'world') + '/' + encodeURIComponent(slug);
}

/**
 * Lightweight "card" projection: everything a listing needs, nothing else.
 * Pulling fields with json_extract keeps Turso responses small (no article bodies).
 */
export const CARD_COLUMNS = `
  id,
  category,
  status,
  published_at,
  updated_at,
  json_extract(payload, '$.image') AS image,
  json_extract(payload, '$.isBreaking') AS is_breaking,
  json_extract(payload, '$.isPinned') AS is_pinned,
  json_extract(payload, '$.priority') AS priority,
  json_extract(payload, '$.views') AS views,
  json_extract(payload, '$.originalSource') AS original_source,
  json_extract(payload, '$.hasVideo') AS has_video,
  json_extract(payload, '$.byline') AS byline,
  json_extract(payload, '$.translations.en.title') AS title,
  json_extract(payload, '$.translations.en.slug') AS slug,
  substr(coalesce(json_extract(payload, '$.translations.en.executiveSummary'), json_extract(payload, '$.originalDescription'), ''), 1, 320) AS summary,
  json_extract(payload, '$.translations.en.imageAlt') AS image_alt,
  json_extract(payload, '$.translations.en.keywords') AS keywords
`;

export function rowToCard(row: any) {
  let keywords: string[] = [];
  try {
    const parsed = JSON.parse(String(row.keywords || '[]'));
    if (Array.isArray(parsed)) keywords = parsed.map(String).slice(0, 8);
  } catch {}
  return {
    id: String(row.id),
    category: String(row.category || 'world'),
    status: String(row.status || 'published'),
    publishedAt: String(row.published_at || row.updated_at || ''),
    updatedAt: String(row.updated_at || row.published_at || ''),
    image: String(row.image || ''),
    isBreaking: Boolean(Number(row.is_breaking || 0)),
    isPinned: Boolean(Number(row.is_pinned || 0)),
    priority: Number(row.priority || 5),
    views: Number(row.views || 0),
    originalSource: String(row.original_source || ''),
    hasVideo: Boolean(Number(row.has_video || 0)),
    byline: String(row.byline || ''),
    translations: {
      en: {
        language: 'en',
        title: String(row.title || ''),
        slug: String(row.slug || ''),
        executiveSummary: String(row.summary || ''),
        imageAlt: String(row.image_alt || row.title || ''),
        keywords,
      },
    },
    _card: true,
  };
}

let schemaReady: Promise<void> | null = null;

/** Runs the idempotent schema DDL once per warm instance instead of on every request. */
export function ensureSchemaOnce(db: Db): Promise<void> {
  if (!schemaReady) {
    schemaReady = db
      .batch(
        [
          `CREATE TABLE IF NOT EXISTS newsroom_articles (
            id TEXT PRIMARY KEY,
            original_url TEXT,
            category TEXT,
            status TEXT,
            published_at TEXT,
            updated_at TEXT,
            payload TEXT NOT NULL
          )`,
          'CREATE INDEX IF NOT EXISTS idx_newsroom_articles_original_url ON newsroom_articles(original_url)',
          'CREATE INDEX IF NOT EXISTS idx_newsroom_articles_category ON newsroom_articles(category)',
          'CREATE INDEX IF NOT EXISTS idx_newsroom_articles_status ON newsroom_articles(status)',
          'CREATE INDEX IF NOT EXISTS idx_newsroom_articles_published_at ON newsroom_articles(published_at DESC)',
          'CREATE INDEX IF NOT EXISTS idx_newsroom_articles_status_cat_pub ON newsroom_articles(status, category, published_at DESC)',
          "CREATE INDEX IF NOT EXISTS idx_newsroom_articles_slug ON newsroom_articles(json_extract(payload, '$.translations.en.slug'))",
          'CREATE TABLE IF NOT EXISTS newsroom_categories (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
          'CREATE TABLE IF NOT EXISTS newsroom_sources (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
          'CREATE TABLE IF NOT EXISTS newsroom_comments (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
          'CREATE TABLE IF NOT EXISTS newsroom_logs (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
          'CREATE TABLE IF NOT EXISTS newsroom_settings (id TEXT PRIMARY KEY, payload TEXT NOT NULL)',
        ],
        'write'
      )
      .then(() => undefined)
      .catch((error) => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}

/** Published-article ordering used by every public list. */
export const PUBLISHED_ORDER = 'ORDER BY published_at DESC';

export async function findArticleBySlugOrId(db: Db, key: string): Promise<any | null> {
  const byId = await db.execute({ sql: 'SELECT payload FROM newsroom_articles WHERE id = ? LIMIT 1', args: [key] });
  if (byId.rows.length) return parsePayload(byId.rows[0].payload);
  const bySlug = await db.execute({
    sql: "SELECT payload FROM newsroom_articles WHERE json_extract(payload, '$.translations.en.slug') = ? ORDER BY published_at DESC LIMIT 1",
    args: [key],
  });
  return bySlug.rows.length ? parsePayload(bySlug.rows[0].payload) : null;
}

const STOPWORDS = new Set(
  'a an and are as at be been but by for from has have he her his in into is it its of on or over says said she that the their them they this to was were will with after before about amid new more than up down out who what when where why how not no'.split(' ')
);

export function significantWords(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 3 && !STOPWORDS.has(word));
}

/**
 * Four suggested reads: same-category stories that share the most keywords,
 * then the freshest stories from other sections.
 */
export async function relatedCards(db: Db, article: any, limit = 4) {
  const t = article?.translations?.en || {};
  const terms = new Set([
    ...significantWords(t.title || ''),
    ...(Array.isArray(t.keywords) ? t.keywords.flatMap((k: string) => significantWords(k)) : []),
  ]);

  const sameCategory = await db.execute({
    sql: `SELECT ${CARD_COLUMNS} FROM newsroom_articles WHERE status = 'published' AND category = ? AND id != ? ${PUBLISHED_ORDER} LIMIT 40`,
    args: [article.category || 'world', article.id],
  });
  const scored = sameCategory.rows
    .map((row: any, index: number) => {
      const card = rowToCard(row);
      const words = new Set([
        ...significantWords(card.translations.en.title),
        ...card.translations.en.keywords.flatMap((k) => significantWords(k)),
      ]);
      let overlap = 0;
      words.forEach((word) => terms.has(word) && (overlap += 1));
      // Overlap dominates; recency breaks ties.
      return { card, score: overlap * 10 - index * 0.1 };
    })
    .filter(({ card }) => card.translations.en.slug)
    .sort((a, b) => b.score - a.score)
    .map(({ card }) => card);

  const picked = scored.slice(0, limit);
  if (picked.length < limit) {
    const others = await db.execute({
      sql: `SELECT ${CARD_COLUMNS} FROM newsroom_articles WHERE status = 'published' AND category != ? ${PUBLISHED_ORDER} LIMIT ?`,
      args: [article.category || 'world', limit * 2],
    });
    for (const row of others.rows) {
      if (picked.length >= limit) break;
      const card = rowToCard(row);
      if (card.id !== article.id && card.translations.en.slug) picked.push(card);
    }
  }
  return picked;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
