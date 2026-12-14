import React, { useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { Category, SiteSettings } from '../types';
import { ArticleCardData, listCards } from '../lib/api';
import { navigate } from '../lib/router';
import { categoryName } from '../lib/format';
import { setHead } from '../lib/head';
import { useInfiniteSentinel } from '../lib/useInView';
import { CardSkeleton, StoryCard } from './StoryCard';

const PAGE = 12;

export const SearchPage: React.FC<{ query: string; settings: SiteSettings; categories: Category[] }> = ({ query, settings, categories }) => {
  const [input, setInput] = useState(query);
  const [items, setItems] = useState<ArticleCardData[]>([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setInput(query);
    setHead({
      title: (query ? 'Search: ' + query : 'Search') + ' | ' + (settings.names?.en || 'News Discover'),
      description: 'Search News Discover coverage.',
      path: '/search',
      origin: settings.siteUrl,
      robots: 'noindex, follow',
    });
    if (!query) {
      inputRef.current?.focus();
      setItems([]);
      setDone(true);
      return;
    }
    let cancelled = false;
    setItems([]);
    setDone(false);
    setLoading(true);
    listCards({ search: query, limit: PAGE })
      .then((cards) => {
        if (cancelled) return;
        setItems(cards);
        setDone(cards.length < PAGE);
      })
      .catch(() => !cancelled && setDone(true))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query, settings]);

  const loadMore = () => {
    if (loading || done || !query) return;
    setLoading(true);
    listCards({ search: query, limit: PAGE, offset: items.length })
      .then((cards) => {
        setItems((current) => [...current, ...cards.filter((card) => !current.some((c) => c.id === card.id))]);
        if (cards.length < PAGE) setDone(true);
      })
      .catch(() => setDone(true))
      .finally(() => setLoading(false));
  };
  const sentinel = useInfiniteSentinel<HTMLDivElement>(loadMore, items.length > 0 && !done, items.length);

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-8">
      <h1 className="headline text-3xl">Search</h1>
      <form
        role="search"
        className="mt-4 relative"
        onSubmit={(event) => {
          event.preventDefault();
          navigate('/search?q=' + encodeURIComponent(input.trim()));
        }}
      >
        <label htmlFor="search-page-input" className="sr-only">Search news</label>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
        <input
          id="search-page-input"
          ref={inputRef}
          type="search"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Search headlines, topics or sources"
          className="w-full rounded-full border border-slate-300 py-3 pl-12 pr-4 text-base outline-none focus:border-slate-500"
        />
      </form>
      {query && !loading && items.length === 0 && (
        <p className="mt-10 text-slate-500">No stories match “{query}”. Try a shorter or different term.</p>
      )}
      <div className="mt-8 space-y-5">
        {items.map((card) => (
          <div key={card.id} className="border-b border-slate-100 pb-5">
            <StoryCard article={card} variant="compact" categoryLabel={categoryName(categories, card.category)} />
          </div>
        ))}
        {loading && Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={i} variant="compact" />)}
      </div>
      <div ref={sentinel} className="h-1" aria-hidden="true" />
    </div>
  );
};
