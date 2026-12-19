import fs from 'fs';
import path from 'path';
import {
  CARD_COLUMNS,
  PUBLISHED_ORDER,
  articlePath,
  connection,
  escapeHtml,
  findArticleBySlugOrId,
  parsePayload,
  relatedCards,
  rowToCard,
  siteOrigin,
} from './_shared/news.js';
import { parseBody, paragraphize, readingMinutes, toEmbedUrl, type InlineSegment } from '../src/shared/articleBody.js';

export const maxDuration = 30;

function send(res: any, status: number, type: string, body: string, cache?: string) {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader(
    'Cache-Control',
    cache || 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
  );
  res.end(body);
}

function xml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function iso(value: unknown): string {
  const time = new Date(String(value || '')).getTime();
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : new Date().toISOString();
}

/* ------------------------------------------------------------------ */
/* Sitemaps, RSS and robots                                            */
/* ------------------------------------------------------------------ */

type SitemapRow = {
  category: string;
  slug: string;
  title: string;
  image: string;
  publishedAt: string;
  updatedAt: string;
  keywords: string[];
  summary: string;
};

async function sitemapRows(db: ReturnType<typeof connection>, limit: number, sinceIso?: string): Promise<SitemapRow[]> {
  const result = await db.execute({
    sql: `SELECT category, published_at, updated_at,
            json_extract(payload, '$.translations.en.slug') AS slug,
            json_extract(payload, '$.translations.en.title') AS title,
            json_extract(payload, '$.image') AS image,
            json_extract(payload, '$.translations.en.keywords') AS keywords,
            substr(coalesce(json_extract(payload, '$.translations.en.metaDescription'), json_extract(payload, '$.translations.en.executiveSummary'), ''), 1, 400) AS summary
          FROM newsroom_articles
          WHERE status = 'published'
            AND coalesce(json_extract(payload, '$.seoNoIndex'), 0) = 0
            ${sinceIso ? 'AND published_at >= ?' : ''}
          ${PUBLISHED_ORDER} LIMIT ?`,
    args: sinceIso ? [sinceIso, limit] : [limit],
  });
  return result.rows
    .map((row: any) => {
      let keywords: string[] = [];
      try {
        const parsed = JSON.parse(String(row.keywords || '[]'));
        if (Array.isArray(parsed)) keywords = parsed.map(String);
      } catch {}
      return {
        category: String(row.category || 'world'),
        slug: String(row.slug || ''),
        title: String(row.title || ''),
        image: String(row.image || ''),
        publishedAt: String(row.published_at || ''),
        updatedAt: String(row.updated_at || row.published_at || ''),
        keywords,
        summary: String(row.summary || ''),
      };
    })
    .filter((row) => row.slug && row.title);
}

function sitemapIndex(origin: string, lastmod: string): string {
  const now = new Date().toISOString();
  const entries = [
    [origin + '/post-sitemap.xml', lastmod],
    [origin + '/page-sitemap.xml', now],
    [origin + '/category-sitemap.xml', lastmod],
    [origin + '/news-sitemap.xml', lastmod],
  ];
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries.map(([loc, mod]) => '  <sitemap><loc>' + xml(loc) + '</loc><lastmod>' + xml(mod) + '</lastmod></sitemap>').join('\n') +
    '\n</sitemapindex>';
}

function postSitemap(origin: string, rows: SitemapRow[]): string {
  const urls = rows.map((row) => {
    const loc = origin + articlePath(row.category, row.slug);
    const imageXml = /^https?:\/\//i.test(row.image)
      ? '<image:image><image:loc>' + xml(row.image) + '</image:loc></image:image>'
      : '';
    return '  <url><loc>' + xml(loc) + '</loc><lastmod>' + xml(iso(row.updatedAt || row.publishedAt)) + '</lastmod>' + imageXml + '</url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
    urls.join('\n') + '\n</urlset>';
}

function pageSitemap(origin: string, lastmod: string): string {
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    '  <url><loc>' + xml(origin + '/') + '</loc><lastmod>' + xml(lastmod) + '</lastmod></url>\n</urlset>';
}

function categorySitemap(origin: string, categories: any[], lastmodByCategory: Map<string, string>): string {
  const urls = categories
    .filter((category) => category?.isVisible !== false && !category?.seoNoIndex && category?.slug)
    .map((category) =>
      '  <url><loc>' + xml(origin + '/category/' + category.slug) + '</loc><lastmod>' +
      xml(lastmodByCategory.get(category.slug) || new Date().toISOString()) + '</lastmod></url>'
    );
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.join('\n') + '\n</urlset>';
}

function newsSitemap(origin: string, rows: SitemapRow[], publicationName: string): string {
  const urls = rows.slice(0, 1000).map((row) => {
    const loc = origin + articlePath(row.category, row.slug);
    return '  <url><loc>' + xml(loc) + '</loc><news:news><news:publication><news:name>' +
      xml(publicationName) + '</news:name><news:language>en</news:language></news:publication>' +
      '<news:publication_date>' + xml(iso(row.publishedAt)) + '</news:publication_date>' +
      '<news:title>' + xml(row.title) + '</news:title></news:news></url>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">\n' +
    urls.join('\n') + '\n</urlset>';
}

function rss(origin: string, rows: SitemapRow[], settings: any): string {
  const title = settings?.names?.en || 'News Discover';
  const description = settings?.homepageSeoDescription || settings?.descriptions?.en || 'Latest international news from News Discover';
  const items = rows.slice(0, 50).map((row) => {
    const link = origin + articlePath(row.category, row.slug);
    const enclosure = /^https?:\/\//i.test(row.image)
      ? '<media:content url="' + xml(row.image) + '" medium="image"/>'
      : '';
    return '<item><title>' + xml(row.title) + '</title><link>' + xml(link) +
      '</link><guid isPermaLink="true">' + xml(link) + '</guid><category>' + xml(row.category) + '</category><pubDate>' +
      new Date(row.publishedAt || Date.now()).toUTCString() + '</pubDate><description>' +
      xml(row.summary) + '</description>' + enclosure + '</item>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>' + xml(title) + '</title><link>' + xml(origin + '/') +
    '</link><atom:link href="' + xml(origin + '/rss.xml') + '" rel="self" type="application/rss+xml"/><description>' + xml(description) + '</description><language>en</language>' +
    items.join('') + '</channel></rss>';
}

function robots(origin: string): string {
  const aiAgents = [
    'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
    'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot', 'Applebot-Extended', 'Bingbot', 'CCBot',
  ];
  return [
    '# Default: all crawlers may access public content',
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /search',
    '',
    '# AI search / answer-engine crawlers (explicitly allowed)',
    ...aiAgents.flatMap((agent) => ['User-agent: ' + agent, 'Allow: /', 'Disallow: /admin', '']),
    'Sitemap: ' + origin + '/sitemap.xml',
    'Sitemap: ' + origin + '/news-sitemap.xml',
    '',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Server-rendered HTML pages                                          */
/* ------------------------------------------------------------------ */

let shellCache: string | null = null;

function requestOrigin(req: any): string {
  const proto = String(req.headers?.['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  return host ? proto + '://' + host : siteOrigin(req);
}

async function loadShell(origin: string): Promise<string> {
  if (shellCache) return shellCache;
  // Cloudflare Pages has no file system; functions/[[path]].ts provides the shell.
  const platformLoader = (globalThis as any).__NEWSDISCOVER_LOAD_SHELL__;
  if (typeof platformLoader === 'function') {
    shellCache = await platformLoader();
    return shellCache as string;
  }
  const candidates = [
    path.join(process.cwd(), 'dist', 'app-shell.html'),
    path.join(process.cwd(), 'app-shell.html'),
    path.join(process.cwd(), 'dist', 'index.html'),
  ];
  for (const file of candidates) {
    try {
      const html = fs.readFileSync(file, 'utf8');
      if (html.includes('id="root"')) {
        shellCache = html;
        return html;
      }
    } catch {}
  }
  const response = await fetch(origin + '/app-shell.html', { headers: { Accept: 'text/html' } });
  if (!response.ok) throw new Error('Unable to load the application shell (HTTP ' + response.status + ').');
  shellCache = await response.text();
  return shellCache;
}

type PageMeta = {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  image?: string;
  imageAlt?: string;
  type?: 'website' | 'article';
  keywords?: string[];
  publishedTime?: string;
  modifiedTime?: string;
  section?: string;
  jsonLd: object[];
};

function headHtml(meta: PageMeta, siteName: string): string {
  const tags = [
    '<title>' + escapeHtml(meta.title) + '</title>',
    '<meta name="description" content="' + escapeHtml(meta.description) + '" />',
    '<meta name="robots" content="' + escapeHtml(meta.robots) + '" />',
    '<link rel="canonical" href="' + escapeHtml(meta.canonical) + '" />',
    '<meta property="og:site_name" content="' + escapeHtml(siteName) + '" />',
    '<meta property="og:locale" content="en_US" />',
    '<meta property="og:type" content="' + (meta.type || 'website') + '" />',
    '<meta property="og:title" content="' + escapeHtml(meta.title) + '" />',
    '<meta property="og:description" content="' + escapeHtml(meta.description) + '" />',
    '<meta property="og:url" content="' + escapeHtml(meta.canonical) + '" />',
    '<meta name="twitter:card" content="summary_large_image" />',
    '<meta name="twitter:title" content="' + escapeHtml(meta.title) + '" />',
    '<meta name="twitter:description" content="' + escapeHtml(meta.description) + '" />',
  ];
  if (meta.image) {
    tags.push(
      '<meta property="og:image" content="' + escapeHtml(meta.image) + '" />',
      '<meta name="twitter:image" content="' + escapeHtml(meta.image) + '" />',
      '<link rel="preload" as="image" href="' + escapeHtml(meta.image) + '" fetchpriority="high" />'
    );
    if (meta.imageAlt) tags.push('<meta property="og:image:alt" content="' + escapeHtml(meta.imageAlt) + '" />');
  }
  if (meta.keywords?.length) {
    tags.push('<meta name="news_keywords" content="' + escapeHtml(meta.keywords.slice(0, 10).join(', ')) + '" />');
    meta.keywords.slice(0, 6).forEach((tag) => tags.push('<meta property="article:tag" content="' + escapeHtml(tag) + '" />'));
  }
  if (meta.publishedTime) tags.push('<meta property="article:published_time" content="' + escapeHtml(meta.publishedTime) + '" />');
  if (meta.modifiedTime) tags.push('<meta property="article:modified_time" content="' + escapeHtml(meta.modifiedTime) + '" />');
  if (meta.section) tags.push('<meta property="article:section" content="' + escapeHtml(meta.section) + '" />');
  meta.jsonLd.forEach((data) => {
    tags.push('<script type="application/ld+json" data-seo="ssr">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>');
  });
  return tags.join('\n    ');
}

function stripDefaultHead(shell: string): string {
  return shell
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="(?:description|keywords|robots)"[^>]*>\s*/gi, '')
    .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '');
}

function composePage(shell: string, head: string, body: string, data: unknown): string {
  const payload = JSON.stringify(data).replace(/</g, '\\u003c');
  return stripDefaultHead(shell)
    .replace('</head>', '    ' + head + '\n  </head>')
    .replace(
      /<div id="root"><\/div>/,
      '<div id="root">' + body + '</div>\n    <script id="nd-initial-data" type="application/json">' + payload + '</script>'
    );
}

function inlineHtml(segments: InlineSegment[]): string {
  return segments
    .map((segment) => {
      const text = escapeHtml(segment.text);
      if (segment.href) return '<a href="' + escapeHtml(segment.href) + '">' + text + '</a>';
      if (segment.bold) return '<strong>' + text + '</strong>';
      return text;
    })
    .join('');
}

function categoryName(categories: any[], slug: string): string {
  const found = categories.find((category) => category.slug === slug);
  return found?.names?.en || slug.charAt(0).toUpperCase() + slug.slice(1);
}

function navHtml(categories: any[]): string {
  return '<nav aria-label="Sections"><a href="/">Home</a> ' +
    categories
      .filter((category) => category.isVisible !== false)
      .map((category) => '<a href="/category/' + escapeHtml(category.slug) + '">' + escapeHtml(category.names?.en || category.slug) + '</a>')
      .join(' ') +
    '</nav>';
}

function cardListHtml(cards: any[]): string {
  return '<ul>' + cards
    .map((card) => {
      const t = card.translations.en;
      return '<li><a href="' + escapeHtml(articlePath(card.category, t.slug)) + '">' + escapeHtml(t.title) + '</a>' +
        (t.executiveSummary ? '<p>' + escapeHtml(t.executiveSummary.slice(0, 200)) + '</p>' : '') + '</li>';
    })
    .join('') + '</ul>';
}

function ssrWrapper(inner: string): string {
  // Plain, readable markup for crawlers and no-JS visitors; React replaces it on load.
  return '<div class="nd-ssr" style="max-width:760px;margin:0 auto;padding:24px 16px;font-family:system-ui,sans-serif;line-height:1.6;color:#0f172a">' + inner + '</div>';
}

function organizationLd(origin: string, settings: any) {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    '@id': origin + '/#organization',
    name: settings?.names?.en || 'News Discover',
    url: origin + '/',
    logo: {
      '@type': 'ImageObject',
      url: origin + '/logo-600x60.png',
      width: 600,
      height: 60,
    },
    sameAs: Object.values(settings?.socialLinks || {}).filter((value) => /^https?:\/\//i.test(String(value))),
  };
}

function articleDescription(article: any): string {
  const t = article?.translations?.en || {};
  const raw = String(t.metaDescription || t.executiveSummary || article?.originalDescription || t.title || '').replace(/\s+/g, ' ').trim();
  if (raw.length <= 160) return raw;
  const cut = raw.slice(0, 157);
  return cut.slice(0, cut.lastIndexOf(' ') > 100 ? cut.lastIndexOf(' ') : 157) + '…';
}

async function renderPage(req: any, res: any, rawPath: string) {
  const db = connection();
  const [settingsResult, categoryResult] = await Promise.all([
    db.execute("SELECT payload FROM newsroom_settings WHERE id = 'default' LIMIT 1"),
    db.execute('SELECT payload FROM newsroom_categories'),
  ]);
  const settings = settingsResult.rows.length ? parsePayload(settingsResult.rows[0].payload) : {};
  const categories = categoryResult.rows
    .map((row: any) => parsePayload(row.payload))
    .sort((a: any, b: any) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
  const origin = siteOrigin(req, settings);
  const siteName = settings?.names?.en || 'News Discover';
  // Load the shell from this same deployment (never the configured production URL),
  // so preview builds and rollouts always reference their own asset files.
  const shell = await loadShell(requestOrigin(req));
  const pathname = ('/' + String(rawPath || '/').replace(/^\/+/, '')).replace(/\/+$/, '') || '/';
  const parts = pathname.split('/').filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  const html = 'text/html; charset=utf-8';
  const pageCache = 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400';
  const indexRobots = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
  const common = { settings, categories };

  // Legacy /en/... URLs → canonical English routes.
  if (parts[0] === 'en') {
    res.statusCode = 301;
    res.setHeader('Location', '/' + parts.slice(1).map(encodeURIComponent).join('/'));
    res.setHeader('Cache-Control', 'public, s-maxage=86400');
    return res.end();
  }

  if (parts[0] === 'admin' || parts[0] === 'search') {
    const head = headHtml({
      title: (parts[0] === 'admin' ? 'Newsroom' : 'Search') + ' | ' + siteName,
      description: settings?.homepageSeoDescription || '',
      canonical: origin + '/' + parts[0],
      robots: 'noindex, nofollow',
      jsonLd: [],
    }, siteName);
    return send(res, 200, html, composePage(shell, head, '', { route: parts[0], ...common }), 'private, no-store');
  }

  if (!parts.length) {
    const latest = await db.execute(`SELECT ${CARD_COLUMNS} FROM newsroom_articles WHERE status = 'published' ${PUBLISHED_ORDER} LIMIT 13`);
    const cards = latest.rows.map(rowToCard);
    const title = settings?.homepageSeoTitle || siteName + ' | Latest World News, Politics, Business & Tech';
    const description = settings?.homepageSeoDescription || settings?.descriptions?.en || 'Latest international news.';
    const head = headHtml({
      title,
      description,
      canonical: origin + '/',
      robots: indexRobots,
      image: origin + '/og-default.png',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          '@id': origin + '/#website',
          name: siteName,
          url: origin + '/',
          inLanguage: 'en',
          publisher: { '@id': origin + '/#organization' },
          potentialAction: {
            '@type': 'SearchAction',
            target: { '@type': 'EntryPoint', urlTemplate: origin + '/search?q={search_term_string}' },
            'query-input': 'required name=search_term_string',
          },
        },
        organizationLd(origin, settings),
        {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          itemListElement: cards.slice(0, 10).map((card, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: origin + articlePath(card.category, card.translations.en.slug),
          })),
        },
      ],
    }, siteName);
    const body = ssrWrapper(
      '<header><a href="/"><strong>' + escapeHtml(siteName) + '</strong></a>' + navHtml(categories) + '</header>' +
      '<main><h1>' + escapeHtml(title) + '</h1><h2>Latest news</h2>' + cardListHtml(cards) + '</main>'
    );
    return send(res, 200, html, composePage(shell, head, body, { route: 'home', latest: cards, ...common }), pageCache);
  }

  if (parts[0] === 'category' && parts[1] && parts.length === 2) {
    const category = categories.find((item: any) => item.slug === parts[1] && item.isVisible !== false);
    if (category) {
      const result = await db.execute({
        sql: `SELECT ${CARD_COLUMNS} FROM newsroom_articles WHERE status = 'published' AND category = ? ${PUBLISHED_ORDER} LIMIT 12`,
        args: [category.slug],
      });
      const cards = result.rows.map(rowToCard);
      const name = category.names?.en || category.slug;
      const canonical = origin + '/category/' + category.slug;
      const title = category.seoTitle || name + ' News: Latest ' + name + ' Headlines Today | ' + siteName;
      const description = category.seoDescription || category.descriptions?.en || 'The latest ' + name.toLowerCase() + ' news, updates and analysis from ' + siteName + '.';
      const head = headHtml({
        title,
        description,
        canonical,
        robots: category.seoNoIndex ? 'noindex, follow' : indexRobots,
        image: cards[0]?.image || undefined,
        keywords: category.seoKeywords,
        jsonLd: [
          {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: name + ' News',
            description,
            url: canonical,
            inLanguage: 'en',
            isPartOf: { '@type': 'WebSite', name: siteName, url: origin + '/' },
            mainEntity: {
              '@type': 'ItemList',
              itemListElement: cards.map((card, index) => ({
                '@type': 'ListItem',
                position: index + 1,
                url: origin + articlePath(card.category, card.translations.en.slug),
              })),
            },
          },
          {
            '@context': 'https://schema.org',
            '@type': 'BreadcrumbList',
            itemListElement: [
              { '@type': 'ListItem', position: 1, name: 'Home', item: origin + '/' },
              { '@type': 'ListItem', position: 2, name: name, item: canonical },
            ],
          },
        ],
      }, siteName);
      const body = ssrWrapper(
        '<header><a href="/"><strong>' + escapeHtml(siteName) + '</strong></a>' + navHtml(categories) + '</header>' +
        '<main><h1>' + escapeHtml(name) + ' News</h1>' +
        (category.descriptions?.en ? '<p>' + escapeHtml(category.descriptions.en) + '</p>' : '') +
        cardListHtml(cards) + '</main>'
      );
      return send(res, 200, html, composePage(shell, head, body, { route: 'category', category: category.slug, items: cards, ...common }), pageCache);
    }
  }

  if (parts[0] === 'news' && parts.length === 3) {
    const article = await findArticleBySlugOrId(db, parts[2]);
    const t = article?.translations?.en;
    if (article && article.status === 'published' && t?.slug) {
      const canonicalPath = articlePath(article.category, t.slug);
      if (canonicalPath !== '/' + parts.map(encodeURIComponent).join('/')) {
        res.statusCode = 301;
        res.setHeader('Location', canonicalPath);
        res.setHeader('Cache-Control', 'public, s-maxage=3600');
        return res.end();
      }
      const related = await relatedCards(db, article, 4);
      const canonical = origin + canonicalPath;
      const section = categoryName(categories, article.category);
      const description = articleDescription(article);
      const images = [article.image, ...(article.images || []).map((asset: any) => asset?.url)]
        .filter((url: any) => /^https?:\/\//i.test(String(url || '')))
        .slice(0, 3);
      const embed = toEmbedUrl(article.videoIframeUrl || article.videoUrl);
      const thin = Boolean(article.seoNoIndex);
      const jsonLd: object[] = [
        {
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          headline: String(t.title || '').slice(0, 110),
          description,
          image: images,
          datePublished: iso(article.publishedAt),
          dateModified: iso(article.updatedAt || article.publishedAt),
          inLanguage: 'en',
          mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
          url: canonical,
          articleSection: section,
          keywords: Array.isArray(t.keywords) ? t.keywords.join(', ') : undefined,
          wordCount: String(t.structuredBody || '').split(/\s+/).filter(Boolean).length,
          author: [{ '@type': 'Organization', name: article.byline || siteName, url: origin + '/' }],
          publisher: organizationLd(origin, settings),
          isBasedOn: article.originalUrl && /^https?:\/\//i.test(article.originalUrl) ? article.originalUrl : undefined,
          ...(embed
            ? {
                video: {
                  '@type': 'VideoObject',
                  name: t.title,
                  description,
                  thumbnailUrl: [article.videoThumbnail || images[0]].filter(Boolean),
                  uploadDate: iso(article.publishedAt),
                  embedUrl: embed,
                },
              }
            : {}),
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: origin + '/' },
            { '@type': 'ListItem', position: 2, name: section, item: origin + '/category/' + article.category },
            { '@type': 'ListItem', position: 3, name: t.title, item: canonical },
          ],
        },
      ];
      if (Array.isArray(t.faq) && t.faq.length) {
        jsonLd.push({
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: t.faq.slice(0, 6).map((item: any) => ({
            '@type': 'Question',
            name: item.question,
            acceptedAnswer: { '@type': 'Answer', text: item.answer },
          })),
        });
      }
      const head = headHtml({
        title: (t.seoTitle || t.title) + ' | ' + siteName,
        description,
        canonical,
        robots: thin ? 'noindex, follow' : indexRobots,
        image: images[0],
        imageAlt: t.imageAlt || t.title,
        type: 'article',
        keywords: t.keywords,
        publishedTime: iso(article.publishedAt),
        modifiedTime: iso(article.updatedAt || article.publishedAt),
        section,
        jsonLd,
      }, siteName);

      const blocks = parseBody(t.structuredBody || '');
      const bodyHtml = (blocks.length ? blocks : paragraphize(t.executiveSummary || '').map((text) => ({ type: 'p', inline: [{ text }], text } as any)))
        .map((block: any) => {
          if (block.type === 'ul') return '<ul>' + block.items.map((item: InlineSegment[]) => '<li>' + inlineHtml(item) + '</li>').join('') + '</ul>';
          const tag = block.type === 'quote' ? 'blockquote' : block.type;
          return '<' + tag + '>' + inlineHtml(block.inline) + '</' + tag + '>';
        })
        .join('');
      const body = ssrWrapper(
        '<header><a href="/"><strong>' + escapeHtml(siteName) + '</strong></a>' + navHtml(categories) + '</header>' +
        '<main><article>' +
        '<nav aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/category/' + escapeHtml(article.category) + '">' + escapeHtml(section) + '</a></nav>' +
        '<h1>' + escapeHtml(t.title) + '</h1>' +
        (t.executiveSummary ? '<p><strong>' + escapeHtml(t.executiveSummary) + '</strong></p>' : '') +
        '<p><time datetime="' + escapeHtml(iso(article.publishedAt)) + '">' + escapeHtml(new Date(article.publishedAt).toUTCString()) + '</time> · ' + readingMinutes(t.structuredBody) + ' min read</p>' +
        (images[0] ? '<figure><img src="' + escapeHtml(images[0]) + '" alt="' + escapeHtml(t.imageAlt || t.title) + '" width="1200" height="675" style="max-width:100%;height:auto" /></figure>' : '') +
        bodyHtml +
        (article.originalUrl && /^https?:\/\//i.test(article.originalUrl)
          ? '<p>Source: <a href="' + escapeHtml(article.originalUrl) + '" rel="nofollow noopener" target="_blank">' + escapeHtml(article.originalSource || 'Original report') + '</a></p>'
          : '') +
        '</article>' +
        (related.length ? '<aside><h2>Suggested articles</h2>' + cardListHtml(related) + '</aside>' : '') +
        '</main>'
      );
      return send(res, 200, html, composePage(shell, head, body, { route: 'article', article, related, ...common }), pageCache);
    }
  }

  // Unknown route or missing article: real 404 (avoids soft-404s in Search Console).
  const head = headHtml({
    title: 'Page not found | ' + siteName,
    description: 'The page you are looking for could not be found.',
    canonical: origin + pathname,
    robots: 'noindex, follow',
    jsonLd: [],
  }, siteName);
  const latest = await db.execute(`SELECT ${CARD_COLUMNS} FROM newsroom_articles WHERE status = 'published' ${PUBLISHED_ORDER} LIMIT 6`);
  const cards = latest.rows.map(rowToCard);
  const body = ssrWrapper('<h1>Page not found</h1><p><a href="/">Go to the homepage</a></p>' + cardListHtml(cards));
  return send(res, 404, html, composePage(shell, head, body, { route: 'notfound', latest: cards, ...common }), 'public, max-age=0, s-maxage=60');
}

export default async function handler(req: any, res: any) {
  let stage = 'request-init';
  try {
    const requestUrl = new URL(req.url || '/', 'https://local');
    const kind = String(requestUrl.searchParams.get('kind') || 'sitemap-index');

    if (kind === 'page') {
      stage = 'render-page';
      try {
        return await renderPage(req, res, String(requestUrl.searchParams.get('path') || '/'));
      } catch (renderError) {
        // Never take the site down: fall back to the client-rendered app shell.
        console.error('[direct-seo] page render failed, serving app shell', renderError);
        const shell = await loadShell(requestOrigin(req));
        return send(res, 200, 'text/html; charset=utf-8', shell, 'no-store');
      }
    }

    stage = 'connect-turso';
    const db = connection();

    stage = 'read-settings';
    const settingsResult = await db.execute("SELECT payload FROM newsroom_settings WHERE id = 'default' LIMIT 1");
    const settings = settingsResult.rows.length ? parsePayload(settingsResult.rows[0].payload) : {};
    const origin = siteOrigin(req, settings);
    const xmlType = 'application/xml; charset=utf-8';

    if (kind === 'robots') return send(res, 200, 'text/plain; charset=utf-8', robots(origin));

    stage = 'read-published-articles';
    if (kind === 'news-sitemap') {
      const since = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      const rows = await sitemapRows(db, 1000, since);
      return send(res, 200, xmlType, newsSitemap(origin, rows, settings?.names?.en || 'News Discover'));
    }
    if (kind === 'rss') return send(res, 200, 'application/rss+xml; charset=utf-8', rss(origin, await sitemapRows(db, 50), settings));
    if (kind === 'post-sitemap') return send(res, 200, xmlType, postSitemap(origin, await sitemapRows(db, 5000)));

    const latest = await db.execute("SELECT max(coalesce(updated_at, published_at)) AS lastmod FROM newsroom_articles WHERE status = 'published'");
    const lastmod = iso(latest.rows[0]?.lastmod);
    if (kind === 'page-sitemap') return send(res, 200, xmlType, pageSitemap(origin, lastmod));
    if (kind === 'category-sitemap') {
      stage = 'read-categories';
      const [categoryResult, perCategory] = await Promise.all([
        db.execute('SELECT payload FROM newsroom_categories'),
        db.execute("SELECT category, max(coalesce(updated_at, published_at)) AS lastmod FROM newsroom_articles WHERE status = 'published' GROUP BY category"),
      ]);
      const categories = categoryResult.rows.map((row: any) => parsePayload(row.payload));
      const lastmodByCategory = new Map(perCategory.rows.map((row: any) => [String(row.category), iso(row.lastmod)]));
      return send(res, 200, xmlType, categorySitemap(origin, categories, lastmodByCategory));
    }
    return send(res, 200, xmlType, sitemapIndex(origin, lastmod));
  } catch (error: any) {
    console.error('[direct-seo]', stage, error);
    return send(res, 503, 'application/json; charset=utf-8', JSON.stringify({
      code: 'DIRECT_TURSO_SEO_FAILED',
      stage,
      error: { name: error?.name || 'Error', message: error?.message || String(error) },
    }), 'no-store');
  }
}
