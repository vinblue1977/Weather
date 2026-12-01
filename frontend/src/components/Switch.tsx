/** An on/off switch, as the mock draws it. The label is read out by screen readers; the visible text sits beside it. */
export function Switch({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} class={`sw${on ? ' on' : ''}`} onClick={() => onChange(!on)} />
  );
}

/** Pick one of a few options, as a pill-shaped segmented control. */
export function Segmented<T extends string>({ value, options, label, disabled, onChange }: { value: T; options: readonly { id: T; text: string }[]; label: string; disabled?: boolean; onChange: (next: T) => void }) {
  return (
    <div class="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button type="button" role="radio" aria-checked={value === o.id} disabled={disabled} class={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}
