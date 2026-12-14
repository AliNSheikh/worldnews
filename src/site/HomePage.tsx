import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { Category, SiteSettings } from '../types';
import { ArticleCardData, consumeInitial, listCards } from '../lib/api';
import { Link, categoryHref } from '../lib/router';
import { setHead, siteOrigin } from '../lib/head';
import { useInView, useInfiniteSentinel } from '../lib/useInView';
import { useMedia } from '../lib/useMedia';
import { CardSkeleton, StoryCard } from './StoryCard';

const PromotionalHero = lazy(() =>
  import('../components/PromotionalHero').then((module) => ({ default: module.PromotionalHero }))
);

const TOP_COUNT = 13;
const SECTION_COUNT = 7;
const FEED_PAGE = 12;
const FEED_MAX = 120;

type HomePageProps = {
  settings: SiteSettings;
  categories: Category[];
};

const CategorySection: React.FC<{ category: Category; exclude: Set<string> }> = ({ category, exclude }) => {
  const { ref, inView } = useInView<HTMLElement>('700px 0px');
  const [items, setItems] = useState<ArticleCardData[] | null>(null);

  useEffect(() => {
    if (!inView || items) return;
    let cancelled = false;
    // Fetch a few extra so stories already shown in "Top stories" can be skipped.
    listCards({ category: category.slug, limit: SECTION_COUNT + 4 })
      .then((cards) => {
        if (!cancelled) setItems(cards.filter((card) => !exclude.has(card.id)).slice(0, SECTION_COUNT));
      })
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, [inView, items, category.slug, exclude]);

  if (items && items.length === 0) return null;
  const name = category.names?.en || category.slug;
  const [featured, ...rest] = items || [];

  return (
    <section ref={ref} aria-labelledby={'section-' + category.slug} className="pt-8 sm:pt-10">
      <div className="flex items-end justify-between gap-4 border-b border-slate-200 pb-3 mb-5">
        <h2 id={'section-' + category.slug} className="section-title">
          <Link href={categoryHref(category.slug)} className="hover:text-brand-700">{name}</Link>
        </h2>
        <Link
          href={categoryHref(category.slug)}
          className="inline-flex items-center gap-1 rounded-full border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-brand-600 hover:text-brand-700 transition-colors"
          aria-label={'View all ' + name + ' news'}
        >
          View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
      {!items ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5"><CardSkeleton /></div>
          <div className="lg:col-span-7 grid gap-5 sm:grid-cols-2">
            {Array.from({ length: 6 }).map((_, index) => <CardSkeleton key={index} variant="compact" />)}
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5">
            {featured && <StoryCard article={featured} variant="feature" showCategory={false} />}
          </div>
          <div className="lg:col-span-7 grid gap-x-6 gap-y-5 sm:grid-cols-2 content-start">
            {rest.map((card) => (
              <div key={card.id} className="border-t border-slate-100 pt-4 first:border-0 first:pt-0 sm:[&:nth-child(2)]:border-0 sm:[&:nth-child(2)]:pt-0">
                <StoryCard article={card} variant="compact" showCategory={false} />
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};

export const HomePage: React.FC<HomePageProps> = ({ settings, categories }) => {
  const [top, setTop] = useState<ArticleCardData[] | null>(() => consumeInitial('home', 'latest') || null);
  const [feed, setFeed] = useState<ArticleCardData[]>([]);
  const [feedDone, setFeedDone] = useState(false);
  const [feedLoading, setFeedLoading] = useState(false);
  const wide = useMedia('(min-width: 640px)', true);
  const labels = useMemo(() => new Map(categories.map((c) => [c.slug, c.names?.en || c.slug])), [categories]);

  useEffect(() => {
    if (top) return;
    listCards({ limit: TOP_COUNT }).then(setTop).catch(() => setTop([]));
  }, [top]);

  useEffect(() => {
    const siteName = settings.names?.en || 'News Discover';
    const origin = siteOrigin(settings.siteUrl);
    setHead({
      title: settings.homepageSeoTitle || siteName + ' | Latest World News, Politics, Business & Tech',
      description: settings.homepageSeoDescription || settings.descriptions?.en || 'Latest international news.',
      path: '/',
      origin: settings.siteUrl,
      image: siteOrigin(settings.siteUrl) + '/og-default.png',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: siteName,
          url: origin + '/',
          potentialAction: {
            '@type': 'SearchAction',
            target: { '@type': 'EntryPoint', urlTemplate: origin + '/search?q={search_term_string}' },
            'query-input': 'required name=search_term_string',
          },
        },
      ],
    });
  }, [settings, top]);

  const topIds = useMemo(() => new Set((top || []).map((card) => card.id)), [top]);
  const sections = categories.filter((category) => category.isVisible !== false);
  const slides = (settings.heroSlides || []).filter((slide) => slide.enabled && slide.mediaUrl);

  const loadFeed = () => {
    if (feedLoading || feedDone || !top) return;
    setFeedLoading(true);
    listCards({ limit: FEED_PAGE, offset: TOP_COUNT + feed.length })
      .then((cards) => {
        setFeed((current) => {
          const seen = new Set([...current.map((c) => c.id), ...topIds]);
          return [...current, ...cards.filter((card) => !seen.has(card.id))];
        });
        if (cards.length < FEED_PAGE || TOP_COUNT + feed.length + cards.length >= FEED_MAX) setFeedDone(true);
      })
      .catch(() => setFeedDone(true))
      .finally(() => setFeedLoading(false));
  };
  const sentinel = useInfiniteSentinel<HTMLDivElement>(loadFeed, Boolean(top) && !feedDone, feed.length);

  if (!top) {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 py-6 grid gap-6 lg:grid-cols-12" aria-busy="true">
        <div className="lg:col-span-6"><CardSkeleton /></div>
        <div className="lg:col-span-3 space-y-6"><CardSkeleton /><CardSkeleton /></div>
        <div className="lg:col-span-3 space-y-4">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton h-12" />)}</div>
      </div>
    );
  }

  const [lead, ...others] = top;
  const middle = others.slice(0, 2);
  const latest = others.slice(2, 8);
  const row = others.slice(8, 12);

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6">
      <h1 className="sr-only">{settings.homepageSeoTitle || (settings.names?.en || 'News Discover') + ': latest world news'}</h1>

      {slides.length > 0 && (
        <Suspense fallback={null}>
          <div className="pt-5"><PromotionalHero slides={slides} currentLang="en" /></div>
        </Suspense>
      )}

      {lead ? (
        <section aria-label="Top stories" className="pt-5 sm:pt-7">
          <div className="grid gap-6 lg:gap-8 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <StoryCard article={lead} variant="lead" categoryLabel={labels.get(lead.category)} priority />
            </div>
            <div className="lg:col-span-3 grid gap-5 sm:grid-cols-2 lg:grid-cols-1 content-start lg:border-l lg:border-slate-200 lg:pl-8">
              {middle.map((card, index) => (
                wide ? (
                  <StoryCard key={card.id} article={card} categoryLabel={labels.get(card.category)} showSummary priority={index === 0} />
                ) : (
                  <div key={card.id} className="border-t border-slate-100 pt-4">
                    <StoryCard article={card} variant="compact" categoryLabel={labels.get(card.category)} />
                  </div>
                )
              ))}
            </div>
            <aside className="lg:col-span-3 lg:border-l lg:border-slate-200 lg:pl-8" aria-labelledby="latest-heading">
              <h2 id="latest-heading" className="section-title mb-4">Latest</h2>
              <ol className="space-y-4">
                {latest.map((card, index) => (
                  <li key={card.id} className="border-b border-slate-100 pb-4 last:border-0">
                    <StoryCard article={card} variant="headline" index={index} />
                  </li>
                ))}
              </ol>
            </aside>
          </div>
          {row.length > 0 && (
            <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-6 sm:gap-x-6 border-t border-slate-200 pt-6">
              {row.map((card) => (
                <StoryCard key={card.id} article={card} categoryLabel={labels.get(card.category)} />
              ))}
            </div>
          )}
        </section>
      ) : (
        <p className="py-24 text-center text-slate-500">No stories have been published yet. Please check back soon.</p>
      )}

      {sections.map((category) => (
        <CategorySection key={category.id} category={category} exclude={topIds} />
      ))}

      {lead && (
        <section aria-labelledby="more-heading" className="pt-10">
          <h2 id="more-heading" className="section-title border-b border-slate-200 pb-3 mb-5">More news</h2>
          <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
            {feed.map((card) => (
              <div key={card.id} className="border-b border-slate-100 pb-5">
                <StoryCard article={card} variant="compact" categoryLabel={labels.get(card.category)} />
              </div>
            ))}
            {feedLoading && Array.from({ length: 4 }).map((_, i) => <CardSkeleton key={'s' + i} variant="compact" />)}
          </div>
          <div ref={sentinel} className="h-1" aria-hidden="true" />
          {feedDone && (
            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {sections.map((category) => (
                <Link
                  key={category.id}
                  href={categoryHref(category.slug)}
                  className="rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:border-brand-600 hover:text-brand-700"
                >
                  More {category.names?.en || category.slug}
                </Link>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
