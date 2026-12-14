import { useEffect, useRef, useState } from 'react';

/** True once the element comes within `rootMargin` of the viewport (fires once). */
export function useInView<T extends Element>(rootMargin = '600px 0px') {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (inView) return;
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, rootMargin]);
  return { ref, inView };
}

/**
 * Calls `onVisible` whenever the sentinel is near the viewport. `version`
 * (e.g. the item count) re-arms the observer after each page loads, so a
 * sentinel that stays visible keeps loading until the list is full.
 */
export function useInfiniteSentinel<T extends Element>(
  onVisible: () => void,
  enabled: boolean,
  version: number,
  rootMargin = '800px 0px'
) {
  const ref = useRef<T | null>(null);
  const callback = useRef(onVisible);
  callback.current = onVisible;
  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) callback.current();
      },
      { rootMargin }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, rootMargin, version]);
  return ref;
}
