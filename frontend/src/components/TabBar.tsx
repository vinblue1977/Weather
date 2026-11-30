import { TABS } from '../routes';

export function TabBar({ active }: { active: string }) {
  return (
    <nav class="tabs" aria-label="Main">
      {TABS.map((t) => (
        <a class="tab" href={t.href} aria-current={active === t.href ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}
