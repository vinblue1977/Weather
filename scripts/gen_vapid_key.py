#!/usr/bin/env python3
"""Make a Web Push (VAPID) key pair and print it. Nothing is written to a file or a log.

Not part of the lockfiles: `cryptography` is not a dev dependency, so run it with
    uv run --with cryptography python scripts/gen_vapid_key.py
Print only: the private key goes to your terminal once. Store it right away (docs/deploy.md), then clear the scrollback.
"""

import base64
import sys

try:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
except ImportError:
    sys.exit("This script needs `cryptography`. Run it as:\n  uv run --with cryptography python scripts/gen_vapid_key.py")


def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def main() -> None:
    key = ec.generate_private_key(ec.SECP256R1())
    private = b64url(key.private_numbers().private_value.to_bytes(32, "big"))
    public = b64url(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
    print("Private key (base64url, raw 32-byte scalar). Secret: store it in SSM, never in the repo or a chat:")
    print(f"  {private}\n")
    print("Public key (base64url, uncompressed point). Not secret; the app subscribes to push with it:")
    print(f"  {public}\n")
    print("Store the private key (standard tier, AWS-managed key), replacing <private key> with the value above:")
    print(
        "  aws ssm put-parameter --region us-east-2 --name /weather/vapid-private-key --type SecureString --value '<private key>'"
    )


if __name__ == "__main__":
    main()
