import type { VNode } from 'preact';
import { describe, expect, it, vi } from 'vitest';

import { SearchPanel } from './SearchPanel';

type Node = VNode<{ children?: unknown; class?: string; onClick?: () => void; role?: string }>;

const raleigh = { name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake', lat: 35.7721, lon: -78.6386 };

describe('SearchPanel', () => {
  it('renders nothing when hidden', () => {
    expect(SearchPanel({ phase: 'hidden', results: [], onPick: vi.fn(), onRetry: vi.fn() })).toBeNull();
  });

  it('shows a calm offline message, announced politely', () => {
    const v = SearchPanel({ phase: 'offline', results: [], onPick: vi.fn(), onRetry: vi.fn() }) as Node;
    expect(v.props.role).toBe('status');
    expect(JSON.stringify(v.props.children)).toContain('Search needs a connection');
  });

  it('lists results as buttons that pick the place', () => {
    const onPick = vi.fn();
    const list = SearchPanel({ phase: 'results', results: [raleigh], onPick, onRetry: vi.fn() }) as Node;
    const li = (list.props.children as Node[])[0] as Node;
    const button = li.props.children as Node;
    expect(button.type).toBe('button');
    button.props.onClick?.();
    expect(onPick).toHaveBeenCalledWith(raleigh);
  });

  it('offers a retry on error', () => {
    const onRetry = vi.fn();
    const v = SearchPanel({ phase: 'error', results: [], onPick: vi.fn(), onRetry }) as Node;
    expect(v.props.role).toBe('alert');
    const retry = (v.props.children as Node[]).find((k) => k.type === 'button');
    retry?.props.onClick?.();
    expect(onRetry).toHaveBeenCalled();
  });
});
