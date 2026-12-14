import { describe, expect, it } from 'vitest';

import mapCss from './map/map.css?raw';
import appCss from './styles.css?raw';

const css = appCss + mapCss;

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const m = new RegExp(`^${selector.replace(/[.[\]]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'm').exec(css);
  if (!m) throw new Error(`no rule for ${selector}`);
  return m[1] ?? '';
}

describe('tap targets are at least 44px', () => {
  it.each(['.tab', '.btn', '.playbtn'])('%s has a 44px minimum height', (sel) => {
    expect(rule(sel)).toMatch(/min-height:\s*44px/);
  });
  it('the Clear button has a 44px hit area', () => {
    expect(rule('.clear')).toMatch(/width:\s*44px/);
    expect(rule('.clear')).toMatch(/height:\s*44px/);
  });
  it('the Full alert summary pads to 44px (17px line + 2 x 13px)', () => {
    expect(rule('.acard summary')).toMatch(/padding:\s*13px 0/);
  });
});
