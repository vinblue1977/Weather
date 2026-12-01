import type { Fact } from '../weather/summary';

/** The one-line summary under the Today headline: items with even gaps, dim words, bright figures, dot separators drawn in CSS. */
export function Facts({ facts }: { facts: Fact[] }) {
  return (
    <div class="facts">
      {facts.map((f) => (
        <span key={f.key} class={`fact fact-${f.key}`}>
          <span class="fl">{f.label}</span>
          {f.value ? (
            <>
              {' '}
              <span class="fv">{f.value}</span>
            </>
          ) : null}
        </span>
      ))}
    </div>
  );
}
