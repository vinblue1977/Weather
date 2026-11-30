import { Header } from '../components/Header';

export function Placeholder({ title, back }: { title: string; back?: string }) {
  return (
    <>
      <Header left={back ? <a class="ib" href={back} aria-label="Back">‹</a> : undefined} title={title} />
      <p class="muted center">Coming soon.</p>
    </>
  );
}
