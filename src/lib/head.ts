/** Keeps <head> tags in sync when navigating client-side between pages. */
export type HeadOptions = {
  title: string;
  description: string;
  path: string;
  origin?: string;
  robots?: string;
  image?: string;
  type?: 'website' | 'article';
  jsonLd?: object[];
};

const INDEX = 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';

function upsertMeta(attr: 'name' | 'property', key: string, content: string | undefined) {
  let node = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!content) {
    node?.remove();
    return;
  }
  if (!node) {
    node = document.createElement('meta');
    node.setAttribute(attr, key);
    document.head.appendChild(node);
  }
  node.setAttribute('content', content);
}

export function siteOrigin(configured?: string): string {
  const value = String(configured || '').trim().replace(/\/$/, '');
  return /^https?:\/\//i.test(value) ? value : window.location.origin;
}

export function setHead(options: HeadOptions) {
  const origin = siteOrigin(options.origin);
  const canonical = origin + options.path;
  document.title = options.title;
  upsertMeta('name', 'description', options.description);
  upsertMeta('name', 'robots', options.robots || INDEX);
  upsertMeta('property', 'og:title', options.title);
  upsertMeta('property', 'og:description', options.description);
  upsertMeta('property', 'og:type', options.type || 'website');
  upsertMeta('property', 'og:url', canonical);
  upsertMeta('property', 'og:image', options.image);
  upsertMeta('name', 'twitter:card', 'summary_large_image');
  upsertMeta('name', 'twitter:title', options.title);
  upsertMeta('name', 'twitter:description', options.description);
  upsertMeta('name', 'twitter:image', options.image);

  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.appendChild(link);
  }
  link.href = canonical;

  document.head
    .querySelectorAll('script[type="application/ld+json"][data-seo]')
    .forEach((node) => node.remove());
  (options.jsonLd || []).forEach((data) => {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.dataset.seo = 'client';
    script.textContent = JSON.stringify(data);
    document.head.appendChild(script);
  });
}
