import React, { useState } from 'react';
import { Play } from 'lucide-react';
import { isDirectVideoFile, toEmbedUrl, videoPoster } from '../shared/articleBody';

type VideoEmbedProps = {
  url?: string;
  iframeUrl?: string;
  poster?: string;
  title: string;
};

/**
 * Click-to-play facade: shows a poster and only loads the third-party player
 * when the reader asks for it (keeps pages fast and avoids layout shift).
 */
export const VideoEmbed: React.FC<VideoEmbedProps> = ({ url, iframeUrl, poster, title }) => {
  const embed = toEmbedUrl(iframeUrl) || toEmbedUrl(url);
  const [playing, setPlaying] = useState(false);
  if (!embed) return null;
  const image = poster || videoPoster(embed);
  const direct = isDirectVideoFile(embed);

  return (
    <figure className="my-6">
      <div className="relative aspect-video overflow-hidden rounded-lg bg-slate-950">
        {playing ? (
          direct ? (
            <video src={embed} controls autoPlay playsInline className="absolute inset-0 h-full w-full" poster={image || undefined} />
          ) : (
            <iframe
              src={embed + (embed.includes('?') ? '&' : '?') + 'autoplay=1'}
              title={title}
              className="absolute inset-0 h-full w-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="lazy"
            />
          )
        ) : (
          <button
            type="button"
            onClick={() => setPlaying(true)}
            className="group absolute inset-0 flex items-center justify-center"
            aria-label={'Play video: ' + title}
          >
            {image && <img src={image} alt="" className="absolute inset-0 h-full w-full object-cover opacity-90" loading="lazy" referrerPolicy="no-referrer" />}
            <span className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
            <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-brand-600 text-white shadow-lg transition-transform group-hover:scale-105">
              <Play className="h-7 w-7 translate-x-0.5 fill-current" aria-hidden="true" />
            </span>
            <span className="absolute bottom-3 left-4 right-4 text-left text-sm font-semibold text-white line-clamp-1">Watch: {title}</span>
          </button>
        )}
      </div>
    </figure>
  );
};
