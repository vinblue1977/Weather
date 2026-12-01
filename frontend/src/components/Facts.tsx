import { Fragment } from 'preact';
import type { Fact } from '../weather/summary';

/** The one-line summary under the Today headline: items with even gaps, dim words, bright figures, dot separators drawn in CSS. */
export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <span class="facts">
      {facts.map((f, i) => (
        <Fragment key={f.key}>
          {/* A real space between items keeps the text and accessible name readable; flex layout ignores it. */}
          {i > 0 ? ' ' : null}
          <span class={`fact fact-${f.key}`}>
          <span class="fl">{f.label}</span>
          {f.value ? (
            <>
              {' '}
              <span class="fv">{f.value}</span>
            </>
          ) : null}
          </span>
        </Fragment>
      ))}
    </span>
  );
}
