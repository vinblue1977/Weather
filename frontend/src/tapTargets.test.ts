import { describe, expect, it } from 'vitest';

import mapCss from './map/map.css?raw';
import appCss from './styles.css?raw';

const css = (appCss + mapCss).replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Smoke test of the stylesheet text, not a rendered measurement: it only checks that the 44px rules are still declared.
 * The declarations of the first rule whose selector list contains `selector` (alone or grouped with others).
 */
function rule(selector: string): string {
  for (const m of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if ((m[1] ?? '').split(',').some((s) => s.trim() === selector)) return m[2] ?? '';
  }
  throw new Error(`no rule for ${selector}`);
}

describe('tap targets are at least 44px', () => {
  it.each(['.tab', '.btn', '.playbtn'])('%s has a 44px minimum height', (sel) => {
    expect(rule(sel)).toMatch(/min-height:\s*44px/);
  });
  it('the Clear button has a 44px hit area', () => {
    expect(rule('.clear')).toMatch(/width:\s*44px/);
    expect(rule('.clear')).toMatch(/height:\s*44px/);
  });
  it('the Full alert summary pads to 44px (8px + 18px line + 18px)', () => {
    expect(rule('.acard summary')).toMatch(/padding:\s*8px 0 18px/);
  });
});
