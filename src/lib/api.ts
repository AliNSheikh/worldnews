import type { Article, Category, SiteSettings } from '../types';

/** Card-sized article objects returned by `fields=card` list requests. */
export type ArticleCardData = Pick<
  Article,
  'id' | 'category' | 'image' | 'publishedAt' | 'updatedAt' | 'isBreaking' | 'isPinned' | 'originalSource' | 'hasVideo' | 'byline'
> & {
  translations: { en: { title: string; slug: string; executiveSummary: string; imageAlt: string; keywords?: string[] } };
};

type InitialData = {
  route?: string;
  settings?: SiteSettings;
  categories?: Category[];
  latest?: ArticleCardData[];
  category?: string;
  items?: ArticleCardData[];
  article?: Article;
  related?: ArticleCardData[];
};

let initialData: InitialData | null | undefined;

/** Data the server embedded in the HTML, so the first view needs no extra round trip. */
export function readInitialData(): InitialData {
  if (initialData === undefined) {
    try {
      const node = document.getElementById('nd-initial-data');
      initialData = node?.textContent ? JSON.parse(node.textContent) : null;
    } catch {
      initialData = null;
    }
  }
  return initialData || {};
}

/** The embedded page data only describes the URL the visitor landed on. */
export function consumeInitial<K extends keyof InitialData>(route: string, key: K): InitialData[K] | undefined {
  const data = readInitialData();
  if (data.route !== route) return undefined;
  const value = data[key];
  return value;
}

export function clearInitialRoute() {
  const data = readInitialData();
  if (data) data.route = undefined;
}

const cache = new Map<string, { at: number; promise: Promise<any> }>();
const TTL = 60_000;

export function getJson<T>(url: string, ttl = TTL): Promise<T> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = fetch(url, { headers: { Accept: 'application/json' } }).then(async (response) => {
    if (!response.ok) {
      cache.delete(url);
      const error = new Error('Request failed: ' + response.status) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    return response.json();
  });
  promise.catch(() => cache.delete(url));
  cache.set(url, { at: Date.now(), promise });
  return promise;
}

export function primeArticle(article: Article, related: ArticleCardData[] = []) {
  const slug = article.translations?.en?.slug;
  if (!slug) return;
  cache.set('/api/articles/' + encodeURIComponent(slug) + '?withRelated=1', {
    at: Date.now(),
    promise: Promise.resolve({ article, related }),
  });
}

export function listCards(params: {
  category?: string;
  limit?: number;
  offset?: number;
  search?: string;
}): Promise<ArticleCardData[]> {
  const query = new URLSearchParams({ status: 'published', fields: 'card' });
  if (params.category) query.set('category', params.category);
  query.set('limit', String(params.limit ?? 12));
  query.set('offset', String(params.offset ?? 0));
  if (params.search) query.set('search', params.search);
  return getJson<ArticleCardData[]>('/api/articles?' + query.toString()).then((items) =>
    Array.isArray(items) ? items : []
  );
}

export function getArticle(slug: string) {
  return getJson<{ article: Article; related: ArticleCardData[] }>(
    '/api/articles/' + encodeURIComponent(slug) + '?withRelated=1'
  );
}
