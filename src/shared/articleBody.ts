/**
 * Article body model shared by the browser (React) and the server-side
 * pre-renderer (api/direct-seo.ts), so both produce the same structure.
 *
 * Stored bodies are lightweight markdown: "## " / "### " headings, "> " quotes,
 * "- " list items, blank-line separated paragraphs, **bold** and [text](url) links.
 */

export type InlineSegment = { text: string; bold?: boolean; href?: string };

export type BodyBlock =
  | { type: 'p' | 'h2' | 'h3' | 'quote'; inline: InlineSegment[]; text: string }
  | { type: 'ul'; items: InlineSegment[][] };

export function parseInline(raw: string): InlineSegment[] {
  const text = String(raw || '').replace(/<\/?(strong|b)>/gi, '**');
  const segments: InlineSegment[] = [];
  const pattern = /\*\*(.+?)\*\*|\[([^\]]+)\]\(((?:https?:\/\/|\/)[^\s)]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) segments.push({ text: text.slice(last, match.index) });
    if (match[1] !== undefined) segments.push({ text: match[1], bold: true });
    else segments.push({ text: match[2], href: match[3] });
    last = match.index + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments.filter((segment) => segment.text);
}

function plain(raw: string): string {
  return parseInline(raw).map((segment) => segment.text).join('');
}

/**
 * Turns a long wall of text (older imports) into readable paragraphs of
 * roughly 2–4 sentences.
 */
export function paragraphize(text: string, targetLength = 420): string[] {
  const sentences = String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .match(/[^.!?]+(?:[.!?]+["'”’)]*|$)/g);
  if (!sentences) return [];
  const paragraphs: string[] = [];
  let current = '';
  for (const sentence of sentences.map((s) => s.trim()).filter(Boolean)) {
    if (current && (current.length + sentence.length > targetLength)) {
      paragraphs.push(current);
      current = sentence;
    } else {
      current = current ? current + ' ' + sentence : sentence;
    }
  }
  if (current) paragraphs.push(current);
  return paragraphs;
}

export function parseBody(body: string): BodyBlock[] {
  const source = String(body || '').replace(/\r\n?/g, '\n').trim();
  if (!source) return [];

  let lines = source.split('\n').map((line) => line.trim());
  // Legacy single-block bodies: split into readable paragraphs.
  const nonEmpty = lines.filter(Boolean);
  if (nonEmpty.length === 1 && nonEmpty[0].length > 600 && !/^(#{2,3}|>|[-*]) /.test(nonEmpty[0])) {
    lines = paragraphize(nonEmpty[0]).flatMap((paragraph) => [paragraph, '']);
  }

  const blocks: BodyBlock[] = [];
  let list: InlineSegment[][] | null = null;
  const flushList = () => {
    if (list && list.length) blocks.push({ type: 'ul', items: list });
    list = null;
  };

  for (const line of lines) {
    if (!line) {
      flushList();
      continue;
    }
    if (/^[-*•]\s+/.test(line)) {
      list = list || [];
      list.push(parseInline(line.replace(/^[-*•]\s+/, '')));
      continue;
    }
    flushList();
    if (line.startsWith('### ')) {
      const text = line.slice(4);
      blocks.push({ type: 'h3', inline: parseInline(text), text: plain(text) });
    } else if (line.startsWith('## ') || line.startsWith('# ')) {
      const text = line.replace(/^#{1,2}\s+/, '');
      blocks.push({ type: 'h2', inline: parseInline(text), text: plain(text) });
    } else if (line.startsWith('> ')) {
      const text = line.slice(2);
      blocks.push({ type: 'quote', inline: parseInline(text), text: plain(text) });
    } else {
      blocks.push({ type: 'p', inline: parseInline(line), text: plain(line) });
    }
  }
  flushList();
  return blocks;
}

export function readingMinutes(body: string): number {
  const words = String(body || '').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

/** Converts a known video page/player URL into an embeddable player URL. */
export function toEmbedUrl(raw: string | undefined): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return 'https://www.youtube-nocookie.com/embed/' + url.pathname.slice(1).split('/')[0];
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      if (url.pathname.startsWith('/embed/')) return 'https://www.youtube-nocookie.com' + url.pathname;
      if (url.pathname.startsWith('/shorts/')) return 'https://www.youtube-nocookie.com/embed/' + url.pathname.split('/')[2];
      const id = url.searchParams.get('v');
      if (id) return 'https://www.youtube-nocookie.com/embed/' + id;
    }
    if (host === 'vimeo.com') {
      const id = url.pathname.split('/').filter(Boolean).find((part) => /^\d+$/.test(part));
      if (id) return 'https://player.vimeo.com/video/' + id;
    }
    if (host === 'player.vimeo.com') return value;
    if (host === 'dailymotion.com' && url.pathname.startsWith('/video/')) {
      return 'https://www.dailymotion.com/embed/video/' + url.pathname.split('/')[2];
    }
    if (host === 'dailymotion.com' && url.pathname.startsWith('/embed/')) return value;
    if (/\.(mp4|webm|m3u8)(\?|$)/i.test(url.pathname)) return value;
    return '';
  } catch {
    return '';
  }
}

export function isDirectVideoFile(url: string): boolean {
  return /\.(mp4|webm)(\?|$)/i.test(url);
}

/** YouTube thumbnail for the click-to-play facade, when available. */
export function videoPoster(embedUrl: string, fallback?: string): string {
  const match = embedUrl.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/);
  if (match) return 'https://i.ytimg.com/vi/' + match[1] + '/hqdefault.jpg';
  return fallback || '';
}
