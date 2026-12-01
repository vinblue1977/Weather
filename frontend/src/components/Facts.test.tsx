import type { VNode } from 'preact';
import { describe, expect, it } from 'vitest';

import { cityFacts, summaryFacts } from '../weather/summary';
import { Facts } from './Facts';

type Node = VNode<{ children?: unknown; class?: string }>;

describe('summaryFacts', () => {
  it('lists condition, feels like, high and low in that order, rounded', () => {
    expect(summaryFacts('Clear', 24.6, { hi: 41.5, lo: 30.2 })).toEqual([
      { key: 'label', label: 'Clear', value: '' },
      { key: 'feels', label: 'Feels like', value: '25°' },
      { key: 'hi', label: 'H', value: '42°' },
      { key: 'lo', label: 'L', value: '30°' },
    ]);
  });

  it('leaves out high and low until the day is known, and keeps negatives', () => {
    expect(summaryFacts('Snow', -4.2).map((f) => f.key)).toEqual(['label', 'feels']);
    expect(summaryFacts('Snow', -4.2)[1]?.value).toBe('-4°');
  });
});

describe('cityFacts', () => {
  it('lists condition, high and low without feels like, rounded', () => {
    expect(cityFacts('Snow showers', { hi: 31.6, lo: 20.2 })).toEqual([
      { key: 'label', label: 'Snow showers', value: '' },
      { key: 'hi', label: 'H', value: '32°' },
      { key: 'lo', label: 'L', value: '20°' },
    ]);
  });

  it('is just the condition until the day is known', () => {
    expect(cityFacts('Rain').map((f) => f.key)).toEqual(['label']);
  });
});

describe('Facts', () => {
  it('renders one separate item per fact, each tagged with its key so CSS can drop the least important first', () => {
    const v = Facts({ facts: summaryFacts('Clear', 25, { hi: 42, lo: 30 }) }) as Node;
    expect(v.props.class).toBe('facts');
    const items = v.props.children as Node[];
    expect(items.map((i) => i.props.class)).toEqual(['fact fact-label', 'fact fact-feels', 'fact fact-hi', 'fact fact-lo']);
  });
});
