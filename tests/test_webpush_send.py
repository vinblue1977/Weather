"""webpush.send: the request it makes, `Gone` for dead subscriptions, and the checks before any request."""

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from push import webpush


class _Ok:
    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return None


def _subscription(endpoint="https://web.push.apple.com/abc"):
    public = ec.generate_private_key(ec.SECP256R1()).public_key()
    p256dh = public.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return {"endpoint": endpoint, "keys": {"p256dh": webpush.b64url(p256dh), "auth": webpush.b64url(b"0123456789abcdef")}}


@pytest.fixture
def vapid_key():
    key = ec.generate_private_key(ec.SECP256R1())
    return webpush.b64url(key.private_numbers().private_value.to_bytes(32, "big"))


def test_send_posts_the_encrypted_message_with_urgency_ttl_and_topic(monkeypatch, vapid_key):
    seen = {}

    def urlopen(request, timeout):
        seen.update(request=request, timeout=timeout)
        return _Ok()

    monkeypatch.setattr(webpush.urllib.request, "urlopen", urlopen)
    webpush.send(_subscription(), {"title": "x"}, vapid_key, "https://example.com", ttl=7200, urgency="normal", topic="wxabc")
    request = seen["request"]
    assert request.get_method() == "POST" and seen["timeout"] == 5
    headers = {k.lower(): v for k, v in request.header_items()}
    assert headers["ttl"] == "7200" and headers["urgency"] == "normal" and headers["topic"] == "wxabc"
    assert headers["content-encoding"] == "aes128gcm" and headers["authorization"].startswith("vapid t=")


def test_send_defaults_to_high_urgency_and_no_topic(monkeypatch, vapid_key):
    seen = {}
    monkeypatch.setattr(webpush.urllib.request, "urlopen", lambda request, timeout: seen.update(request=request) or _Ok())
    webpush.send(_subscription(), {"title": "x"}, vapid_key, "https://example.com")
    headers = {k.lower(): v for k, v in seen["request"].header_items()}
    assert headers["urgency"] == "high" and "topic" not in headers and headers["ttl"] == "86400"


@pytest.mark.parametrize("code", [404, 410])
def test_expired_subscription_raises_gone(monkeypatch, vapid_key, code):
    def urlopen(request, timeout):
        raise webpush.urllib.error.HTTPError(request.full_url, code, "gone", {}, None)  # pyright: ignore[reportArgumentType]

    monkeypatch.setattr(webpush.urllib.request, "urlopen", urlopen)
    with pytest.raises(webpush.Gone):
        webpush.send(_subscription(), {"title": "x"}, vapid_key, "https://example.com")


def test_other_push_service_errors_are_not_gone(monkeypatch, vapid_key):
    def urlopen(request, timeout):
        raise webpush.urllib.error.HTTPError(request.full_url, 500, "boom", {}, None)  # pyright: ignore[reportArgumentType]

    monkeypatch.setattr(webpush.urllib.request, "urlopen", urlopen)
    with pytest.raises(webpush.urllib.error.HTTPError):
        webpush.send(_subscription(), {"title": "x"}, vapid_key, "https://example.com")


def test_send_refuses_unknown_hosts_and_urgencies_before_any_request(monkeypatch, vapid_key):
    monkeypatch.setattr(webpush.urllib.request, "urlopen", lambda *a, **k: pytest.fail("no request expected"))
    with pytest.raises(ValueError, match="push service"):
        webpush.send(_subscription("https://169.254.169.254/latest"), {}, vapid_key, "https://example.com")
    with pytest.raises(ValueError, match="urgency"):
        webpush.send(_subscription(), {}, vapid_key, "https://example.com", urgency="urgent")
