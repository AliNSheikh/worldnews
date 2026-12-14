import React, { useState } from 'react';

type SmartImageProps = {
  src?: string;
  alt: string;
  className?: string;
  /** Above-the-fold images load eagerly with high priority (LCP). */
  priority?: boolean;
  sizes?: string;
  label?: string;
};

/**
 * Lazy, layout-stable image. The parent sets the aspect ratio; on a missing or
 * broken source we show a neutral branded placeholder instead of a broken icon.
 */
export const SmartImage: React.FC<SmartImageProps> = ({ src, alt, className = '', priority = false, sizes, label }) => {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-400 ${className}`}
        role="img"
        aria-label={alt}
      >
        <span className="text-[10px] font-bold uppercase tracking-[0.2em]">{label || 'News Discover'}</span>
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      className={`object-cover bg-slate-100 ${className}`}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      // @ts-expect-error fetchpriority is a valid HTML attribute not yet typed in React's DOM types
      fetchpriority={priority ? 'high' : 'auto'}
      sizes={sizes}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
};
