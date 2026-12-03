import { useState } from 'preact/hooks';

interface Props {
  url: string;
  left: number;
  top: number;
  onOk: () => void;
  onErr: () => void;
}

/**
 * One tile of the NWS warnings layer. The new image loads in a hidden element first and replaces the shown one only once it
 * has arrived, so the warnings never blink out when the tile is refreshed, and a failed refresh keeps the older image.
 */
export function AlertsTile({ url, left, top, onOk, onErr }: Props) {
  const [shown, setShown] = useState<string | null>(null);
  const pos = { left: `${left}px`, top: `${top}px` };
  return (
    <>
      {shown ? <img class="tile alerts" alt="" draggable={false} src={shown} style={pos} /> : null}
      {shown !== url ? (
        <img
          class="tile alerts pre"
          alt=""
          draggable={false}
          src={url}
          style={{ ...pos, visibility: 'hidden' }}
          onLoad={() => {
            setShown(url);
            onOk();
          }}
          onError={onErr}
        />
      ) : null}
    </>
  );
}
