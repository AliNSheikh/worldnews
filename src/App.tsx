import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { Category, SiteSettings } from './types';
import { INITIAL_CATEGORIES, INITIAL_SITE_SETTINGS } from './data/initialData';
import { clearInitialRoute, getJson, readInitialData } from './lib/api';
import { useRoute } from './lib/router';
import { analytics } from './utils/analytics';
import { SiteHeader } from './site/SiteHeader';
import { SiteFooter } from './site/SiteFooter';
import { HomePage } from './site/HomePage';
import { CategoryPage } from './site/CategoryPage';
import { ArticlePage } from './site/ArticlePage';
import { SearchPage } from './site/SearchPage';
import { NotFoundPage } from './site/NotFoundPage';

// Heavy, rarely used screens are split into their own chunks.
const AdminApp = lazy(() => import('./components/admin/AdminApp'));
const EditorialCharterModal = lazy(() =>
  import('./components/EditorialCharterModal').then((module) => ({ default: module.EditorialCharterModal }))
);

function injectTrustedHtml(code: string, target: HTMLElement, slot: string): () => void {
  const selector = `[data-admin-injected="${slot}"]`;
  target.querySelectorAll(selector).forEach((node) => node.remove());
  if (!code.trim()) return () => {};

  const template = document.createElement('template');
  template.innerHTML = code.trim();
  const inserted: Element[] = [];

  Array.from(template.content.childNodes).forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) return;
    let created: Node;
    if (node instanceof HTMLScriptElement) {
      const script = document.createElement('script');
      Array.from(node.attributes).forEach((attr) => script.setAttribute(attr.name, attr.value));
      script.text = node.text;
      created = script;
    } else {
      created = node.cloneNode(true);
    }
    if (created instanceof Element) {
      created.setAttribute('data-admin-injected', slot);
      inserted.push(created);
    }
    target.appendChild(created);
  });

  return () => inserted.forEach((node) => node.remove());
}

function sortCategories(items: Category[]): Category[] {
  return [...items].sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
}

export function App() {
  const route = useRoute();
  const initial = readInitialData();
  const [settings, setSettings] = useState<SiteSettings>(initial.settings || INITIAL_SITE_SETTINGS);
  const [categories, setCategories] = useState<Category[]>(sortCategories(initial.categories || INITIAL_CATEGORIES));
  const [charterOpen, setCharterOpen] = useState(false);
  const firstRoute = useRef(true);

  // Settings and sections come embedded in the page; fetch only if they were not.
  useEffect(() => {
    if (!initial.settings) getJson<SiteSettings>('/api/settings').then(setSettings).catch(() => {});
    if (!initial.categories) getJson<Category[]>('/api/categories').then((items) => setCategories(sortCategories(items))).catch(() => {});
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Embedded page data only applies to the URL the visitor landed on.
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    clearInitialRoute();
    // Let the page set its title first, then report the virtual page view.
    window.setTimeout(() => analytics.trackPageView(window.location.pathname, document.title), 300);
  }, [route]);

  useEffect(() => {
    if (settings.googleAnalyticsMeasurementId) analytics.initGoogleAnalytics(settings.googleAnalyticsMeasurementId);
  }, [settings.googleAnalyticsMeasurementId]);

  useEffect(() => {
    if (!settings.faviconImage) return;
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (favicon) {
      favicon.removeAttribute('type');
      favicon.href = settings.faviconImage;
    }
  }, [settings.faviconImage]);

  const isAdmin = route.name === 'admin';
  useEffect(() => {
    if (isAdmin) return;
    // Defer third-party ad code until the page is interactive.
    let removeHead = () => {};
    let removeBody = () => {};
    const timer = window.setTimeout(() => {
      removeHead = injectTrustedHtml(settings.adsenseHeadCode || '', document.head, 'adsense-head');
      removeBody = injectTrustedHtml(settings.adsenseBodyCode || '', document.body, 'adsense-body');
    }, 1500);
    return () => {
      window.clearTimeout(timer);
      removeHead();
      removeBody();
    };
  }, [settings.adsenseHeadCode, settings.adsenseBodyCode, isAdmin]);

  const openCharter = useCallback(() => setCharterOpen(true), []);
  const updateCategories = useCallback((items: Category[]) => setCategories(sortCategories(items)), []);

  if (isAdmin) {
    return (
      <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm text-slate-500">Loading newsroom…</div>}>
        <AdminApp settings={settings} categories={categories} onSettingsChange={setSettings} onCategoriesChange={updateCategories} />
      </Suspense>
    );
  }

  let page: React.ReactNode;
  let activeCategory: string | undefined;
  switch (route.name) {
    case 'home':
      page = <HomePage settings={settings} categories={categories} />;
      break;
    case 'category':
      activeCategory = route.slug;
      page = <CategoryPage key={route.slug} slug={route.slug} settings={settings} categories={categories} />;
      break;
    case 'article':
      activeCategory = route.category;
      page = <ArticlePage key={route.slug} slug={route.slug} settings={settings} categories={categories} />;
      break;
    case 'search':
      page = <SearchPage query={route.query} settings={settings} categories={categories} />;
      break;
    default:
      page = <NotFoundPage settings={settings} />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <SiteHeader settings={settings} categories={categories} activeCategory={activeCategory} onOpenCharter={openCharter} />
      <main id="main" className="flex-1">{page}</main>
      <SiteFooter settings={settings} categories={categories} onOpenCharter={openCharter} />
      {charterOpen && (
        <Suspense fallback={null}>
          <EditorialCharterModal isOpen={charterOpen} onClose={() => setCharterOpen(false)} currentLang="en" />
        </Suspense>
      )}
    </div>
  );
}

export default App;
