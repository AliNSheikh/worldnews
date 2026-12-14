import React, { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'category'; slug: string }
  | { name: 'article'; category: string; slug: string }
  | { name: 'search'; query: string }
  | { name: 'admin' }
  | { name: 'notfound' };

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseRoute(pathname: string, search = ''): Route {
  const parts = pathname.split('/').filter(Boolean).map(decode);
  const normalized = parts[0] === 'en' ? parts.slice(1) : parts;
  if (!normalized.length) return { name: 'home' };
  if (normalized[0] === 'admin') return { name: 'admin' };
  if (normalized[0] === 'search') {
    return { name: 'search', query: new URLSearchParams(search).get('q') || '' };
  }
  if (normalized[0] === 'category' && normalized[1] && normalized.length === 2) {
    return { name: 'category', slug: normalized[1] };
  }
  if (normalized[0] === 'news' && normalized[2] && normalized.length === 3) {
    return { name: 'article', category: normalized[1], slug: normalized[2] };
  }
  return { name: 'notfound' };
}

const NAVIGATE_EVENT = 'nd:navigate';

export function navigate(href: string, options: { replace?: boolean } = {}) {
  if (options.replace) window.history.replaceState({}, '', href);
  else window.history.pushState({}, '', href);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
}

export function useRoute(): Route {
  const read = () => parseRoute(window.location.pathname, window.location.search);
  const [route, setRoute] = useState<Route>(read);
  useEffect(() => {
    const update = () => setRoute(read());
    window.addEventListener('popstate', update);
    window.addEventListener(NAVIGATE_EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(NAVIGATE_EVENT, update);
    };
  }, []);
  return route;
}

export function articleHref(category: string, slug: string): string {
  return '/news/' + encodeURIComponent(category || 'world') + '/' + encodeURIComponent(slug);
}

export function categoryHref(slug: string): string {
  return '/category/' + encodeURIComponent(slug);
}

type LinkProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/**
 * A real <a href> (crawlable, middle-click friendly) that navigates
 * client-side on a normal left click.
 */
export const Link = React.forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, onClick, target, ...rest },
  ref
) {
  return (
    <a
      ref={ref}
      href={href}
      target={target}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          (target && target !== '_self') ||
          !href.startsWith('/')
        ) {
          return;
        }
        event.preventDefault();
        if (href !== window.location.pathname + window.location.search) navigate(href);
        window.scrollTo({ top: 0 });
      }}
      {...rest}
    />
  );
});
