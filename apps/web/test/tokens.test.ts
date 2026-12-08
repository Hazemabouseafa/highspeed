import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DESIGN_TOKEN_VALUES } from '@smart-fleet/config/tailwind/preset';
import { describe, expect, it } from 'vitest';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(testDir, '..');
const srcRoot = path.join(webRoot, 'src');
const tokensPath = path.join(srcRoot, 'styles', 'tokens.css');
const globalsPath = path.join(srcRoot, 'app', 'globals.css');

function extractSelectorBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `(?:^|\\n)(?:[^{\n]+,\\s*)*${escaped}(?:\\s*,\\s*[^{\n]+)*\\s*\\{([\\s\\S]*?)\\n\\}`,
    'm',
  );
  const match = pattern.exec(css);
  if (!match || !match[1]) {
    throw new Error(`Missing top-level CSS block for selector: ${selector}`);
  }
  return match[1];
}

function parseCssCustomProperties(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  const declPattern = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let match: RegExpExecArray | null = declPattern.exec(block);
  while (match !== null) {
    const key = match[1];
    const value = match[2];
    if (key && value) {
      vars[key.trim()] = value.trim().replace(/\s+/g, ' ');
    }
    match = declPattern.exec(block);
  }
  return vars;
}

function collectSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('Design tokens & RTL CSS guardrails', () => {
  it('defines every light token from DESIGN_TOKEN_VALUES verbatim in tokens.css :root', () => {
    expect(fs.existsSync(tokensPath)).toBe(true);
    const css = fs.readFileSync(tokensPath, 'utf8');
    const rootVars = parseCssCustomProperties(extractSelectorBlock(css, ':root'));

    for (const [token, expectedValue] of Object.entries(DESIGN_TOKEN_VALUES.light)) {
      expect(rootVars[token], `Token ${token} in :root`).toBe(expectedValue);
    }

    expect(css).toMatch(/@media\s*\(pointer:\s*coarse\)\s*\{[\s\S]*?:root\s*\{[\s\S]*?--target-size:\s*44px;/);
  });

  it('defines driverSurface, dark, and higher-specificity [data-surface="driver"][data-theme="dark"] overrides', () => {
    const css = fs.readFileSync(tokensPath, 'utf8');

    const driverVars = parseCssCustomProperties(extractSelectorBlock(css, '[data-surface="driver"]'));
    for (const [token, expectedValue] of Object.entries(DESIGN_TOKEN_VALUES.driverSurface)) {
      expect(driverVars[token], `Token ${token} in [data-surface="driver"]`).toBe(expectedValue);
    }

    const darkVars = parseCssCustomProperties(extractSelectorBlock(css, '[data-theme="dark"]'));
    for (const [token, expectedValue] of Object.entries(DESIGN_TOKEN_VALUES.dark)) {
      expect(darkVars[token], `Token ${token} in [data-theme="dark"]`).toBe(expectedValue);
    }

    const driverDarkVars = parseCssCustomProperties(
      extractSelectorBlock(css, '[data-surface="driver"][data-theme="dark"]'),
    );
    expect(driverDarkVars['--bg-canvas']).toBe(DESIGN_TOKEN_VALUES.dark['--bg-canvas']);
    expect(driverDarkVars['--border-hairline']).toBe(
      DESIGN_TOKEN_VALUES.dark['--border-hairline'],
    );

    const descendantDriverDarkVars = parseCssCustomProperties(
      extractSelectorBlock(css, '[data-theme="dark"] [data-surface="driver"]'),
    );
    expect(descendantDriverDarkVars['--bg-canvas']).toBe(DESIGN_TOKEN_VALUES.dark['--bg-canvas']);
    expect(descendantDriverDarkVars['--border-hairline']).toBe(
      DESIGN_TOKEN_VALUES.dark['--border-hairline'],
    );
  });

  it('enforces mandatory RTL, dialog scroll containment, reduced-motion, and safe-area rules in globals.css', () => {
    expect(fs.existsSync(globalsPath)).toBe(true);
    const css = fs.readFileSync(globalsPath, 'utf8');

    expect(css).toContain('@tailwind base;');
    expect(css).toContain('@tailwind components;');
    expect(css).toContain('@tailwind utilities;');

    // Scoped LTR input rule in RTL context
    expect(css).toMatch(
      /\[dir=['"]rtl['"]\]\s*:is\(input,\s*textarea\)\[dir=['"]ltr['"]\]\s*\{[^}]*text-align:\s*end/,
    );
    // Single-mirror directional icon rule
    expect(css).toMatch(/\[dir=['"]rtl['"]\]\s*\.icon-directional\s*\{[^}]*transform:\s*scaleX\(-1\)/);
    // Zero Arabic letter spacing
    expect(css).toMatch(/letter-spacing:\s*0/);
    // Safe-area scroll-padding-bottom (WCAG 2.4.11)
    expect(css).toMatch(/scroll-padding-bottom:\s*calc\([^)]*env\(safe-area-inset-bottom/);
    // Dialog overscroll containment without html/body overflow-x: hidden
    expect(css).toMatch(/dialog:modal\s*\{[^}]*overscroll-behavior:\s*contain/);
    expect(css).toMatch(/dialog::backdrop\s*\{[^}]*overflow:\s*hidden[^}]*overscroll-behavior:\s*contain/);
    expect(css).not.toMatch(/(?:html|body)\s*\{[^}]*overflow-x:\s*(?:hidden|clip)/);
    // Opt-in reduced motion (no global 0.01ms sledgehammer)
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*no-preference\)/);
    expect(css).not.toMatch(/animation-duration:\s*0\.01ms/);
    // Focus & selection browser surfaces
    expect(css).toContain('::selection');
    expect(css).toContain(':focus-visible');
  });

  it('forbids physical directional classes, transition-all, animate-pulse, tracking/italic slop, and emojis in src/', () => {
    const files = collectSourceFiles(srcRoot);
    expect(files.length).toBeGreaterThan(0);

    const physicalClassPattern =
      /(?<![a-zA-Z0-9_-])(?:ml|mr|pl|pr|left|right|rounded-l|rounded-r)-(?:\[[^\]]+\]|\d+(?:\.\d+)?|px|auto|full|1\/2)\b|(?<![a-zA-Z0-9_-])text-(?:left|right)\b/;
    const forbiddenUtilityPattern =
      /(?<![a-zA-Z0-9_-])(?:transition-all|transition-\[(?:width|height|top|left|right|bottom|margin|padding)[^\]]*\]|(?<!motion-safe:)transition-transform|animate-pulse|tracking-tight|tracking-wide|tracking-wider|tracking-widest|uppercase)\b/;
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const relative = path.relative(webRoot, file);
      expect(content, `Physical class in ${relative}`).not.toMatch(physicalClassPattern);
      expect(content, `Forbidden utility in ${relative}`).not.toMatch(forbiddenUtilityPattern);
      expect(content, `Emoji detected in ${relative}`).not.toMatch(emojiPattern);
    }
  });
});
