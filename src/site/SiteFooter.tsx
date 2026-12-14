import React from 'react';
import type { Category, SiteSettings } from '../types';
import { Link, categoryHref } from '../lib/router';

type SiteFooterProps = {
  settings: SiteSettings;
  categories: Category[];
  onOpenCharter: () => void;
};

export const SiteFooter: React.FC<SiteFooterProps> = ({ settings, categories, onOpenCharter }) => {
  const siteName = settings.names?.en || 'News Discover';
  const socials = Object.entries(settings.socialLinks || {}).filter(([, url]) => /^https?:\/\//i.test(String(url || '')));
  return (
    <footer className="mt-16 bg-slate-950 text-slate-300">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-12 grid gap-10 md:grid-cols-12">
        <div className="md:col-span-4">
          <Link href="/" className="inline-flex items-center gap-2">
            <img src="/icon.svg" alt="" width={32} height={32} className="h-8 w-8" />
            <span className="headline text-2xl !text-white">{siteName}</span>
          </Link>
          <p className="mt-3 text-sm leading-relaxed text-slate-400 max-w-sm">
            {settings.footerText?.en || settings.descriptions?.en || 'Independent, source-linked coverage of world news, politics, business, technology, health, sport and culture.'}
          </p>
          {socials.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-3 text-sm">
              {socials.map(([network, url]) => (
                <a key={network} href={String(url)} rel="noopener" target="_blank" className="capitalize hover:text-white">
                  {network}
                </a>
              ))}
            </div>
          )}
        </div>
        <nav aria-label="Footer sections" className="md:col-span-5">
          <h2 className="text-xs font-bold uppercase tracking-[0.15em] text-slate-500">Sections</h2>
          <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
            {categories
              .filter((category) => category.isVisible !== false)
              .map((category) => (
                <li key={category.id}>
                  <Link href={categoryHref(category.slug)} className="hover:text-white">
                    {category.names?.en || category.slug}
                  </Link>
                </li>
              ))}
          </ul>
        </nav>
        <div className="md:col-span-3">
          <h2 className="text-xs font-bold uppercase tracking-[0.15em] text-slate-500">About</h2>
          <ul className="mt-4 space-y-2.5 text-sm">
            <li>
              <button type="button" onClick={onOpenCharter} className="hover:text-white">Editorial standards</button>
            </li>
            {settings.contactInfo?.email && (
              <li>
                <a href={'mailto:' + settings.contactInfo.email} className="hover:text-white">Contact the newsroom</a>
              </li>
            )}
            <li><a href="/rss.xml" className="hover:text-white">RSS feed</a></li>
            <li><a href="/sitemap.xml" className="hover:text-white">Sitemap</a></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-800">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-5 text-xs text-slate-500 flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} {siteName}. All rights reserved.</span>
          <span>Every story links to its original source.</span>
        </div>
      </div>
    </footer>
  );
};
