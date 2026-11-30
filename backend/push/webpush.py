"""Web Push to installed home-screen apps (iOS 16.4+, other browsers too): RFC 8291 encryption, RFC 8292 VAPID.

Built on `cryptography` only. The payload is encrypted to the browser's key, and each request is signed with
our VAPID key so the push service knows it comes from this app.
"""

from __future__ import annotations

import base64
import json
import os
import time
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

# Push services we send to. The server POSTs to the subscription's endpoint, so only known hosts are allowed.
PUSH_HOSTS = ("web.push.apple.com", "fcm.googleapis.com", "updates.push.services.mozilla.com")
RECORD_SIZE = 4096


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A push service answers 201 or an error. A redirect would also carry our Authorization header to the new host, so
    it is refused (urllib then raises HTTPError with the 3xx code, which is a failed delivery)."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: ANN001, ANN201
        return None


_opener = urllib.request.build_opener(_NoRedirect)


def _open(request: urllib.request.Request, timeout: float) -> Any:
    return _opener.open(request, timeout=timeout)


class Gone(Exception):
    """The subscription no longer exists (404/410): delete it."""


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def unb64url(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def allowed_endpoint(endpoint: str) -> bool:
    parts = urlsplit(endpoint)
    host = parts.hostname or ""
    return parts.scheme == "https" and (host in PUSH_HOSTS or host.endswith(".notify.windows.com"))


def valid_keys(p256dh: str, auth: str) -> bool:
    """A subscription's keys are usable: p256dh is 65 bytes and a real point on P-256, auth is 16 bytes."""
    try:
        point, secret = unb64url(p256dh), unb64url(auth)
        if len(point) != 65 or len(secret) != 16:
            return False
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), point)
    except ValueError:  # bad base64 (binascii.Error) or a point not on the curve
        return False
    return True


def _hkdf(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(ikm)


def _public_bytes(key: ec.EllipticCurvePublicKey) -> bytes:
    return key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)


def encrypt(payload: bytes, p256dh: str, auth: str, salt: bytes | None = None, server_key: Any = None) -> bytes:
    """aes128gcm body for one record (RFC 8188 / 8291)."""
    ua_public = unb64url(p256dh)
    server_key = server_key or ec.generate_private_key(ec.SECP256R1())
    as_public = _public_bytes(server_key.public_key())
    shared = server_key.exchange(ec.ECDH(), ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_public))
    ikm = _hkdf(unb64url(auth), shared, b"WebPush: info\x00" + ua_public + as_public, 32)
    salt = salt or os.urandom(16)
    cek = _hkdf(salt, ikm, b"Content-Encoding: aes128gcm\x00", 16)
    nonce = _hkdf(salt, ikm, b"Content-Encoding: nonce\x00", 12)
    ciphertext = AESGCM(cek).encrypt(nonce, payload + b"\x02", None)  # 0x02: last (only) record
    header = salt + RECORD_SIZE.to_bytes(4, "big") + bytes([len(as_public)]) + as_public
    return header + ciphertext


def vapid_header(endpoint: str, private_key_b64: str, subject: str) -> str:
    """`Authorization: vapid t=<JWT>, k=<public key>` for this push service."""
    key = ec.derive_private_key(int.from_bytes(unb64url(private_key_b64), "big"), ec.SECP256R1())
    parts = urlsplit(endpoint)
    claims = {"aud": f"{parts.scheme}://{parts.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": subject}
    signing_input = b64url(json.dumps({"typ": "JWT", "alg": "ES256"}).encode()) + "." + b64url(json.dumps(claims).encode())
    r, s = decode_dss_signature(key.sign(signing_input.encode(), ec.ECDSA(hashes.SHA256())))
    jwt = signing_input + "." + b64url(r.to_bytes(32, "big") + s.to_bytes(32, "big"))
    return f"vapid t={jwt}, k={b64url(_public_bytes(key.public_key()))}"


URGENCIES = ("very-low", "low", "normal", "high")


def send(
    subscription: dict[str, Any],
    message: dict[str, Any],
    private_key_b64: str,
    subject: str,
    ttl: int = 86400,
    urgency: str = "high",
    topic: str | None = None,
) -> None:
    """Deliver one notification. Raises Gone when the subscription is expired or revoked.

    `topic` (RFC 8030, up to 32 URL-safe characters) makes the push service replace a message still waiting for an
    offline phone instead of delivering both.
    """
    endpoint = subscription["endpoint"]
    if not allowed_endpoint(endpoint):
        raise ValueError("Not a known push service")
    if urgency not in URGENCIES:
        raise ValueError("Unknown urgency")
    body = encrypt(json.dumps(message).encode(), subscription["keys"]["p256dh"], subscription["keys"]["auth"])
    headers = {
        "Authorization": vapid_header(endpoint, private_key_b64, subject),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": urgency,
    }
    if topic:
        headers["Topic"] = topic
    request = urllib.request.Request(endpoint, data=body, method="POST", headers=headers)  # noqa: S310 - allow-listed https only
    try:
        with _open(request, 5):  # short: runs inside the alert poller
            return
    except urllib.error.HTTPError as exc:
        if exc.code in (404, 410):
            raise Gone(endpoint) from exc
        raise
