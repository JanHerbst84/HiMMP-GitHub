"""Private Chrome DevTools pipe and loopback confinement shared by browser audits."""

from __future__ import annotations

import base64
import fcntl
import ipaddress
import json
import os
import re
import select
import shutil
import socket
import socketserver
import subprocess
import threading
import time
from contextlib import ExitStack
from pathlib import Path
from typing import Any
from urllib.parse import urldefrag, urlsplit

from chrome_profile import chrome_profile


class QAError(Exception):
    """Usage, page or browser failure (exit 2)."""


class _CommandTimeout(QAError):
    """A DevTools command did not receive a response by its deadline."""


CHROME_STARTUP_TIMEOUT = 60.0


def find_chrome(override: str | None = None) -> str:
    candidate = override or os.environ.get("REVIEW_PAGE_QA_CHROME")
    if candidate:
        return candidate
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"):
        found = shutil.which(name)
        if found:
            return found
    raise QAError("no headless Chrome/Chromium found; set REVIEW_PAGE_QA_CHROME")


WRITE_GUARD_JS = """(() => {
  window.__qaBlocked = [];
  const ok = (m) => !m || /^(GET|HEAD|OPTIONS)$/i.test(m);
  const note = (m, u) => { window.__qaBlocked.push(String(m).toUpperCase() + " " + String(u).slice(0, 120)); };
  const f = window.fetch;
  window.fetch = function (input, init) {
    const m = (init && init.method) || (input && input.method);
    if (!ok(m)) { note(m, (input && input.url) || input); return Promise.reject(new TypeError("blocked by review_page_qa")); }
    return f.apply(this, arguments);
  };
  if (navigator.sendBeacon) navigator.sendBeacon = (u) => { note("BEACON", u); return false; };
  const open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m) { this.__qaMethod = m; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () { if (!ok(this.__qaMethod)) { note(this.__qaMethod, ""); throw new TypeError("blocked by review_page_qa"); } return send.apply(this, arguments); };
  HTMLFormElement.prototype.submit = function () { note("FORM", this.action); };
  if (window.WebSocket) {
    const Blocked = function (u) { note("WEBSOCKET", u); throw new DOMException("blocked by review_page_qa", "SecurityError"); };
    Blocked.CONNECTING = 0; Blocked.OPEN = 1; Blocked.CLOSING = 2; Blocked.CLOSED = 3;
    window.WebSocket = Blocked;
  }
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    if (window[name]) window[name] = function () { note(name.toUpperCase(), ""); throw new DOMException("blocked by review_page_qa", "SecurityError"); };
  }
  addEventListener("submit", (e) => e.preventDefault(), true);
})();"""


def is_loopback_host(host: str) -> bool:
    host = host.strip("[]").lower()
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def target_origin(url: str) -> tuple[str, int] | None:
    """(host, port) of an http target; None for a file target (no network allowed)."""
    parts = urlsplit(url)
    if parts.scheme.lower() != "http":
        return None
    return (parts.hostname or "").lower(), parts.port or 80


HEADER_NAME_RE = re.compile(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
CONTROL_RE = re.compile(r"[\x00-\x08\x0a-\x1f\x7f]")


def parse_request_head(lines: list[str]) -> tuple[str, str, str, list[tuple[str, str]], dict[str, str]] | str:
    """Strictly parse a CRLF-split request head; a string return is the reason to refuse it.

    Bare CR/LF or other control characters, malformed request lines, header names or versions,
    and ambiguous body framing are refused, so nothing smuggled inside a header can reach the
    upstream as a second request.
    """
    if any(CONTROL_RE.search(ln) for ln in lines):
        return "control character or bare CR/LF in request head"
    bits = lines[0].split(" ")
    if len(bits) != 3 or not re.fullmatch(r"HTTP/1\.[01]", bits[2]) or not re.fullmatch(r"[A-Z]+", bits[0]):
        return "malformed request line"
    pairs: list[tuple[str, str]] = []
    for ln in lines[1:]:
        name, sep, value = ln.partition(":")
        if not sep or not HEADER_NAME_RE.match(name):
            return "malformed header"
        pairs.append((name, value.strip()))
    headers: dict[str, str] = {}
    for name, value in pairs:
        key = name.lower()
        if key in headers and key in ("content-length", "transfer-encoding", "host"):
            return f"duplicate {key} header"
        headers[key] = value
    if "content-length" in headers and "transfer-encoding" in headers:
        return "ambiguous body framing"
    if "content-length" in headers and not headers["content-length"].isdigit():
        return "malformed content-length"
    return bits[0], bits[1], bits[2], pairs, headers


def devtools_refusal(method: str, url: str, origin: tuple[str, int] | None, file_target: bool,
                     block_writes: bool) -> str | None:
    """DevTools-level policy (second layer in front of the proxy): target origin only, GET only unless writes allowed."""
    parts = urlsplit(url)
    scheme = parts.scheme.lower()
    if scheme in ("data", "blob", "about", "chrome-extension", "chrome") or (scheme == "file" and file_target):
        return None  # no network involved
    try:
        port = parts.port or 80
    except ValueError:
        return "malformed URL"
    if scheme != "http" or origin is None or ((parts.hostname or "").lower(), port) != origin:
        return "other origin"
    if block_writes and method.upper() != "GET":
        return "write method"
    return None


class ConfinementProxy:
    """Loopback HTTP proxy that every browser connection is routed through.

    Read-only mode forwards only GET requests without a body or upgrade to the
    exact target origin; everything else (other origins, CONNECT tunnels and
    therefore WebSockets and https, non-GET methods, request bodies) is answered
    with 403 and recorded. With ``allow_writes`` every request and tunnel to the
    target origin is relayed, other origins stay refused.
    """

    read_methods = ("GET",)

    def __init__(self, origin: tuple[str, int] | None, allow_writes: bool, timeout: float):
        self.origin = origin
        self.allow_writes = allow_writes
        self.timeout = timeout
        self.blocked: list[str] = []
        self.background_refused = 0
        self._lock = threading.Lock()
        proxy = self

        class Handler(socketserver.BaseRequestHandler):
            def handle(self) -> None:
                try:
                    proxy._serve(self.request)
                except OSError:
                    pass

        self.server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.port = self.server.server_address[1]
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self._thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()

    def _same_origin(self, host: str, port: int) -> bool:
        return self.origin is not None and (host.strip("[]").lower(), port) == self.origin

    def decide(self, method: str, target: str, headers: dict[str, str]) -> str | None:
        """Reason to refuse the request, or None to forward it."""
        method = method.upper()
        if method == "CONNECT":
            host, _, port = target.rpartition(":")
            ok = port.isdigit() and self._same_origin(host, int(port))
            return None if ok and self.allow_writes else "tunnel (WebSocket/https)"
        parts = urlsplit(target)
        try:
            port = parts.port or 80
        except ValueError:
            return "malformed URL"
        if parts.scheme.lower() != "http" or not self._same_origin(parts.hostname or "", port):
            return "other origin"
        if self.allow_writes:
            return None
        if method not in self.read_methods:
            return "write method"
        if "upgrade" in headers:
            return "protocol upgrade (WebSocket)"
        if headers.get("transfer-encoding") or headers.get("content-length", "0").strip() not in ("", "0"):
            return "request body"
        return None

    def _refuse(self, sock: socket.socket, line: str, reason: str) -> None:
        host = (urlsplit(line.split(" ", 1)[-1]).hostname or line.split(" ", 1)[-1].rpartition(":")[0]).lower()
        with self._lock:
            if reason == "other origin" or reason.startswith("tunnel"):
                if any(host == h or host.endswith("." + h) for h in CHROME_SERVICE_HOSTS):
                    self.background_refused += 1
                    return self._send_refusal(sock)
            self.blocked.append(f"proxy: {line[:160]} [{reason}]")
        self._send_refusal(sock)

    @staticmethod
    def _send_refusal(sock: socket.socket) -> None:
        sock.sendall(b"HTTP/1.1 403 Forbidden\r\nX-Review-Page-QA: blocked\r\nContent-Length: 0\r\n"
                     b"Connection: close\r\n\r\n")

    def _serve(self, sock: socket.socket) -> None:
        sock.settimeout(self.timeout)
        data = b""
        while b"\r\n\r\n" not in data:
            chunk = sock.recv(65536)
            if not chunk:
                return
            data += chunk
            if len(data) > 1 << 16:
                return self._refuse(sock, data[:80].decode("latin-1"), "oversized request head")
        head, rest = data.split(b"\r\n\r\n", 1)
        lines = head.decode("latin-1").split("\r\n")
        parsed = parse_request_head(lines)
        if isinstance(parsed, str):
            return self._refuse(sock, lines[0][:120], parsed)
        method, target, version, pairs, headers = parsed
        reason = self.decide(method, target, headers)
        if reason:
            return self._refuse(sock, f"{method} {target}", reason)
        assert self.origin is not None
        try:
            upstream = socket.create_connection(self.origin, timeout=self.timeout)
        except OSError:
            sock.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            return
        with upstream:
            if method.upper() == "CONNECT":
                sock.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                upstream.sendall(rest)
                return self._relay(sock, upstream, both=True)
            parts = urlsplit(target)
            path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
            upgrade = self.allow_writes and "upgrade" in headers
            drop = {"proxy-connection", "keep-alive", "proxy-authorization", "host"} | (set() if upgrade else {"connection"})
            out = ([f"{method} {path} {version}", f"Host: {parts.netloc}"]
                   + [f"{k}: {v}" for k, v in pairs if k.lower() not in drop])
            if not upgrade:
                out.append("Connection: close")
            upstream.sendall(("\r\n".join(out) + "\r\n\r\n").encode("latin-1") + (rest if self.allow_writes else b""))
            self._relay(sock, upstream, both=self.allow_writes)

    def _relay(self, client: socket.socket, upstream: socket.socket, both: bool) -> None:
        """Copy upstream -> client until EOF; with ``both`` also client -> upstream (write mode only)."""
        socks = [client, upstream] if both else [upstream]
        while True:
            ready, _, _ = select.select(socks, [], [], self.timeout)
            if not ready:
                return
            for src in ready:
                chunk = src.recv(65536)
                if not chunk:
                    return
                (upstream if src is client else client).sendall(chunk)


CHROME_QUIET_FLAGS = [
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps",
    "--disable-domain-reliability", "--no-pings", "--disable-breakpad", "--disable-client-side-phishing-detection",
    "--metrics-recording-only", "--disable-quic", "--disable-extensions", "--no-service-autorun",
    "--disable-component-extensions-with-background-pages", "--disable-field-trial-config",
    "--disable-search-engine-choice-screen", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    "--disable-features=OptimizationHints,OptimizationHintsFetching,OptimizationGuideModelDownloading,MediaRouter,"
    "DialMediaRouteProvider,Translate,AutofillServerCommunication,CertificateTransparencyComponentUpdater,"
    "NetworkTimeServiceQuerying,PrivacySandboxSettings4,InterestFeedContentSuggestions,HttpsUpgrades,LensOverlay",
]
# Chrome's own background traffic still reaches the proxy; it is refused like everything else but not listed.
CHROME_SERVICE_HOSTS = ("google.com", "googleapis.com", "gstatic.com", "gvt1.com", "gvt2.com")


class Browser:
    proxy_type = ConfinementProxy

    def __init__(self, chrome: str, block_writes: bool, timeout: float, origin: tuple[str, int] | None = None,
                 file_target: bool = False, *, hide_scrollbars: bool = True):
        self.timeout = timeout
        self.block_writes = block_writes
        self.origin = origin
        self.file_target = file_target
        self._blocked: list[str] = []
        self.loaded: set[str] = set()
        self.caption_requests: dict[str, dict[tuple[str, str], set[str]]] = {}
        self._id = 0
        self._buf = b""
        try:
            with ExitStack() as resources:
                profile = resources.enter_context(chrome_profile("rpqa"))
                self.proxy = self.proxy_type(origin, not block_writes, timeout)
                resources.callback(self.proxy.close)
                with ExitStack() as child_pipes:
                    to_chrome_r, self._w = os.pipe()
                    child_pipes.callback(os.close, to_chrome_r)
                    resources.callback(os.close, self._w)
                    self._r, from_chrome_w = os.pipe()
                    resources.callback(os.close, self._r)
                    child_pipes.callback(os.close, from_chrome_w)
                    a = fcntl.fcntl(to_chrome_r, fcntl.F_DUPFD, 10)
                    child_pipes.callback(os.close, a)
                    b = fcntl.fcntl(from_chrome_w, fcntl.F_DUPFD, 10)
                    child_pipes.callback(os.close, b)

                    def child_fds() -> None:
                        os.dup2(a, 3)
                        os.dup2(b, 4)

                    cmd = [chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                           *(["--hide-scrollbars"] if hide_scrollbars else []), "--mute-audio", "--force-device-scale-factor=1", "--remote-debugging-pipe",
                           "--autoplay-policy=user-gesture-required", f"--user-data-dir={profile}",
                           # Every connection, loopback included (<-loopback>), goes through the confinement proxy.
                           f"--proxy-server=http://127.0.0.1:{self.proxy.port}", "--proxy-bypass-list=<-loopback>",
                           *CHROME_QUIET_FLAGS, "about:blank"]
                    env = dict(os.environ, TMPDIR=profile)  # Chrome's own temp dirs go away with the profile
                    self.proc = subprocess.Popen(cmd, preexec_fn=child_fds, close_fds=False, stdin=subprocess.DEVNULL,
                                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
                self._resources = resources.pop_all()
        except OSError as exc:
            raise QAError(f"cannot start browser {chrome}: {exc}") from exc
        try:
            self.call("Fetch.enable", {"patterns": [{"urlPattern": "*", "requestStage": "Request"}]},
                      timeout=max(CHROME_STARTUP_TIMEOUT, timeout))
        except BaseException as exc:
            self.close()
            if isinstance(exc, _CommandTimeout):
                raise QAError("browser startup timed out waiting for Fetch.enable") from exc
            raise

    def _post(self, method: str, params: dict | None, session: str | None) -> int:
        self._id += 1
        msg: dict[str, Any] = {"id": self._id, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        data = json.dumps(msg).encode() + b"\0"
        try:
            os.write(self._w, data)
        except OSError as exc:
            raise QAError(f"browser connection lost: {exc}") from exc
        return self._id

    def _next(self, deadline: float) -> dict | None:
        while b"\0" not in self._buf:
            left = deadline - time.monotonic()
            if left <= 0:
                return None
            ready, _, _ = select.select([self._r], [], [], left)
            if not ready:
                return None
            chunk = os.read(self._r, 1 << 20)
            if not chunk:
                raise QAError("browser exited unexpectedly")
            self._buf += chunk
        raw, self._buf = self._buf.split(b"\0", 1)
        try:
            return json.loads(raw)
        except ValueError as exc:
            raise QAError(f"unreadable DevTools message: {exc}") from exc

    @property
    def blocked(self) -> list[str]:
        return self._blocked + self.proxy.blocked

    def refuse_reason(self, method: str, url: str) -> str | None:
        return devtools_refusal(method, url, self.origin, self.file_target, self.block_writes)

    def _event(self, msg: dict) -> None:
        method = msg.get("method")
        params = msg.get("params", {})
        if method == "Fetch.requestPaused":
            req = params.get("request", {})
            session = msg.get("sessionId")
            reason = self.refuse_reason(req.get("method", "GET"), req.get("url", ""))
            if reason:
                self._blocked.append(f"{req.get('method')} {req.get('url', '')[:120]} [{reason}]")
                self._post("Fetch.failRequest", {"requestId": params["requestId"], "errorReason": "BlockedByClient"}, session)
            else:
                self._post("Fetch.continueRequest", {"requestId": params["requestId"]}, session)
        elif method == "Page.loadEventFired":
            self.loaded.add(msg.get("sessionId", ""))
        elif method == "Network.requestWillBeSent" and params.get("type") == "TextTrack":
            session = self.caption_requests.get(msg.get("sessionId", ""))
            if session is not None:
                key = params.get("frameId", ""), urldefrag(params["request"]["url"]).url
                session.setdefault(key, set()).add(params["requestId"])

    def call(self, method: str, params: dict | None = None, session: str | None = None,
             timeout: float | None = None) -> dict:
        ident = self._post(method, params, session)
        deadline = time.monotonic() + (timeout or self.timeout)
        while True:
            msg = self._next(deadline)
            if msg is None:
                raise _CommandTimeout(f"browser timed out on {method}")
            if "method" in msg:
                self._event(msg)
            elif msg.get("id") == ident:
                if "error" in msg:
                    raise QAError(f"{method} failed: {msg['error'].get('message')}")
                return msg.get("result", {})

    def pump(self, seconds: float) -> None:
        deadline = time.monotonic() + seconds
        while True:
            msg = self._next(deadline)
            if msg is None:
                return
            if "method" in msg:
                self._event(msg)

    def wait_load(self, session: str, timeout: float) -> bool:
        deadline = time.monotonic() + timeout
        while session not in self.loaded:
            msg = self._next(deadline)
            if msg is None:
                return False
            if "method" in msg:
                self._event(msg)
        return True

    def close(self) -> None:
        try:
            self._post("Browser.close", None, None)
            self.proc.wait(timeout=10)
        except (QAError, subprocess.TimeoutExpired):
            self.proc.kill()
            self.proc.wait()
        finally:
            self._resources.close()


class Tab:
    def __init__(self, browser: Browser, width: int, height: int, theme: str):
        self.b = browser
        target = browser.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.target = target
        self.s = browser.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        call = lambda m, p=None: browser.call(m, p, self.s)  # noqa: E731
        call("Fetch.enable", {"patterns": [{"urlPattern": "*", "requestStage": "Request"}]})
        if browser.block_writes:
            call("Page.addScriptToEvaluateOnNewDocument", {"source": WRITE_GUARD_JS})
        call("Page.enable")
        call("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": False})
        call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": theme},
                                                         {"name": "prefers-reduced-motion", "value": "reduce"}]})

    def eval(self, expression: str, timeout: float | None = None) -> Any:
        res = self.b.call("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True},
                          self.s, timeout)
        if "exceptionDetails" in res:
            detail = res["exceptionDetails"]
            text = detail.get("exception", {}).get("description") or detail.get("text")
            raise QAError(f"page probe failed: {text}")
        return res.get("result", {}).get("value")

    def screenshot_bytes(self, **params) -> bytes:
        result = self.b.call("Page.captureScreenshot", {"format": "png", **params}, self.s)
        return base64.b64decode(result["data"])

    def screenshot(self, path: Path) -> None:
        path.write_bytes(self.screenshot_bytes())

    def key(self, name: str, code: int) -> None:
        for kind in ("rawKeyDown", "keyUp"):
            self.b.call("Input.dispatchKeyEvent", {"type": kind, "key": name, "code": name,
                                                   "windowsVirtualKeyCode": code, "nativeVirtualKeyCode": code}, self.s)

    def close(self) -> None:
        self.b.caption_requests.pop(self.s, None)
        try:
            self.b.call("Target.closeTarget", {"targetId": self.target})
        except QAError:
            pass
