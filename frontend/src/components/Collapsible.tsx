import { useEffect, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';

interface Props {
  title: string;
  /** Short live summary shown on the closed header, e.g. "On · Severe+". */
  summary: string;
  /** Dimmed header; with `disabled` it cannot be opened. */
  dimmed?: boolean;
  disabled?: boolean;
  children: ComponentChildren;
}

/** A card that opens and closes in place: a header button with the title, a muted summary and a chevron. Closed by default. */
export function Collapsible({ title, summary, dimmed = false, disabled = false, children }: Props) {
  const [open, setOpen] = useState(false);
  // A card that becomes unavailable closes, so it does not pop open again by itself later.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  const shown = open && !disabled;
  const id = `sec-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return (
    <section class={`card flush coll${dimmed ? ' dim' : ''}`}>
      <button type="button" class="collhead" aria-expanded={shown} aria-controls={shown ? id : undefined} disabled={disabled} onClick={() => setOpen(!open)}>
        <span class="collt">{title}</span>
        <span class="colls">{summary}</span>
        <span class={shown ? 'chev up' : 'chev'} aria-hidden="true">›</span>
      </button>
      {shown ? (
        <div class="collbody" id={id}>
          {children}
        </div>
      ) : null}
    </section>
  );
}
