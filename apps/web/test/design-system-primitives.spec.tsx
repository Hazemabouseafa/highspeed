import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { render, screen } from '@testing-library/react';
import {
  GpsSource,
  LocationFreshness,
  TelemetryMode,
} from '@smart-fleet/shared';
import { DESIGN_TOKEN_VALUES } from '@smart-fleet/config/tailwind/preset';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesignSystemShowcase } from '../src/components/DesignSystemShowcase';
import { FreshnessBadge, StatusBadge } from '../src/components/primitives';
import { BrandMark, PortalHeader } from '../src/components/ui';
import { AuthProvider } from '../src/lib/auth-context';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(testDir, '..');

describe('Task 4 — Honed Concrete & Transit Emerald Design System & Primitives', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defines High Speed Navy/Cobalt/Orange tokens, Noto Kufi Arabic display font, and clean geometric icon.svg', () => {
    expect(DESIGN_TOKEN_VALUES.light['--bg-canvas']).toBe('#F8FAFC');
    expect(DESIGN_TOKEN_VALUES.light['--bg-sidebar']).toBe('#0B1F3A');
    expect(DESIGN_TOKEN_VALUES.light['--accent-primary']).toBe('#1653A8');
    expect(DESIGN_TOKEN_VALUES.light['--accent-signal']).toBe('#EA580C');
    expect(DESIGN_TOKEN_VALUES.dark['--accent-primary']).toBe('#38BDF8');

    const tokensCss = fs.readFileSync(path.join(webRoot, 'src', 'styles', 'tokens.css'), 'utf8');
    expect(tokensCss).toContain('--bg-canvas: #F8FAFC;');
    expect(tokensCss).toContain('--bg-sidebar: #0B1F3A;');
    expect(tokensCss).toContain('--accent-primary: #1653A8;');
    expect(tokensCss).toContain('--accent-signal: #EA580C;');
    expect(tokensCss).toContain('--accent-primary: #38BDF8;');
    expect(tokensCss).toContain('--font-display:');

    const fontsTs = fs.readFileSync(path.join(webRoot, 'src', 'lib', 'fonts.ts'), 'utf8');
    expect(fontsTs).toContain('Noto_Kufi_Arabic');
    expect(fontsTs).toContain("weight: ['400', '600']");

    const layoutTsx = fs.readFileSync(path.join(webRoot, 'src', 'app', 'layout.tsx'), 'utf8');
    expect(layoutTsx).toContain('notoKufiArabic.variable');

    const globalsCss = fs.readFileSync(path.join(webRoot, 'src', 'app', 'globals.css'), 'utf8');
    expect(globalsCss).toContain('--font-display:');

    const iconSvg = fs.readFileSync(path.join(webRoot, 'src', 'app', 'icon.svg'), 'utf8');
    expect(iconSvg).toContain('#0B1F3A');
    expect(iconSvg).toMatch(/#1653A8|#EA580C/i);
    expect(iconSvg).not.toMatch(/#0D6B4F|#111413|#6D28D9/i);
  });

  it('renders honest Arabic telemetry badges in FreshnessBadge for MANUAL_ADMIN, MANUAL_DRIVER, GPS live, and UNPINNED/UNKNOWN', () => {
    const now = new Date('2026-12-12T12:00:30Z');
    const updatedAt = new Date('2026-12-12T12:00:10Z');

    const { rerender } = render(
      <FreshnessBadge
        freshness={LocationFreshness.LIVE}
        positionSource={GpsSource.MANUAL_ADMIN}
        manualZoneNameAr="محطة المعادي"
        lastUpdatedAt={updatedAt}
        now={now}
      />,
    );
    expect(screen.getByText('تحديث يدوي - الإدارة')).toBeInTheDocument();
    expect(screen.getByText('محطة المعادي')).toBeInTheDocument();
    expect(screen.getByText('منذ 20 ثانية')).toBeInTheDocument();
    expect(screen.queryByText(/تتبع GPS مباشر/)).not.toBeInTheDocument();

    rerender(
      <FreshnessBadge
        freshness={LocationFreshness.LIVE}
        positionSource={GpsSource.MANUAL_DRIVER}
        manualZoneNameAr="محطة رمسيس"
        recordedAt={updatedAt}
        now={now}
      />,
    );
    expect(screen.getByText('تحديث يدوي - السائق')).toBeInTheDocument();
    expect(screen.getByText('محطة رمسيس')).toBeInTheDocument();

    rerender(
      <FreshnessBadge
        freshness={LocationFreshness.LIVE}
        telemetryMode={TelemetryMode.GPS}
        positionSource={GpsSource.ITRACK_POLL}
        recordedAt={updatedAt}
        now={now}
      />,
    );
    expect(screen.getByText('تتبع GPS مباشر')).toBeInTheDocument();

    rerender(
      <FreshnessBadge
        freshness={LocationFreshness.UNKNOWN}
        telemetryMode={TelemetryMode.UNPINNED}
        recordedAt={null}
        now={now}
      />,
    );
    expect(screen.getByText('غير محدد الموقع')).toBeInTheDocument();

    // Legacy backwards-compatible behavior without telemetryMode / positionSource
    rerender(
      <FreshnessBadge freshness={LocationFreshness.LIVE} recordedAt={updatedAt} now={now} />,
    );
    expect(screen.getByText('مباشر')).toBeInTheDocument();
  });

  it('supports telemetry domain in StatusBadge, concrete/graphite BrandMark, and backwards-compatible PortalHeader manual indicator', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            companyName: 'هاي سبيد للنقل',
            logoUrl: null,
            supportPhone: '+201000000000',
            supportEmail: 'ops@highspeed.eg',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    const { container } = render(
      <AuthProvider>
        <PortalHeader subtitle="بوابة الحجز" telemetryMode={TelemetryMode.MANUAL} />
        <div className="bg-sidebar p-4">
          <BrandMark size="md" alt="شعار هاي سبيد" />
        </div>
        <StatusBadge domain="telemetry" status="MANUAL_ADMIN" />
        <StatusBadge domain="telemetry" status="UNPINNED" />
      </AuthProvider>,
    );

    expect(await screen.findByText('وضع التشغيل: يدوي')).toBeInTheDocument();
    expect(screen.getByText('تحديث يدوي - الإدارة')).toBeInTheDocument();
    expect(screen.getByText('غير محدد الموقع')).toBeInTheDocument();
    expect(container.querySelector('img[data-brand-mark="high-speed"]')).not.toBeNull();
    expect(container.innerHTML).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });

  it('renders updated DesignSystemShowcase with Concrete & Transit Emerald specimens and manual telemetry badges', () => {
    const { container } = render(<DesignSystemShowcase />);

    expect(screen.getAllByText('تحديث يدوي - الإدارة').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('تحديث يدوي - السائق').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('تتبع GPS مباشر').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('غير محدد الموقع').length).toBeGreaterThanOrEqual(1);
    expect(container.querySelector('.font-display')).not.toBeNull();
    expect(container.innerHTML).not.toContain('animate-pulse');
    expect(container.innerHTML).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
