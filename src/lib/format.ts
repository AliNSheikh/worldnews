import type { Category } from '../types';

export function relativeTime(date: string): string {
  const time = new Date(date).getTime();
  if (!Number.isFinite(time)) return '';
  const minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + ' min ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
  const days = Math.floor(hours / 24);
  if (days < 7) return days + (days === 1 ? ' day ago' : ' days ago');
  return formatDate(date, false);
}

export function formatDate(date: string, withTime = true): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
    }).format(new Date(date));
  } catch {
    return date;
  }
}

export function categoryName(categories: Category[], slug: string): string {
  const found = categories.find((category) => category.slug === slug);
  return found?.names?.en || slug.charAt(0).toUpperCase() + slug.slice(1);
}
