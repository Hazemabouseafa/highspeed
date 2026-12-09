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

  it('locks exact High Speed Transportation daylight, driver surface, and dark-theme CSS values matching docs/DESIGN_SYSTEM.md', () => {
    expect(DESIGN_TOKEN_VALUES.light['--bg-canvas']).toBe('#F4F7FC');
    expect(DESIGN_TOKEN_VALUES.light['--bg-sidebar']).toBe('#0B1E3B');
    expect(DESIGN_TOKEN_VALUES.light['--text-primary']).toBe('#0B1B33');
    expect(DESIGN_TOKEN_VALUES.light['--text-muted']).toBe('#51627A');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary']).toBe('#1653A8');
    expect(DESIGN_TOKEN_VALUES.light['--accent-signal']).toBe('#C84308');
    expect(DESIGN_TOKEN_VALUES.light['--ease-standard']).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(DESIGN_TOKEN_VALUES.light['--font-sans-ar']).toContain('IBM Plex Sans Arabic');
    expect(DESIGN_TOKEN_VALUES.light['--font-sans-latin']).toContain('IBM Plex Sans');
    expect(DESIGN_TOKEN_VALUES.light['--font-mono']).toContain('IBM Plex Mono');

    expect(DESIGN_TOKEN_VALUES.driverSurface['--bg-canvas']).toBe('#EFF3FA');
    expect(DESIGN_TOKEN_VALUES.driverSurface['--border-hairline']).toBe('rgba(11, 30, 59, 0.12)');

    expect(DESIGN_TOKEN_VALUES.dark['--bg-canvas']).toBe('#141415');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary']).toBe('#60A5FA');
    expect(DESIGN_TOKEN_VALUES.dark['--status-offline']).toBe('#F87171');
    expect(DESIGN_TOKEN_VALUES.dark['--status-offline-bg']).toBe('#321417');
  });
});
