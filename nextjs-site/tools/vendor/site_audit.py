"""Audit rendered website layout, metadata, fonts and dialog scroll locking with Chrome."""

from __future__ import annotations

import base64
import http.client
import json
from contextlib import closing, contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from _cdp_browser import Browser, ConfinementProxy, QAError, Tab, find_chrome
from _site_harness import (
    DIALOG_WIDTHS, apply_known_console, blocked_host, cli, emit, load_config, origin_url, parse_origin, parser,
    route_options,
)
from _site_png import decode, edge_difference

SOURCE = Path(__file__).with_suffix(".js").read_text(encoding="utf-8")
REQUEST_HEADERS = {
    "accept", "accept-language", "cache-control", "if-modified-since", "if-none-match", "range", "referer",
    "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-user", "user-agent",
    # Next.js client-side reads and prefetches.
    "rsc", "next-router-prefetch", "next-router-state-tree", "next-url", "next-router-segment-prefetch",
}
HOP_HEADERS = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
               "te", "trailer", "transfer-encoding", "upgrade"}
MAX_RESPONSE = 32 * 1024 * 1024
FETCH = {"patterns": [{"urlPattern": "*", "requestStage": "Request"}]}


def request_origin(url):
    parts = urlsplit(url)
    port = parts.port
    return parts.scheme, parts.hostname, port if port is not None else (443 if parts.scheme == "https" else 80)


class SiteProxy(ConfinementProxy):
    read_methods = ("GET", "HEAD")


class ReadOnlyBrowser(Browser):
    proxy_type = SiteProxy

    def __init__(self, chrome, timeout, origin, analytics_hosts=(), *, image_hosts=None):
        self.site_origin = origin
        self.remote = origin[0] == "https"
        self.analytics_hosts = tuple(host.lower().strip(".") for host in analytics_hosts)
        self.image_hosts = None if image_hosts is None else {host.lower() for host in image_hosts}
        self.blocked_images = set()
        if blocked_host(origin[1], self.analytics_hosts):
            raise ValueError("target origin matches an analytics hostname")
        self.events = {}
        self.owners = {}
        self.relay_errors = {}
        # Remote Chrome has no upstream route in the proxy. Only the verified
        # HTTPS request below can reach the named origin.
        super().__init__(chrome, True, timeout, None if self.remote else origin[1:], hide_scrollbars=False)

    def refuse_reason(self, method, url):
        try:
            parts = urlsplit(url)
            origin = request_origin(url)
        except ValueError:
            return "malformed URL"
        if parts.scheme in ("data", "blob", "about", "chrome", "chrome-extension"):
            return None
        if blocked_host(parts.hostname or "", self.analytics_hosts):
            return "analytics host"
        if parts.username is not None or origin != self.site_origin:
            return "other origin"
        if method not in ("GET", "HEAD"):
            return "write method"
        return None

    def relay_response(self, req, authority, *, image=False):
        headers = {name.lower(): value for name, value in req.get("headers", {}).items()}
        if (req.get("hasPostData") or req.get("postData") or headers.get("transfer-encoding")
                or headers.get("content-length", "0") != "0" or "upgrade" in headers):
            raise ValueError("request body or upgrade refused")
        allowed = {"accept", "user-agent"} if image else REQUEST_HEADERS
        approved = {name: value for name, value in headers.items() if name in allowed}
        approved["accept-encoding"] = "identity"
        parts = urlsplit(req["url"])
        path = (parts.path or "/") + ("?" + parts.query if parts.query else "")
        with closing(http.client.HTTPSConnection(*authority, timeout=self.timeout)) as conn:
            conn.request(req["method"], path, headers=approved)
            with conn.getresponse() as response:
                body = response.read(MAX_RESPONSE + 1)
                if len(body) > MAX_RESPONSE or response.status == 101:
                    raise ValueError("oversized response or protocol switch")
                drop = HOP_HEADERS | {s.strip().lower() for s in response.headers.get("Connection", "").split(",")}
                return {
                    "responseCode": response.status,
                    "responseHeaders": [{"name": k, "value": v} for k, v in response.getheaders() if k.lower() not in drop],
                    "body": base64.b64encode(body).decode("ascii"),
                }

    def _event(self, msg):
        session = msg.get("sessionId")
        params = msg.get("params", {})
        method = msg.get("method")
        owner = self.owners.get(session, session)
        if method == "Target.attachedToTarget" and owner in self.events:
            sub = params["sessionId"]
            self.owners[sub] = owner
            # Install interception and diagnostics before a paused frame or worker can run.
            if self.remote or self.image_hosts is not None:
                self._post("Fetch.enable", FETCH, sub)
            self._post("Network.enable", {}, sub)
            self._post("Runtime.enable", {}, sub)
            self._post("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True}, sub)
            self._post("Runtime.runIfWaitingForDebugger", {}, sub)
        elif method == "Target.detachedFromTarget":
            self.owners.pop(params["sessionId"], None)
        if owner in self.events and (method.startswith(("Network.", "Runtime.")) or method == "Log.entryAdded"):
            self.events[owner].append((session, method, params))
        if method == "Fetch.requestPaused" and (self.remote or self.image_hosts is not None):
            self.handle_fetch(params, session)
        else:
            super()._event(msg)

    def handle_fetch(self, params, session):
        req = params["request"]
        url, verb = req["url"], req["method"]
        request_id = {"requestId": params["requestId"]}
        reason = self.refuse_reason(verb, url)
        authority = self.site_origin[1:] if self.remote and not reason and url.startswith("https://") else None
        image = (self.image_hosts is not None and params.get("resourceType") == "Image"
                 and reason in {"other origin", "analytics host"})
        if image and reason == "other origin" and verb == "GET" and url.startswith("https://"):
            parts = urlsplit(url)
            _, host, port = request_origin(url)
            if host in self.image_hosts and port == 443 and parts.username is None:
                authority = host, port
                reason = None
        if reason or req.get("hasPostData") or req.get("postData"):
            if image:
                self.blocked_images.add(url)
            self._blocked.append(f"{verb} {url[:120]} [{reason or 'request body'}]")
            self._post("Fetch.failRequest", {**request_id, "errorReason": "BlockedByClient"}, session)
        elif authority:
            try:
                result = self.relay_response(req, authority, image=image)
            except (OSError, ValueError, http.client.HTTPException) as exc:
                self.relay_errors[url] = str(exc)
                if image:
                    self.blocked_images.add(url)
                self._post("Fetch.failRequest", {**request_id, "errorReason": "Failed"}, session)
            else:
                self._post("Fetch.fulfillRequest", {**request_id, **result}, session)
        else:
            self._post("Fetch.continueRequest", request_id, session)


class WebsiteTab(Tab):
    def __init__(self, browser, width, height):
        super().__init__(browser, width, height, "light")
        self.width = width
        self.height = height
        browser.events[self.s] = []
        self.call("Runtime.enable")
        self.call("Network.enable")
        self.call("Log.enable")
        self.call("Network.setBypassServiceWorker", {"bypass": True})
        self.call("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True})

    def call(self, method, params=None):
        return self.b.call(method, params, self.s)

    def invoke(self, method, *args):
        if method == "audit":
            resources = self.call("Page.getResourceTree")["frameTree"]["resources"]
            args = ({**args[0], "svgUrls": [item["url"] for item in resources if item["mimeType"] == "image/svg+xml"]},)
        return self.eval(f"{SOURCE}.{method}(...{json.dumps(args)})")

    def open(self, url, wait=None):
        self.b.loaded.discard(self.s)
        self.b.events[self.s].clear()
        result = self.call("Page.navigate", {"url": url})
        if result.get("errorText"):
            target = next((data["request"]["url"] for session, method, data in reversed(self.b.events[self.s])
                           if session == self.s and method == "Network.requestWillBeSent"
                           and data.get("type") == "Document" and data.get("frameId") == result.get("frameId")
                           and "redirectResponse" in data), None)
            redirect = f" (redirect target: {target})" if target else ""
            raise QAError(f"cannot load {url}: {result['errorText']}{redirect}")
        if not self.b.wait_load(self.s, self.b.timeout):
            raise QAError(f"navigation timed out: {url}")
        if request_origin(self.eval("location.href")) != self.b.site_origin:
            raise QAError(f"navigation from {url} left the selected origin for {self.eval('location.href')}")
        self.frame = result["frameId"]
        self.status, self.headers = self.response()
        if wait and self.status == 200:
            if not self.invoke("wait", wait, self.b.timeout * 800):
                raise QAError(f"wait selector did not become visible on {url}: {wait}")
        self.invoke("settle")

    def load_images(self):
        self.invoke("loadImages")

    def response(self):
        for session, method, data in reversed(self.b.events[self.s]):
            if (session == self.s and method == "Network.responseReceived"
                    and data.get("type") == "Document" and data.get("frameId") == self.frame):
                return data["response"]["status"], {k.lower(): v for k, v in data["response"]["headers"].items()}
        return None, {}

    def diagnostics(self, route):
        requests = {}
        findings = []
        for session, method, data in self.b.events[self.s]:
            if method == "Network.requestWillBeSent":
                requests[session, data["requestId"]] = data["request"]["url"]
            elif method in ("Network.responseReceived", "Network.loadingFailed"):
                response = data.get("response", {})
                url = response.get("url", requests.get((session, data["requestId"]), "about:blank"))
                if request_origin(url) != self.b.site_origin or data.get("canceled"):
                    continue
                status = response.get("status", 0)
                if method == "Network.loadingFailed" or status >= 400:
                    findings.append(make_finding("request-failed", route, self.width, url, status or self.b.relay_errors.get(url, data.get("errorText")), "successful same-origin request"))
            elif method == "Runtime.exceptionThrown":
                details = data["exceptionDetails"]
                text = details.get("exception", {}).get("description") or details["text"]
                findings.append(make_finding("console-error", route, self.width, "page exception", text, "no errors"))
            elif method == "Runtime.consoleAPICalled" and data["type"] == "error":
                text = " ".join(str(arg.get("value", arg.get("description", ""))) for arg in data["args"])
                findings.append(make_finding("console-error", route, self.width, "console.error", text, "no errors"))
            elif method == "Log.entryAdded":
                entry = data["entry"]
                if entry["level"] == "error" and entry["source"] != "network":
                    findings.append(make_finding("console-error", route, self.width, entry["source"], entry["text"], "no errors"))
        return findings

    def collect_fonts(self, route, fonts):
        if not fonts:
            return []
        self.call("DOM.enable")
        self.call("CSS.enable")
        root = self.call("DOM.getDocument")["root"]["nodeId"]
        findings = []
        for selector, prefix in fonts.items():
            # Chromium reports glyphs on the node that owns their text, including nested inline markup.
            descendants = f":is({selector}), :is({selector}) *"
            ids = self.call("DOM.querySelectorAll", {"nodeId": root, "selector": descendants})["nodeIds"]
            groups = [self.call("CSS.getPlatformFontsForNode", {"nodeId": node})["fonts"] for node in ids]
            rendered = [group for group in groups if any(font["glyphCount"] > 0 for font in group)]
            bad = [item for group in rendered or [[]]
                   for item in self.invoke("fontFindings", route, self.width, selector, prefix, group)]
            for item in bad:
                if item not in findings:
                    findings.append(item)
        return findings

    def click(self, selector, *, prepare=False):
        point = self.eval(f"""(() => {{
            const el = [...document.querySelectorAll({json.dumps(selector)})].find(
                e => e.checkVisibility({{visibilityProperty:true, opacityProperty:true}}) && e.getBoundingClientRect().width);
            if (!el) return null;
            el.scrollIntoView({{block:'center', inline:'nearest', behavior:'instant'}});
            if ({json.dumps(prepare)}) el.focus({{preventScroll:true}});
            const r = el.getBoundingClientRect();
            return {{x:r.left + r.width / 2, y:r.top + r.height / 2}};
        }})()""")
        if point and not prepare:
            for event in ("mousePressed", "mouseReleased"):
                self.call("Input.dispatchMouseEvent", {"type": event, "button": "left", "clickCount": 1, **point})
        return point is not None

    def dialog(self, spec, options, *, captures=None, capture=None):
        route, width = options["route"], self.width
        opener = spec["opener"]
        dialog = spec.get("dialog", 'dialog[open], [role="dialog"]')
        header = options["selectors"].get("header", "header")
        if not self.click(opener, prepare=True):
            return [make_finding("dialog-scroll-lock", route, width, opener, "missing opener", "visible opener")]
        self.invoke("settle")
        before = self.invoke("dialogState", header, dialog, opener)
        gutter = self.invoke("scrollbarProbe")
        take_screenshot = capture or self.screenshot_bytes
        if captures is not None:
            captures.append(take_screenshot())
        self.click(opener)
        self.invoke("wait", dialog, self.b.timeout * 800)
        self.invoke("settle")
        opened = self.invoke("dialogState", header, dialog, opener)
        screenshot = take_screenshot() if opened["open"] and (gutter or captures is not None) else None
        edge = (edge_difference(decode(screenshot), gutter, opened["scrollbars"])
                if screenshot and gutter and width in DIALOG_WIDTHS else None)
        if captures is not None and screenshot is not None:
            captures.append(screenshot)
        wheel_delta = 0
        if opened["open"]:
            if captures is None and before["scrollable"]:
                point = self.invoke("wheelProbe", dialog)
                self.call("Input.dispatchMouseEvent", {"type": "mouseWheel", "x": point["x"], "y": point["y"],
                                                       "deltaX": 0, "deltaY": point["delta"]})
                self.invoke("settle")
                wheel_delta = self.eval("scrollY") - opened["scroll"]
            if "close" in spec:
                self.click(spec["close"])
            else:
                self.key("Escape", 27)
            self.invoke("wait", dialog, self.b.timeout * 800, False)
            self.invoke("settle")
        closed = self.invoke("dialogState", header, dialog, opener)
        return self.invoke("dialogFindings", dict(route=route, width=width, element=opener,
                                                 before=before, opened=opened, closed=closed, gutter=gutter,
                                                 edge=edge, wheelDelta=wheel_delta))

    def close(self):
        self.b.events.pop(self.s, None)
        super().close()


def make_finding(code, route, width, element, measured, limit):
    return dict(code=code, route=route, width=width, element=element, measured=measured, limit=limit, advisory=False)


@contextmanager
def browser_for(args, url, *, image_hosts=None):
    if args.timeout <= 0:
        raise ValueError("--timeout must be positive")
    origin = parse_origin(url, loopback=not url.startswith("https://"))
    with closing(ReadOnlyBrowser(find_chrome(args.chrome), args.timeout, origin, args.analytics_hosts,
                                 image_hosts=image_hosts)) as browser:
        yield browser


def width_sweep(tab, route, spec):
    """Resize one loaded tab and use the shared layout signature and refinement rules."""
    samples = {}

    def sample(widths):
        for width in widths:
            tab.call("Emulation.setDeviceMetricsOverride",
                     {"width": width, "height": tab.height, "deviceScaleFactor": 1, "mobile": False})
            tab.invoke("settle")
            samples[width] = tab.invoke("layoutSignature", spec)

    def sorted_samples():
        return sorted(samples.items())

    try:
        sample(tab.invoke("sweepWidths", spec))
        for _ in range(spec.get("refinements", 6)):
            more = tab.invoke("sweepRefinements", sorted_samples())
            if not more:
                break
            sample(more)
        return tab.invoke("sweepFindings", route, sorted_samples())
    finally:
        tab.call("Emulation.setDeviceMetricsOverride",
                 {"width": tab.width, "height": tab.height, "deviceScaleFactor": 1, "mobile": False})
        tab.invoke("settle")


def audit_site(config, args, url, routes):
    metadata = []
    findings = []
    with browser_for(args, url) as browser:
        for route in routes:
            path = route["path"]
            dialogs = [d for d in config.get("dialogs", {}).values() if d["route"] == path]
            widths = sorted(set(config["widths"]) | (set(DIALOG_WIDTHS) if dialogs else set()))
            for width in widths:
                options = route_options(config, route, width)
                with closing(WebsiteTab(browser, width, config["height"])) as tab:
                    tab.open(url + path, route.get("wait"))
                    if tab.status == 200:
                        tab.load_images()
                        result = tab.invoke("audit", options)
                        findings.extend(result["findings"])
                        if width == widths[0]:
                            metadata.append(dict(route=path, width=width, title=result["title"], description=result["description"]))
                        findings.extend(tab.collect_fonts(path, options["fonts"]))
                        if width in DIALOG_WIDTHS:
                            for dialog in dialogs:
                                findings.extend(tab.dialog(dialog, options))
                    else:
                        findings.append(make_finding("page-status", path, width, "document", tab.status, 200))
                    findings.extend(tab.diagnostics(path))
                    if tab.status == 200 and width == widths[0] and ("width_sweep" in config or getattr(args, "sweep", False)):
                        findings.extend(width_sweep(tab, path, config.get("width_sweep", {})))
        # Metadata comparison uses the shared browser-side rule too.
        with closing(WebsiteTab(browser, 390, config["height"])) as tab:
            findings.extend(tab.invoke("metadataFindings", metadata))
        return findings, sorted(set(browser.blocked))


def run(args):
    config = load_config(args.config)
    args.analytics_hosts = config.get("analytics_hosts", [])
    if args.allow_origin:
        url = origin_url(parse_origin(args.allow_origin))
    else:
        url = config["base_url"]
    routes = [r for r in config["routes"] if not args.route or r["path"] in args.route]
    if args.route and set(args.route) != {r["path"] for r in routes}:
        raise ValueError("--route must name configured routes")
    findings, blocked = audit_site(config, args, url, routes)
    apply_known_console(findings, config)
    return emit(findings, as_json=args.json, blocked_requests=blocked)


def main(argv=None):
    ap = parser(__doc__, browser=True)
    ap.add_argument("--route", action="append", help="audit just this configured path (repeatable)")
    ap.add_argument("--allow-origin", metavar="HTTPS_ORIGIN", help="audit this HTTPS origin instead of loopback")
    ap.add_argument("--sweep", action="store_true", help="run the width sweep with defaults if absent from config")
    ap.add_argument("--json", action="store_true")
    return cli(run, ap.parse_args(argv))


if __name__ == "__main__":
    raise SystemExit(main())
