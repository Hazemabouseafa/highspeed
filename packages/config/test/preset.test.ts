import { describe, expect, it } from 'vitest';
import smartFleetPreset, {
  DESIGN_TOKEN_VALUES,
  REQUIRED_CSS_VARIABLES,
} from '../tailwind/preset';

describe('@smart-fleet/config Tailwind preset', () => {
  it('maps every required CSS custom property from docs/DESIGN_SYSTEM.md into theme.extend', () => {
    const serialized = JSON.stringify(smartFleetPreset.theme?.extend ?? {});

    for (const cssVar of REQUIRED_CSS_VARIABLES) {
      expect(serialized).toContain(`var(${cssVar}`);
    }
  });

  it('includes all canonical surface, text, sidebar, accent, and status CSS variables', () => {
    const expectedVars = [
      '--bg-canvas',
      '--bg-sidebar',
      '--surface-card',
      '--surface-raised',
      '--border-hairline',
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--sidebar-surface-active',
      '--sidebar-border',
      '--sidebar-text-primary',
      '--sidebar-text-muted',
      '--accent-primary',
      '--accent-primary-hover',
      '--accent-primary-fg',
      '--accent-primary-subtle',
      '--accent-signal',
      '--accent-signal-hover',
      '--accent-signal-fg',
      '--accent-signal-subtle',
      '--status-live',
      '--status-live-bg',
      '--status-info',
      '--status-info-bg',
      '--status-stale',
      '--status-stale-bg',
      '--status-offline',
      '--status-offline-bg',
      '--status-unknown',
      '--status-unknown-bg',
      '--status-positive',
      '--status-positive-bg',
      '--status-warning',
      '--status-warning-bg',
      '--status-danger',
      '--status-danger-bg',
      '--font-display',
    ] as const;

    for (const name of expectedVars) {
      expect(REQUIRED_CSS_VARIABLES).toContain(name);
    }

    const serialized = JSON.stringify(smartFleetPreset.theme?.extend ?? {});
    for (const name of expectedVars) {
      expect(serialized).toContain(`var(${name}`);
    }
  });

  it('defines the 4px spacing scale, nested radius scale, shadows, fonts, and motion curve', () => {
    const extend = smartFleetPreset.theme?.extend;
    expect(extend).toBeDefined();

    // 4px spacing scale
    expect(extend?.spacing).toMatchObject({
      1: 'var(--space-1, 4px)',
      2: 'var(--space-2, 8px)',
      3: 'var(--space-3, 12px)',
      4: 'var(--space-4, 16px)',
      5: 'var(--space-5, 20px)',
      6: 'var(--space-6, 24px)',
      8: 'var(--space-8, 32px)',
      10: 'var(--space-10, 40px)',
      12: 'var(--space-12, 48px)',
      16: 'var(--space-16, 64px)',
      target: 'var(--target-size, 24px)',
    });

    // Nested radius scale
    expect(extend?.borderRadius).toMatchObject({
      tag: 'var(--radius-tag, 6px)',
      control: 'var(--radius-control, 8px)',
      input: 'var(--radius-input, 10px)',
      card: 'var(--radius-card, 12px)',
      'card-lg': 'var(--radius-card-lg, 16px)',
      panel: 'var(--radius-panel, 16px)',
      sheet: 'var(--radius-sheet, 20px)',
    });

    // Elevation shadows
    expect(extend?.boxShadow).toMatchObject({
      control: 'var(--shadow-control)',
      card: 'var(--shadow-card)',
      floating: 'var(--shadow-floating)',
      'sidebar-active': 'var(--shadow-sidebar-active)',
    });

    // Font families
    expect(extend?.fontFamily?.display).toEqual([
      'var(--font-display)',
      'var(--font-sans-ar)',
      'system-ui',
      'sans-serif',
    ]);
    expect(extend?.fontFamily?.sans).toEqual([
      'var(--font-sans-ar)',
      'var(--font-sans-latin)',
      'system-ui',
      'sans-serif',
    ]);
    expect(extend?.fontFamily?.mono).toEqual([
      'var(--font-mono)',
      'ui-monospace',
      'monospace',
    ]);

    // Motion curve & durations
    expect(extend?.transitionTimingFunction?.standard).toBe(
      'var(--ease-standard, cubic-bezier(0.22, 1, 0.36, 1))',
    );
    expect(extend?.transitionDuration).toMatchObject({
      fast: 'var(--duration-fast, 150ms)',
      menu: 'var(--duration-menu, 180ms)',
      sheet: 'var(--duration-sheet, 320ms)',
    });
  });

  it('locks exact Honed Concrete & Transit Emerald light, driverSurface, and dark CSS values with zero navy/cobalt/orange leftovers', () => {
    expect(DESIGN_TOKEN_VALUES.light['--bg-canvas']).toBe('#F4F5F3');
    expect(DESIGN_TOKEN_VALUES.light['--surface-card']).toBe('#FFFFFF');
    expect(DESIGN_TOKEN_VALUES.light['--surface-raised']).toBe('#EAECE8');
    expect(DESIGN_TOKEN_VALUES.light['--bg-sidebar']).toBe('#111413');
    expect(DESIGN_TOKEN_VALUES.light['--text-primary']).toBe('#121614');
    expect(DESIGN_TOKEN_VALUES.light['--text-secondary']).toBe('#434C47');
    expect(DESIGN_TOKEN_VALUES.light['--text-muted']).toBe('#5B655F');
    expect(DESIGN_TOKEN_VALUES.light['--border-hairline']).toBe('rgba(18, 22, 20, 0.10)');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary']).toBe('#0D6B4F');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary-hover']).toBe('#09523C');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary-subtle']).toBe('#E3F1EC');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary-fg']).toBe('#FFFFFF');
    expect(DESIGN_TOKEN_VALUES.light['--status-live']).toBe('#15803D');
    expect(DESIGN_TOKEN_VALUES.light['--status-live-bg']).toBe('#DCFCE7');
    expect(DESIGN_TOKEN_VALUES.light['--status-info']).toBe('#1E40AF');
    expect(DESIGN_TOKEN_VALUES.light['--status-info-bg']).toBe('#DBEAFE');
    expect(DESIGN_TOKEN_VALUES.light['--status-warning']).toBe('#B45309');
    expect(DESIGN_TOKEN_VALUES.light['--status-warning-bg']).toBe('#FEF3C7');
    expect(DESIGN_TOKEN_VALUES.light['--status-danger']).toBe('#B91C1C');
    expect(DESIGN_TOKEN_VALUES.light['--status-danger-bg']).toBe('#FEE2E2');
    expect(DESIGN_TOKEN_VALUES.light['--radius-control']).toBe('8px');
    expect(DESIGN_TOKEN_VALUES.light['--radius-card']).toBe('12px');
    expect(DESIGN_TOKEN_VALUES.light['--radius-panel']).toBe('16px');
    expect(DESIGN_TOKEN_VALUES.light['--radius-sheet']).toBe('20px');
    expect(DESIGN_TOKEN_VALUES.light['--ease-standard']).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(DESIGN_TOKEN_VALUES.light['--font-display']).toContain('Noto Kufi Arabic');
    expect(DESIGN_TOKEN_VALUES.light['--font-sans-ar']).toContain('IBM Plex Sans Arabic');
    expect(DESIGN_TOKEN_VALUES.light['--font-sans-latin']).toContain('IBM Plex Sans');
    expect(DESIGN_TOKEN_VALUES.light['--font-mono']).toContain('IBM Plex Mono');

    expect(DESIGN_TOKEN_VALUES.driverSurface['--bg-canvas']).toBe('#ECEEEB');
    expect(DESIGN_TOKEN_VALUES.driverSurface['--border-hairline']).toBe('rgba(18, 22, 20, 0.14)');

    expect(DESIGN_TOKEN_VALUES.dark['--bg-canvas']).toBe('#0E1110');
    expect(DESIGN_TOKEN_VALUES.dark['--surface-card']).toBe('#151A18');
    expect(DESIGN_TOKEN_VALUES.dark['--surface-raised']).toBe('#1E2522');
    expect(DESIGN_TOKEN_VALUES.dark['--bg-sidebar']).toBe('#0A0D0C');
    expect(DESIGN_TOKEN_VALUES.dark['--text-primary']).toBe('#ECEDEB');
    expect(DESIGN_TOKEN_VALUES.dark['--text-secondary']).toBe('#A2ACA7');
    expect(DESIGN_TOKEN_VALUES.dark['--text-muted']).toBe('#8F9994');
    expect(DESIGN_TOKEN_VALUES.dark['--border-hairline']).toBe('rgba(236, 237, 235, 0.09)');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary']).toBe('#22A87E');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary-hover']).toBe('#1B8E6A');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary-subtle']).toBe('rgba(34, 168, 126, 0.14)');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary-fg']).toBe('#0B1A15');
    expect(DESIGN_TOKEN_VALUES.dark['--status-offline']).toBe('#F87171');
    expect(DESIGN_TOKEN_VALUES.dark['--status-offline-bg']).toBe('#321417');

    const serializedTokens = JSON.stringify(DESIGN_TOKEN_VALUES);
    for (const leftover of [
      '#F4F7FC',
      '#0B1E3B',
      '#1653A8',
      '#60A5FA',
      '#C84308',
      '#F97316',
      '#EFF3FA',
      '#141415',
    ]) {
      expect(serializedTokens).not.toContain(leftover);
    }
  });
});
