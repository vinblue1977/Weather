import type { ComponentChildren } from 'preact';

/** The round-button header shared by the screens. */
export function Header({ left, title, sub, right }: { left?: ComponentChildren; title: string; sub?: string; right?: ComponentChildren }) {
  return (
    <header class="top">
      <div class="slot">{left}</div>
      <div class="c">
        {title}
        {sub ? <small>{sub}</small> : null}
      </div>
      <div class="slot end">{right}</div>
    </header>
  );
}
