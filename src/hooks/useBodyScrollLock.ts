import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;

function lockBodyScroll() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (activeLockCount === 0) {
    savedScrollY = window.scrollY || window.pageYOffset || 0;
    const scrollbarWidth = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
    document.documentElement.classList.add('modal-scroll-locked');
    document.body.classList.add('modal-scroll-locked');
    document.body.style.top = `-${savedScrollY}px`;
  }
  activeLockCount += 1;
}

function unlockBodyScroll() {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  if (activeLockCount <= 0) return;
  activeLockCount -= 1;
  if (activeLockCount === 0) {
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
    document.body.style.top = '';
    document.body.style.paddingRight = '';
    if (savedScrollY > 0 && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, savedScrollY);
      } catch {
        // Ignore jsdom unimplemented scrollTo in unit tests
      }
    }
  }
}

/**
 * Reference-counted body scroll lock for modals and fullscreen overlays.
 * Prevents background page scrolling (including mobile touch scroll chaining)
 * and safely handles nested/stacked overlays.
 */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    lockBodyScroll();
    return () => {
      unlockBodyScroll();
    };
  }, [locked]);
}

export function resetBodyScrollLockForTest(): void {
  activeLockCount = 0;
  savedScrollY = 0;
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
    document.body.style.top = '';
    document.body.style.paddingRight = '';
  }
}

