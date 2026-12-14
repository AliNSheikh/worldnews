import React, { useEffect, useState } from 'react';
import { Menu, Search, X, Rss } from 'lucide-react';
import type { Category, SiteSettings } from '../types';
import { Link, categoryHref, navigate } from '../lib/router';

type SiteHeaderProps = {
  settings: SiteSettings;
  categories: Category[];
  activeCategory?: string;
  onOpenCharter: () => void;
};

export const SiteHeader: React.FC<SiteHeaderProps> = ({ settings, categories, activeCategory, onOpenCharter }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const siteName = settings.names?.en || 'News Discover';
  const visible = categories.filter((category) => category.isVisible !== false && category.inNavigation !== false);
  const today = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date());

  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [menuOpen]);

  const submitSearch = (event: React.FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    navigate('/search' + (q ? '?q=' + encodeURIComponent(q) : ''));
    setMenuOpen(false);
  };

  const navLink = (slug: string | null, label: string) => {
    const active = slug === null ? !activeCategory : activeCategory === slug;
    return (
      <Link
        key={slug || 'home'}
        href={slug ? categoryHref(slug) : '/'}
        aria-current={active ? 'page' : undefined}
        className={`relative shrink-0 px-3 py-3 text-[0.9rem] font-semibold transition-colors ${
          active ? 'text-brand-700' : 'text-slate-700 hover:text-slate-950'
        }`}
      >
        {label}
        {active && <span className="absolute inset-x-3 bottom-0 h-[3px] rounded-t bg-brand-600" />}
      </Link>
    );
  };

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85 border-b border-slate-200">
      <div className="hidden md:block border-b border-slate-100">
        <div className="mx-auto max-w-7xl px-6 h-8 flex items-center justify-between text-xs text-slate-500">
          <span>{today}</span>
          <div className="flex items-center gap-4">
            <button type="button" onClick={onOpenCharter} className="hover:text-slate-900">
              Editorial standards
            </button>
            <a href="/rss.xml" className="inline-flex items-center gap-1 hover:text-slate-900">
              <Rss className="h-3.5 w-3.5" aria-hidden="true" /> RSS
            </a>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            className="md:hidden -ms-1 p-2 rounded-md text-slate-700 hover:bg-slate-100"
            aria-label="Open sections menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
          >
            <Menu className="h-5 w-5" />
          </button>
          <Link href="/" className="flex items-center gap-2 min-w-0" aria-label={siteName + ' home'}>
            {settings.logoImage ? (
              <img src={settings.logoImage} alt={siteName} className="h-8 sm:h-10 w-auto max-w-[200px] object-contain" />
            ) : (
              <>
                <img src="/icon.svg" alt="" width={32} height={32} className="h-7 w-7 sm:h-8 sm:w-8" />
                <span className="headline text-[1.35rem] sm:text-[1.7rem] leading-none tracking-tight truncate">{siteName}</span>
              </>
            )}
          </Link>
        </div>

        <form onSubmit={submitSearch} role="search" className="hidden md:flex items-center">
          <label htmlFor="header-search" className="sr-only">Search news</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input
              id="header-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search news"
              className="w-64 lg:w-72 rounded-full border border-slate-200 bg-slate-50 py-2 pl-9 pr-4 text-sm outline-none transition focus:border-slate-400 focus:bg-white"
            />
          </div>
        </form>
        <Link href="/search" className="md:hidden p-2 rounded-md text-slate-700 hover:bg-slate-100" aria-label="Search">
          <Search className="h-5 w-5" />
        </Link>
      </div>

      <nav aria-label="Sections" className="mx-auto max-w-7xl px-1 sm:px-4">
        <div className="flex overflow-x-auto no-scrollbar -mb-px">
          {navLink(null, 'Top stories')}
          {visible.map((category) => navLink(category.slug, category.names?.en || category.slug))}
        </div>
      </nav>

      {menuOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Sections">
          <button type="button" className="absolute inset-0 bg-slate-950/40" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[85%] max-w-xs bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-200">
              <span className="headline text-xl">{siteName}</span>
              <button type="button" onClick={() => setMenuOpen(false)} className="p-2 rounded-md hover:bg-slate-100" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={submitSearch} role="search" className="p-4 border-b border-slate-100">
              <label htmlFor="drawer-search" className="sr-only">Search news</label>
              <input
                id="drawer-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search news"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-slate-400"
              />
            </form>
            <ul className="flex-1 overflow-y-auto py-2">
              <li>
                <Link href="/" onClick={() => setMenuOpen(false)} className="block px-5 py-3 font-semibold text-slate-800 hover:bg-slate-50">
                  Top stories
                </Link>
              </li>
              {visible.map((category) => (
                <li key={category.id}>
                  <Link
                    href={categoryHref(category.slug)}
                    onClick={() => setMenuOpen(false)}
                    className={`block px-5 py-3 font-semibold hover:bg-slate-50 ${activeCategory === category.slug ? 'text-brand-700' : 'text-slate-800'}`}
                  >
                    {category.names?.en || category.slug}
                  </Link>
                </li>
              ))}
            </ul>
            <div className="border-t border-slate-200 p-4 text-sm text-slate-600 space-y-2">
              <button type="button" onClick={() => { setMenuOpen(false); onOpenCharter(); }} className="block hover:text-slate-900">
                Editorial standards
              </button>
              <a href="/rss.xml" className="block hover:text-slate-900">RSS feed</a>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
