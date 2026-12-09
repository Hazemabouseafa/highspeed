'use client';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { useEffect, type RefObject } from 'react';

/**
 * Restrained public landing choreography backed by GSAP ScrollTrigger + Lenis.
 * Disabled automatically when `prefers-reduced-motion: reduce` is active so all
 * elements stay immediately legible in their resting state.
 */
export function useLandingMotion(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = rootRef.current;
    if (!root) return;

    const prefersReducedMotion =
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
    if (prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      return;
    }

    gsap.registerPlugin(ScrollTrigger);

    let lenis: Lenis | null = null;
    let rafCallback: ((time: number) => void) | null = null;

    try {
      lenis = new Lenis({
        duration: 1.05,
        smoothWheel: true,
      });

      const handleLenisScroll = () => {
        ScrollTrigger.update();
      };
      lenis.on('scroll', handleLenisScroll);

      rafCallback = (time: number) => {
        lenis?.raf(time * 1000);
      };
      gsap.ticker.add(rafCallback);
      gsap.ticker.lagSmoothing(0);
    } catch {
      lenis = null;
    }

    const ctx = gsap.context(() => {
      const progressBar = root.querySelector('[data-motion-progress="high-speed-route"]');
      if (progressBar) {
        gsap.fromTo(
          progressBar,
          { scaleX: 0.18, transformOrigin: '100% 50%' },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: root,
              start: 'top top',
              end: 'bottom bottom',
              scrub: true,
            },
          },
        );
      }

      const heroItems = root.querySelectorAll('[data-hero-reveal]');
      if (heroItems.length > 0) {
        gsap.from(heroItems, {
          y: 12,
          opacity: 0,
          duration: 0.5,
          stagger: 0.07,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        });
      }

      const scrollBlocks = root.querySelectorAll('[data-scroll-reveal]');
      for (const block of scrollBlocks) {
        gsap.from(block, {
          y: 16,
          opacity: 0,
          duration: 0.55,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: block,
            start: 'top 88%',
            once: true,
          },
        });
      }
    }, root);

    return () => {
      ctx.revert();
      if (rafCallback) {
        gsap.ticker.remove(rafCallback);
      }
      lenis?.destroy();
    };
  }, [rootRef]);
}
