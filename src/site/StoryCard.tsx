import React from 'react';
import { PlayCircle } from 'lucide-react';
import { Link, articleHref, categoryHref } from '../lib/router';
import { relativeTime } from '../lib/format';
import type { ArticleCardData } from '../lib/api';
import { SmartImage } from './SmartImage';

type Variant = 'lead' | 'feature' | 'standard' | 'compact' | 'headline';

type StoryCardProps = {
  article: ArticleCardData;
  variant?: Variant;
  categoryLabel?: string;
  showCategory?: boolean;
  showSummary?: boolean;
  priority?: boolean;
  index?: number;
};

const Meta: React.FC<{ article: ArticleCardData; className?: string }> = ({ article, className = '' }) => (
  <div className={`flex items-center gap-1.5 text-xs text-slate-500 ${className}`}>
    {article.originalSource && <span className="truncate max-w-[55%] font-medium text-slate-600">{article.originalSource}</span>}
    {article.originalSource && <span aria-hidden="true">·</span>}
    <time dateTime={article.publishedAt}>{relativeTime(article.publishedAt)}</time>
  </div>
);

const VideoBadge: React.FC<{ show?: boolean }> = ({ show }) =>
  show ? (
    <span className="absolute left-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
      <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" /> Video
    </span>
  ) : null;

export const StoryCard: React.FC<StoryCardProps> = ({
  article,
  variant = 'standard',
  categoryLabel,
  showCategory = true,
  showSummary = false,
  priority = false,
  index,
}) => {
  const t = article.translations.en;
  const href = articleHref(article.category, t.slug);
  const kicker = showCategory && categoryLabel ? (
    <Link href={categoryHref(article.category)} className="kicker hover:underline">
      {article.isBreaking ? 'Breaking · ' : ''}
      {categoryLabel}
    </Link>
  ) : article.isBreaking ? (
    <span className="kicker">Breaking</span>
  ) : null;

  if (variant === 'lead') {
    return (
      <article className="group">
        <Link href={href} className="block relative overflow-hidden rounded-lg aspect-[16/10] sm:aspect-[16/9]" tabIndex={-1} aria-hidden="true">
          <SmartImage
            src={article.image}
            alt={t.imageAlt || t.title}
            priority={priority}
            sizes="(min-width: 1024px) 760px, 100vw"
            className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.02]"
          />
          <VideoBadge show={article.hasVideo} />
        </Link>
        <div className="mt-3 sm:mt-4">
          {kicker}
          <h2 className="headline mt-1 text-[1.6rem] leading-[1.15] sm:text-4xl lg:text-[2.6rem]">
            <Link href={href} className="hover:text-brand-700 transition-colors">{t.title}</Link>
          </h2>
          {t.executiveSummary && (
            <p className="mt-2 sm:mt-3 text-[0.95rem] sm:text-lg leading-relaxed text-slate-600 line-clamp-3">{t.executiveSummary}</p>
          )}
          <Meta article={article} className="mt-2.5" />
        </div>
      </article>
    );
  }

  if (variant === 'compact') {
    return (
      <article className="group grid grid-cols-[1fr_96px] sm:grid-cols-[1fr_120px] gap-3 items-start">
        <div className="min-w-0">
          {kicker}
          <h3 className="mt-0.5 font-semibold text-[0.95rem] leading-snug text-slate-900 line-clamp-3">
            <Link href={href} className="hover:text-brand-700 transition-colors">{t.title}</Link>
          </h3>
          <Meta article={article} className="mt-1.5" />
        </div>
        <Link href={href} className="relative block overflow-hidden rounded-md aspect-[4/3]" tabIndex={-1} aria-hidden="true">
          <SmartImage src={article.image} alt={t.imageAlt || t.title} sizes="120px" className="absolute inset-0 h-full w-full" />
        </Link>
      </article>
    );
  }

  if (variant === 'headline') {
    return (
      <article className="group flex gap-3">
        {index !== undefined && (
          <span className="headline text-2xl leading-none text-brand-600/80 w-6 shrink-0">{index + 1}</span>
        )}
        <div className="min-w-0">
          <h3 className="font-semibold text-[0.95rem] leading-snug text-slate-900">
            <Link href={href} className="hover:text-brand-700 transition-colors">{t.title}</Link>
          </h3>
          <Meta article={article} className="mt-1" />
        </div>
      </article>
    );
  }

  const large = variant === 'feature';
  return (
    <article className="group flex flex-col">
      <Link href={href} className="relative block overflow-hidden rounded-md aspect-[16/10]" tabIndex={-1} aria-hidden="true">
        <SmartImage
          src={article.image}
          alt={t.imageAlt || t.title}
          priority={priority}
          sizes={large ? '(min-width: 1024px) 480px, 100vw' : '(min-width: 1024px) 300px, 50vw'}
          className="absolute inset-0 h-full w-full transition-transform duration-500 group-hover:scale-[1.03]"
        />
        <VideoBadge show={article.hasVideo} />
      </Link>
      <div className="mt-2.5">
        {kicker}
        <h3
          className={
            large
              ? 'headline mt-1 text-xl sm:text-2xl leading-tight'
              : 'mt-0.5 font-semibold text-[0.95rem] sm:text-base leading-snug text-slate-900 line-clamp-3'
          }
        >
          <Link href={href} className="hover:text-brand-700 transition-colors">{t.title}</Link>
        </h3>
        {(showSummary || large) && t.executiveSummary && (
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 line-clamp-2">{t.executiveSummary}</p>
        )}
        <Meta article={article} className="mt-1.5" />
      </div>
    </article>
  );
};

export const CardSkeleton: React.FC<{ variant?: Variant }> = ({ variant = 'standard' }) => {
  if (variant === 'compact') {
    return (
      <div className="grid grid-cols-[1fr_96px] sm:grid-cols-[1fr_120px] gap-3" aria-hidden="true">
        <div className="space-y-2">
          <div className="skeleton h-3 w-16" />
          <div className="skeleton h-4 w-full" />
          <div className="skeleton h-4 w-4/5" />
        </div>
        <div className="skeleton aspect-[4/3] rounded-md" />
      </div>
    );
  }
  return (
    <div aria-hidden="true">
      <div className="skeleton aspect-[16/10] rounded-md" />
      <div className="mt-3 space-y-2">
        <div className="skeleton h-3 w-16" />
        <div className="skeleton h-4 w-full" />
        <div className="skeleton h-4 w-3/4" />
      </div>
    </div>
  );
};
