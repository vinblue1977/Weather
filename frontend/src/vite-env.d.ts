/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The API's function URL, no trailing slash (the ApiUrl stack output). Build time; see docs/push.md. */
  readonly VITE_API_ORIGIN?: string;
  /** The VAPID public key (URL-safe base64, 65 bytes). Public by design. Build time; see docs/push.md. */
  readonly VITE_VAPID_PUBLIC_KEY?: string;
}
