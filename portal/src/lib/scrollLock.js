import { useEffect } from 'react';

let locks = 0;

/**
 * Keeps the page still while something lies over it (a window, the slide-in
 * menu), so only that scrolls (Ken, 2026-12-24). The page keeps its place;
 * padding replaces the scroll bar, so nothing jumps sideways. The last one
 * to close unlocks the page.
 */
export function useScrollLock(active) {
  useEffect(() => {
    if (!active) return undefined;
    const page = document.documentElement;
    if (locks === 0) {
      const bar = window.innerWidth - page.clientWidth;
      page.style.overflow = 'hidden';
      if (bar > 0) page.style.paddingRight = `${bar}px`;
    }
    locks += 1;
    return () => {
      locks -= 1;
      if (locks === 0) {
        page.style.overflow = '';
        page.style.paddingRight = '';
      }
    };
  }, [active]);
}
