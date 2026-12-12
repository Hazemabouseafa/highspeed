'use client';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { useEffect, type RefObject } from 'react';

/**
 * Restrained public landing choreography backed by GSAP `matchMedia` + ScrollTrigger + Lenis.
 * Default CSS rest state remains visible (`opacity: 1`), and all motion runs strictly inside
 * `(prefers-reduced-motion: no-preference)` with deterministic React unmount cleanup.
 */
export function useLandingMotion(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = rootRef.current;
    if (!root) return;
    if (typeof window.matchMedia !== 'function' || typeof IntersectionObserver === 'undefined') {
      return;
    }

    gsap.registerPlugin(ScrollTrigger);

    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      let lenis: Lenis | null = null;
      let rafCallback: ((time: number) => void) | null = null;

      try {
        lenis = new Lenis({
          duration: 1.0,
          smoothWheel: true,
        });

        lenis.on('scroll', () => {
          ScrollTrigger.update();
        });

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
          gsap.fromTo(
            heroItems,
            { y: 10 },
            {
              y: 0,
              duration: 0.48,
              stagger: 0.06,
              ease: 'power3.out',
              clearProps: 'transform',
            },
          );
        }

        const scrollBlocks = root.querySelectorAll('[data-scroll-reveal]');
        for (const block of scrollBlocks) {
          gsap.fromTo(
            block,
            { y: 12 },
            {
              y: 0,
              duration: 0.48,
              ease: 'power3.out',
              clearProps: 'transform',
              scrollTrigger: {
                trigger: block,
                start: 'top 90%',
                once: true,
              },
            },
          );
        }
      }, root);

      return () => {
        ctx.revert();
        if (rafCallback) {
          gsap.ticker.remove(rafCallback);
        }
        lenis?.destroy();
      };
    });

    return () => {
      mm.revert();
    };
  }, [rootRef]);
}
