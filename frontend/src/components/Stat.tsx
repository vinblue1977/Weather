export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div class="st">
      <div class="sl">{label}</div>
      <div class="sv">{value}</div>
    </div>
  );
}
