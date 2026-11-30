"""Sending to one device: the outcomes, and what a dead subscription does to the stored device."""

import pytest

from push import notify as n
from push import webpush
from tests.support import SUBSCRIPTION, add_device


@pytest.fixture
def device(table, monkeypatch):
    monkeypatch.setattr(n, "_private_key", lambda: "unused")
    pk = add_device(table, "device-1")
    return pk, table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]


def _gone(*args, **kwargs):
    raise webpush.Gone("endpoint")


def test_sent(table, device, monkeypatch):
    calls = []
    monkeypatch.setattr(n, "send", lambda *a, **k: calls.append((a, k)))
    assert n.notify(table, device[1], {"title": "x"}, ttl=60, urgency="high", topic="t") == "sent"
    args, kwargs = calls[0]
    assert args[0]["endpoint"].startswith("https://web.push.apple.com/") and args[3] == "https://example.com"
    assert kwargs == {"ttl": 60, "urgency": "high", "topic": "t"}


def test_no_subscription_sends_nothing(table, device, monkeypatch):
    monkeypatch.setattr(n, "send", lambda *a, **k: pytest.fail("must not send"))
    assert n.notify(table, {"PK": device[0]}, {}) == "none"


def test_gone_removes_only_the_subscription(table, device, monkeypatch):
    monkeypatch.setattr(n, "send", _gone)
    assert n.notify(table, device[1], {}) == "gone"
    profile = table.get_item(Key={"PK": device[0], "SK": "PROFILE"})["Item"]
    assert "subscription" not in profile and profile["ttl"]


def test_gone_for_a_device_deleted_meanwhile_creates_nothing(table, device, monkeypatch):
    monkeypatch.setattr(n, "send", _gone)
    table.delete_item(Key={"PK": device[0], "SK": "PROFILE"})
    assert n.notify(table, device[1], {}) == "gone"
    assert table.get_item(Key={"PK": device[0], "SK": "PROFILE"}).get("Item") is None


def test_other_failures_are_reported_without_the_endpoint_in_the_log(table, device, monkeypatch, caplog):
    def boom(*a, **k):
        raise OSError(f"cannot reach {SUBSCRIPTION['endpoint']}")

    monkeypatch.setattr(n, "send", boom)
    assert n.notify(table, device[1], {}) == "failed"
    assert "OSError" in caplog.text and "web.push" not in caplog.text


def test_private_key_comes_from_ssm_once(monkeypatch):
    calls = []

    class Ssm:
        def get_parameter(self, **kwargs):
            calls.append(kwargs)
            return {"Parameter": {"Value": "secret"}}

    monkeypatch.setenv("VAPID_KEY_PARAM", "/weather/vapid-private-key")
    monkeypatch.setattr(n.boto3, "client", lambda service: Ssm())
    n._private_key.cache_clear()
    assert n._private_key() == n._private_key() == "secret"
    assert calls == [{"Name": "/weather/vapid-private-key", "WithDecryption": True}]
    n._private_key.cache_clear()
