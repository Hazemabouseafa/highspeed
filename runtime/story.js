(() => {
  const hero = document.querySelector('.net-hero');
  if (!hero || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const map = hero.querySelector('.net-map');
  const journey = document.querySelector('.net-journey');
  const rail = journey?.querySelector('.net-rail i');

  if (window.gsap && window.ScrollTrigger) {
    gsap.registerPlugin(ScrollTrigger);
    gsap.from(hero.querySelectorAll('.net-copy > *'), {
      y: 18, opacity: 0, stagger: .09, duration: .65, ease: 'power3.out', clearProps: 'all'
    });
    gsap.from(hero.querySelectorAll('.net-line'), {
      scaleX: 0, duration: .8, stagger: .13, ease: 'power2.out', clearProps: 'transform'
    });
    gsap.to(map, {
      y: -28, ease: 'none', scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom top', scrub: true }
    });
    if (rail) gsap.from(rail, {
      scaleY: 0, ease: 'none', scrollTrigger: { trigger: journey, start: 'top 70%', end: 'bottom 65%', scrub: true }
    });
    return;
  }

  let scheduled = false;
  const update = () => {
    scheduled = false;
    const progress = Math.min(1, Math.max(0, -hero.getBoundingClientRect().top / hero.offsetHeight));
    map.style.transform = 'translateY(' + (-28 * progress) + 'px)';
    if (rail) {
      const rect = journey.getBoundingClientRect();
      rail.style.setProperty('--rail-progress', Math.max(0, Math.min(1, (innerHeight * .7 - rect.top) / rect.height)));
    }
  };
  addEventListener('scroll', () => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(update); }
  }, { passive: true });
  update();
})();