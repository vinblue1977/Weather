"""A push service must not be able to bounce our request (and its Authorization header) to another host."""

import http.server
import threading
import urllib.error
import urllib.request

import pytest

from push import webpush


class Recorder(http.server.BaseHTTPRequestHandler):
    seen: list[dict[str, str]] = []

    def do_POST(self):  # noqa: N802 - http.server's name
        Recorder.seen.append({"path": self.path, "authorization": self.headers.get("Authorization", "")})
        self.send_response(201)
        self.end_headers()

    def log_message(self, format, *args):  # noqa: A002
        return None


def serve(handler):
    server = http.server.HTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


@pytest.mark.parametrize("code", [301, 302, 307, 308])
def test_redirects_are_refused_and_never_followed(code):
    Recorder.seen = []
    target = serve(Recorder)

    class Redirector(http.server.BaseHTTPRequestHandler):
        def do_POST(self):  # noqa: N802
            self.send_response(code)
            self.send_header("Location", f"http://127.0.0.1:{target.server_port}/stolen")
            self.end_headers()

        def log_message(self, format, *args):  # noqa: A002
            return None

    origin = serve(Redirector)
    try:
        request = urllib.request.Request(  # noqa: S310
            f"http://127.0.0.1:{origin.server_port}/push", data=b"x", method="POST", headers={"Authorization": "vapid t=secret"}
        )
        with pytest.raises(urllib.error.HTTPError) as error:
            webpush._open(request, 5)
        assert error.value.code == code
        assert Recorder.seen == []  # the target never saw the request or the VAPID token
    finally:
        origin.shutdown()
        target.shutdown()


def test_normal_answers_still_work():
    Recorder.seen = []
    server = serve(Recorder)
    try:
        request = urllib.request.Request(f"http://127.0.0.1:{server.server_port}/ok", data=b"x", method="POST")  # noqa: S310
        with webpush._open(request, 5) as response:
            assert response.status == 201
        assert [s["path"] for s in Recorder.seen] == ["/ok"]
    finally:
        server.shutdown()


def test_send_reports_a_redirect_as_a_failed_delivery_not_as_gone(monkeypatch):
    def refuse(request, timeout):
        raise urllib.error.HTTPError(request.full_url, 302, "Found", {}, None)  # pyright: ignore[reportArgumentType]

    monkeypatch.setattr(webpush, "_open", refuse)
    from tests.test_webpush_send import _subscription

    key = webpush.b64url((1).to_bytes(32, "big"))
    with pytest.raises(urllib.error.HTTPError) as error:
        webpush.send(_subscription(), {}, key, "https://example.com")
    assert error.value.code == 302 and not isinstance(error.value, webpush.Gone)
