import React, { useEffect, useState } from 'react';
import type { Category, SiteSettings } from '../types';
import { ArticleCardData, consumeInitial, listCards } from '../lib/api';
import { Link, articleHref, categoryHref } from '../lib/router';
import { setHead, siteOrigin } from '../lib/head';
import { useInfiniteSentinel } from '../lib/useInView';
import { useMedia } from '../lib/useMedia';
import { CardSkeleton, StoryCard } from './StoryCard';
import { NotFoundPage } from './NotFoundPage';

const PAGE = 12;

type CategoryPageProps = {
  slug: string;
  settings: SiteSettings;
  categories: Category[];
};

export const CategoryPage: React.FC<CategoryPageProps> = ({ slug, settings, categories }) => {
  const category = categories.find((item) => item.slug === slug);
  const initial = consumeInitial('category', 'category') === slug ? consumeInitial('category', 'items') : undefined;
  const [items, setItems] = useState<ArticleCardData[]>(initial || []);
  const [loading, setLoading] = useState(!initial);
  const [done, setDone] = useState(Boolean(initial && initial.length < PAGE));
  const [failed, setFailed] = useState(false);
  const isDesktop = useMedia('(min-width: 640px)', true);

  useEffect(() => {
    if (initial) return;
    setItems([]);
    setDone(false);
    setFailed(false);
    setLoading(true);
    let cancelled = false;
    listCards({ category: slug, limit: PAGE })
      .then((cards) => {
        if (cancelled) return;
        setItems(cards);
        setDone(cards.length < PAGE);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  useEffect(() => {
    if (!category) return;
    const siteName = settings.names?.en || 'News Discover';
    const name = category.names?.en || category.slug;
    const origin = siteOrigin(settings.siteUrl);
    setHead({
      title: category.seoTitle || name + ' News: Latest ' + name + ' Headlines Today | ' + siteName,
      description:
        category.seoDescription || category.descriptions?.en || 'The latest ' + name.toLowerCase() + ' news, updates and analysis from ' + siteName + '.',
      path: categoryHref(category.slug),
      origin: settings.siteUrl,
      robots: category.seoNoIndex ? 'noindex, follow' : undefined,
      image: items[0]?.image,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: origin + '/' },
            { '@type': 'ListItem', position: 2, name, item: origin + categoryHref(category.slug) },
          ],
        },
        {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          itemListElement: items.slice(0, 12).map((card, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            url: origin + articleHref(card.category, card.translations.en.slug),
          })),
        },
      ],
    });
  }, [category, settings, items.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = () => {
    if (loading || done) return;
    setLoading(true);
    listCards({ category: slug, limit: PAGE, offset: items.length })
      .then((cards) => {
        setItems((current) => {
          const seen = new Set(current.map((card) => card.id));
          return [...current, ...cards.filter((card) => !seen.has(card.id))];
        });
        if (cards.length < PAGE) setDone(true);
      })
      .catch(() => setDone(true))
      .finally(() => setLoading(false));
  };
  const sentinel = useInfiniteSentinel<HTMLDivElement>(loadMore, items.length > 0 && !done, items.length);

  if (!category && categories.length > 0) return <NotFoundPage settings={settings} />;

  const name = category?.names?.en || slug;
  const [lead, second, third, ...rest] = items;
  const others = categories.filter((item) => item.isVisible !== false && item.slug !== slug);

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6">
      <div className="pt-6 sm:pt-8 pb-5 border-b border-slate-200">
        <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
          <Link href="/" className="hover:text-slate-900">Home</Link>
          <span className="mx-1.5" aria-hidden="true">›</span>
          <span className="text-slate-700">{name}</span>
        </nav>
        <h1 className="headline mt-2 text-3xl sm:text-[2.6rem] leading-tight">{name} News</h1>
        {category?.descriptions?.en && (
          <p className="mt-2 max-w-2xl text-slate-600 sm:text-lg">{category.descriptions.en}</p>
        )}
      </div>

      {failed && <p className="py-16 text-center text-slate-500">We couldn’t load this section. Please refresh the page.</p>}

      {!failed && items.length === 0 && loading && (
        <div className="pt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {Array.from({ length: 6 }).map((_, index) => <CardSkeleton key={index} />)}
        </div>
      )}

      {!failed && !loading && items.length === 0 && (
        <p className="py-16 text-center text-slate-500">No {name.toLowerCase()} stories yet. Please check back soon.</p>
      )}

      {lead && (
        <section aria-label={'Top ' + name + ' stories'} className="pt-6 grid gap-6 lg:gap-8 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <StoryCard article={lead} variant="lead" showCategory={false} priority />
          </div>
          <div className="lg:col-span-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-1 content-start lg:border-l lg:border-slate-200 lg:pl-8">
            {[second, third].filter(Boolean).map((card) =>
              isDesktop ? (
                <StoryCard key={card.id} article={card} showCategory={false} showSummary />
              ) : (
                <div key={card.id} className="border-t border-slate-100 pt-4">
                  <StoryCard article={card} variant="compact" showCategory={false} />
                </div>
              )
            )}
          </div>
        </section>
      )}

      {rest.length > 0 && (
        <section aria-label={'More ' + name + ' news'} className="mt-8 border-t border-slate-200 pt-6">
          <h2 className="section-title mb-5">Latest {name}</h2>
          {isDesktop ? (
            <div className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
              {rest.map((card) => <StoryCard key={card.id} article={card} showCategory={false} />)}
              {loading && Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={'s' + i} />)}
            </div>
          ) : (
            <div className="space-y-5">
              {rest.map((card) => (
                <div key={card.id} className="border-b border-slate-100 pb-5">
                  <StoryCard article={card} variant="compact" showCategory={false} />
                </div>
              ))}
              {loading && Array.from({ length: 3 }).map((_, i) => <CardSkeleton key={'s' + i} variant="compact" />)}
            </div>
          )}
        </section>
      )}
      <div ref={sentinel} className="h-1" aria-hidden="true" />
      {done && items.length > PAGE && (
        <p className="mt-8 text-center text-sm text-slate-500">You’re all caught up on {name}.</p>
      )}

      {others.length > 0 && (
        <nav aria-label="Other sections" className="mt-12 border-t border-slate-200 pt-6">
          <h2 className="text-xs font-bold uppercase tracking-[0.15em] text-slate-500 mb-3">Explore more sections</h2>
          <div className="flex flex-wrap gap-2">
            {others.map((item) => (
              <Link
                key={item.id}
                href={categoryHref(item.slug)}
                className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:border-brand-600 hover:text-brand-700"
              >
                {item.names?.en || item.slug}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
};
