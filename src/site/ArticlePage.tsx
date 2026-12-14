import React, { Fragment, Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Check, Clock, ExternalLink, Facebook, Link2, Linkedin, Twitter } from 'lucide-react';
import type { Article, ArticleImageAsset, Category, SiteSettings } from '../types';
import { ArticleCardData, consumeInitial, getArticle, listCards } from '../lib/api';
import { Link, articleHref, categoryHref, navigate } from '../lib/router';
import { categoryName, formatDate, relativeTime } from '../lib/format';
import { setHead, siteOrigin } from '../lib/head';
import { useInView } from '../lib/useInView';
import { BodyBlock, InlineSegment, paragraphize, parseBody, readingMinutes, toEmbedUrl } from '../shared/articleBody';
import { analytics } from '../utils/analytics';
import { SmartImage } from './SmartImage';
import { StoryCard } from './StoryCard';
import { VideoEmbed } from './VideoEmbed';
import { NotFoundPage } from './NotFoundPage';

const CommentsSection = lazy(() =>
  import('../components/CommentsSection').then((module) => ({ default: module.CommentsSection }))
);

type ArticlePageProps = {
  slug: string;
  settings: SiteSettings;
  categories: Category[];
};

function Inline({ segments }: { segments: InlineSegment[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.href) {
          return segment.href.startsWith('/') ? (
            <Link key={index} href={segment.href}>{segment.text}</Link>
          ) : (
            <a key={index} href={segment.href} target="_blank" rel="noopener nofollow">{segment.text}</a>
          );
        }
        return segment.bold ? <strong key={index}>{segment.text}</strong> : <Fragment key={index}>{segment.text}</Fragment>;
      })}
    </>
  );
}

const ReadAlso: React.FC<{ card: ArticleCardData }> = ({ card }) => (
  <aside className="not-prose my-7 rounded-lg border border-slate-200 bg-slate-50 p-4 font-sans" aria-label="Related story">
    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-brand-700">Read also</p>
    <Link
      href={articleHref(card.category, card.translations.en.slug)}
      className="mt-1 block text-base font-semibold leading-snug text-slate-900 hover:text-brand-700 no-underline"
    >
      {card.translations.en.title}
    </Link>
  </aside>
);

function renderBlocks(blocks: BodyBlock[], inlineReads: ArticleCardData[]) {
  let paragraphCount = 0;
  const insertAfter = [2, 6];
  return blocks.map((block, index) => {
    let element: React.ReactNode;
    if (block.type === 'ul') {
      element = (
        <ul key={index}>
          {block.items.map((item, itemIndex) => <li key={itemIndex}><Inline segments={item} /></li>)}
        </ul>
      );
    } else if (block.type === 'h2') {
      element = <h2 key={index}><Inline segments={block.inline} /></h2>;
    } else if (block.type === 'h3') {
      element = <h3 key={index}><Inline segments={block.inline} /></h3>;
    } else if (block.type === 'quote') {
      element = <blockquote key={index}><Inline segments={block.inline} /></blockquote>;
    } else {
      paragraphCount += 1;
      element = <p key={index}><Inline segments={block.inline} /></p>;
      const slot = insertAfter.indexOf(paragraphCount);
      if (slot >= 0 && inlineReads[slot] && index < blocks.length - 1) {
        return (
          <Fragment key={index}>
            {element}
            <ReadAlso card={inlineReads[slot]} />
          </Fragment>
        );
      }
    }
    return element;
  });
}

const ShareBar: React.FC<{ url: string; title: string; articleId: string }> = ({ url, title, articleId }) => {
  const [copied, setCopied] = useState(false);
  const button = 'inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-600 hover:border-slate-400 hover:text-slate-900 transition-colors';
  return (
    <div className="flex items-center gap-2" aria-label="Share this article">
      <a className={button} href={'https://twitter.com/intent/tweet?text=' + encodeURIComponent(title) + '&url=' + encodeURIComponent(url)} target="_blank" rel="noopener" aria-label="Share on X" onClick={() => analytics.trackShare('twitter', articleId)}>
        <Twitter className="h-4 w-4" />
      </a>
      <a className={button} href={'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url)} target="_blank" rel="noopener" aria-label="Share on Facebook" onClick={() => analytics.trackShare('facebook', articleId)}>
        <Facebook className="h-4 w-4" />
      </a>
      <a className={button} href={'https://www.linkedin.com/sharing/share-offsite/?url=' + encodeURIComponent(url)} target="_blank" rel="noopener" aria-label="Share on LinkedIn" onClick={() => analytics.trackShare('linkedin', articleId)}>
        <Linkedin className="h-4 w-4" />
      </a>
      <button
        type="button"
        className={button}
        aria-label="Copy link"
        onClick={() => {
          navigator.clipboard?.writeText(url).then(() => {
            setCopied(true);
            analytics.trackShare('clipboard', articleId);
            window.setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Link2 className="h-4 w-4" />}
      </button>
    </div>
  );
};

const LazyComments: React.FC<{ articleId: string }> = ({ articleId }) => {
  const { ref, inView } = useInView<HTMLDivElement>('400px 0px');
  return (
    <div ref={ref} className="min-h-24">
      {inView && (
        <Suspense fallback={<div className="skeleton h-24" />}>
          <CommentsSection articleId={articleId} currentLang="en" />
        </Suspense>
      )}
    </div>
  );
};

export const ArticlePage: React.FC<ArticlePageProps> = ({ slug, settings, categories }) => {
  const initialArticle = consumeInitial('article', 'article') as Article | undefined;
  const initialMatches = initialArticle?.translations?.en?.slug === slug;
  const [article, setArticle] = useState<Article | null>(initialMatches ? initialArticle! : null);
  const [related, setRelated] = useState<ArticleCardData[]>(initialMatches ? consumeInitial('article', 'related') || [] : []);
  const [moreInSection, setMoreInSection] = useState<ArticleCardData[]>([]);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (initialMatches) return;
    let cancelled = false;
    setArticle(null);
    setNotFound(false);
    getArticle(slug)
      .then((payload) => {
        if (cancelled) return;
        setArticle(payload.article);
        setRelated(payload.related || []);
      })
      .catch(() => !cancelled && setNotFound(true));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Same-section headlines for the sidebar and inline "Read also" links.
  useEffect(() => {
    if (!article) return;
    let cancelled = false;
    listCards({ category: article.category, limit: 8 })
      .then((cards) => {
        if (cancelled) return;
        const relatedIds = new Set(related.map((card) => card.id));
        setMoreInSection(cards.filter((card) => card.id !== article.id && !relatedIds.has(card.id)).slice(0, 6));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [article, related]);

  const t = article?.translations?.en;
  const section = article ? categoryName(categories, article.category) : '';
  const origin = siteOrigin(settings.siteUrl);
  const canonicalPath = article && t ? articleHref(article.category, t.slug) : '';

  // Keep the URL canonical if the visitor arrived via an id or an outdated category path.
  useEffect(() => {
    if (canonicalPath && window.location.pathname !== canonicalPath) navigate(canonicalPath, { replace: true });
  }, [canonicalPath]);

  useEffect(() => {
    if (!article || !t) return;
    const siteName = settings.names?.en || 'News Discover';
    const description = (t.metaDescription || t.executiveSummary || '').slice(0, 160);
    setHead({
      title: (t.seoTitle || t.title) + ' | ' + siteName,
      description,
      path: canonicalPath,
      origin: settings.siteUrl,
      robots: (article as any).seoNoIndex ? 'noindex, follow' : undefined,
      image: article.image,
      type: 'article',
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          headline: t.title.slice(0, 110),
          description,
          image: [article.image].filter(Boolean),
          datePublished: article.publishedAt,
          dateModified: article.updatedAt || article.publishedAt,
          mainEntityOfPage: origin + canonicalPath,
          articleSection: section,
          author: [{ '@type': 'Organization', name: article.byline || siteName }],
          publisher: { '@type': 'NewsMediaOrganization', name: siteName, url: origin + '/' },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: origin + '/' },
            { '@type': 'ListItem', position: 2, name: section, item: origin + categoryHref(article.category) },
            { '@type': 'ListItem', position: 3, name: t.title, item: origin + canonicalPath },
          ],
        },
      ],
    });
    analytics.trackArticleView(article.id, t.title, article.category, 'en');
    fetch('/api/articles/' + encodeURIComponent(article.id) + '/view', { method: 'POST', keepalive: true }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [article?.id]);

  const blocks = useMemo(() => {
    if (!t) return [];
    const parsed = parseBody(t.structuredBody || '');
    if (parsed.length) return parsed;
    return paragraphize(t.executiveSummary || article?.originalDescription || '').map(
      (text) => ({ type: 'p', inline: [{ text }], text }) as BodyBlock
    );
  }, [t, article?.originalDescription]);

  const gallery = useMemo(() => {
    if (!article) return [] as ArticleImageAsset[];
    const seen = new Set([article.image]);
    return (article.images || []).filter((asset) => {
      if (!asset?.url || seen.has(asset.url)) return false;
      seen.add(asset.url);
      return true;
    }).slice(0, 6);
  }, [article]);

  if (notFound) return <NotFoundPage settings={settings} />;

  if (!article || !t) {
    return (
      <div className="mx-auto max-w-3xl px-4 sm:px-6 py-8 space-y-4" aria-busy="true">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton h-10 w-full" />
        <div className="skeleton h-10 w-3/4" />
        <div className="skeleton h-5 w-full mt-4" />
        <div className="skeleton aspect-video w-full mt-6 rounded-lg" />
      </div>
    );
  }

  const shareUrl = origin + canonicalPath;
  const hasVideo = Boolean(toEmbedUrl(article.videoIframeUrl) || toEmbedUrl(article.videoUrl));
  const minutes = readingMinutes(t.structuredBody || t.executiveSummary);
  const tags = (t.tags && t.tags.length ? t.tags : t.keywords || []).slice(0, 8);
  const sourceUrl = /^https?:\/\//i.test(article.originalUrl || '') && !/newsdiscover\.org\/editorial\//.test(article.originalUrl)
    ? article.originalUrl
    : '';
  const updated = article.updatedAt && Math.abs(new Date(article.updatedAt).getTime() - new Date(article.publishedAt).getTime()) > 30 * 60 * 1000;

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6">
      <div className="grid gap-10 lg:grid-cols-12 pt-5 sm:pt-8">
        <article className="lg:col-span-8 min-w-0" itemScope itemType="https://schema.org/NewsArticle">
          <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
            <Link href="/" className="hover:text-slate-900">Home</Link>
            <span className="mx-1.5" aria-hidden="true">›</span>
            <Link href={categoryHref(article.category)} className="font-semibold text-brand-700 hover:underline">{section}</Link>
          </nav>

          <header className="mt-3 max-w-3xl">
            {article.isBreaking && <span className="kicker">Breaking news</span>}
            <h1 className="headline text-[1.9rem] leading-[1.15] sm:text-[2.6rem] lg:text-[2.9rem]" itemProp="headline">
              {t.title}
            </h1>
            {t.executiveSummary && (
              <p className="mt-4 text-lg sm:text-xl leading-relaxed text-slate-600" itemProp="description">
                {t.executiveSummary}
              </p>
            )}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-y border-slate-200 py-3">
              <div className="text-sm text-slate-600">
                <div className="font-semibold text-slate-900">{article.byline || (settings.names?.en || 'News Discover') + ' Desk'}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                  <time dateTime={article.publishedAt} itemProp="datePublished">{formatDate(article.publishedAt)}</time>
                  {updated && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Updated <time dateTime={article.updatedAt} itemProp="dateModified">{relativeTime(article.updatedAt)}</time></span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" aria-hidden="true" />{minutes} min read</span>
                </div>
              </div>
              <ShareBar url={shareUrl} title={t.title} articleId={article.id} />
            </div>
          </header>

          {hasVideo ? (
            <VideoEmbed url={article.videoUrl} iframeUrl={article.videoIframeUrl} poster={article.videoThumbnail || article.image} title={t.title} />
          ) : (
            <figure className="my-6">
              <div className="relative aspect-[16/9] overflow-hidden rounded-lg">
                <SmartImage src={article.image} alt={t.imageAlt || t.title} priority sizes="(min-width: 1024px) 800px, 100vw" className="absolute inset-0 h-full w-full" />
              </div>
              {(t.imageAlt || article.imageCredit) && (
                <figcaption className="mt-2 text-xs text-slate-500">
                  {t.imageAlt && t.imageAlt !== t.title ? t.imageAlt + ' ' : ''}
                  {article.imageCredit && <span className="text-slate-400">Image: {article.imageCredit === 'Upstream editorial image' ? article.originalSource || article.imageCredit : article.imageCredit}</span>}
                </figcaption>
              )}
            </figure>
          )}

          <div className="article-body max-w-[42rem]" itemProp="articleBody">
            {renderBlocks(blocks, moreInSection)}
          </div>

          {gallery.length > 0 && (
            <section aria-label="More images" className="mt-8 max-w-[42rem]">
              <h2 className="text-xs font-bold uppercase tracking-[0.15em] text-slate-500 mb-3">In pictures</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {gallery.map((asset, index) => (
                  <figure key={asset.url + index} className="relative aspect-[4/3] overflow-hidden rounded-md">
                    <SmartImage src={asset.url} alt={asset.alt || asset.caption || t.title} className="absolute inset-0 h-full w-full" sizes="240px" />
                  </figure>
                ))}
              </div>
            </section>
          )}

          {sourceUrl && (
            <div className="mt-8 max-w-[42rem] rounded-lg border border-slate-200 p-4 text-sm text-slate-600 flex flex-wrap items-center justify-between gap-3">
              <span>
                Originally reported by <strong className="text-slate-900">{article.originalSource || 'the original publisher'}</strong>.
              </span>
              <a href={sourceUrl} target="_blank" rel="noopener nofollow" className="inline-flex items-center gap-1.5 font-semibold text-brand-700 hover:underline">
                Read the source <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          )}

          {tags.length > 0 && (
            <div className="mt-6 max-w-[42rem] flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.15em] text-slate-500 me-1">Topics</span>
              {tags.map((tag) => (
                <Link
                  key={tag}
                  href={'/search?q=' + encodeURIComponent(tag)}
                  className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                >
                  {tag}
                </Link>
              ))}
            </div>
          )}

          {t.faq && t.faq.length > 0 && (
            <section aria-labelledby="faq-heading" className="mt-10 max-w-[42rem]">
              <h2 id="faq-heading" className="section-title mb-3">Key questions</h2>
              <div className="divide-y divide-slate-200 border-y border-slate-200">
                {t.faq.map((item, index) => (
                  <details key={index} className="group py-3">
                    <summary className="cursor-pointer list-none flex items-start justify-between gap-3 font-semibold text-slate-900">
                      {item.question}
                      <span className="text-brand-600 transition-transform group-open:rotate-45 text-xl leading-none" aria-hidden="true">+</span>
                    </summary>
                    <p className="mt-2 text-slate-600 leading-relaxed">{item.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          <div className="mt-8 max-w-[42rem] flex items-center justify-between gap-4 border-t border-slate-200 pt-5">
            <Link href={categoryHref(article.category)} className="text-sm font-bold text-brand-700 hover:underline">
              ← More {section} news
            </Link>
            <ShareBar url={shareUrl} title={t.title} articleId={article.id} />
          </div>
        </article>

        <aside className="lg:col-span-4" aria-label={'More in ' + section}>
          <div className="lg:sticky lg:top-32 lg:border-l lg:border-slate-200 lg:pl-8">
            <h2 className="section-title mb-4">More in {section}</h2>
            {moreInSection.length === 0 ? (
              <div className="space-y-4">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="skeleton h-16" />)}</div>
            ) : (
              <ol className="space-y-4">
                {moreInSection.map((card, index) => (
                  <li key={card.id} className="border-b border-slate-100 pb-4 last:border-0">
                    <StoryCard article={card} variant="headline" index={index} />
                  </li>
                ))}
              </ol>
            )}
            <Link
              href={categoryHref(article.category)}
              className="mt-4 inline-flex rounded-full border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:border-brand-600 hover:text-brand-700"
            >
              View all {section}
            </Link>
          </div>
        </aside>
      </div>

      {related.length > 0 && (
        <section aria-labelledby="suggested-heading" className="mt-12 border-t-2 border-slate-900 pt-6">
          <h2 id="suggested-heading" className="section-title mb-5">Suggested for you</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-6 sm:gap-x-6">
            {related.slice(0, 4).map((card) => (
              <StoryCard key={card.id} article={card} categoryLabel={categoryName(categories, card.category)} />
            ))}
          </div>
        </section>
      )}

      <section className="mt-12 max-w-3xl">
        <LazyComments articleId={article.id} />
      </section>
    </div>
  );
};
