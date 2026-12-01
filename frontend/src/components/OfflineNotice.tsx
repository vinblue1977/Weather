/** The calm line shown while older data is on screen because the network is out. */
export function OfflineNotice({ text }: { text: string }) {
  return (
    <p class="offline" role="status">
      <span class="dot" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}
