import React, { useEffect, useState } from 'react';
import type { SiteSettings } from '../types';
import { ArticleCardData, consumeInitial, listCards } from '../lib/api';
import { Link } from '../lib/router';
import { setHead } from '../lib/head';
import { StoryCard } from './StoryCard';

export const NotFoundPage: React.FC<{ settings: SiteSettings }> = ({ settings }) => {
  const [latest, setLatest] = useState<ArticleCardData[]>(() => consumeInitial('notfound', 'latest') || []);
  useEffect(() => {
    setHead({
      title: 'Page not found | ' + (settings.names?.en || 'News Discover'),
      description: 'The page you are looking for could not be found.',
      path: window.location.pathname,
      origin: settings.siteUrl,
      robots: 'noindex, follow',
    });
    if (!latest.length) listCards({ limit: 4 }).then(setLatest).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 py-14">
      <div className="max-w-xl">
        <p className="kicker">Error 404</p>
        <h1 className="headline mt-2 text-4xl">We couldn’t find that page</h1>
        <p className="mt-3 text-slate-600">The story may have moved or the link may be mistyped. Here’s what’s new instead.</p>
        <Link href="/" className="mt-6 inline-flex rounded-full bg-slate-900 px-5 py-2.5 text-sm font-bold text-white hover:bg-brand-700">
          Go to the homepage
        </Link>
      </div>
      {latest.length > 0 && (
        <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-6">
          {latest.slice(0, 4).map((card) => <StoryCard key={card.id} article={card} />)}
        </div>
      )}
    </div>
  );
};
