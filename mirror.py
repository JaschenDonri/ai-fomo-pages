"""Publish a standalone copy of the archive, using only its public HTTPS homepage."""
import argparse
import base64
from collections import Counter
import hashlib
from html import escape
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import ssl
import tempfile
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

PUBLIC = Path(__file__).resolve().parent / "public"
ORIGIN = "https://what-remains-ai-archive.closedcity5.chatgpt.site/"
VISITS_URL = ORIGIN + "api/visits"
TITLE = "AI FOMO 减压站 · AI 进展档案"
SECTIONS = {"rules", "history", "today", "topics", "apps", "updates"}
MAX_BYTES = 6 * 1024 * 1024
POLICY_ID = "mirror-content-policy"
APPROVED_SCRIPTS = (
    "sha256-v0oiNSTkC3fDBL7GfhIiz1UfFIgM9Cxp3ARlWOEcB7E=",
    "sha256-/f9aqiTZ2H6wnx2U1TD2SQh9TCHNcv2G172DpWWFM/M=",
    "sha256-5ly8ANg3Rtz6SQH1BkSQ10sWHnS4RHwHqxCpwwwgguE=",
    "sha256-Jqv7bXRFUAXUPP9XhwC4cggsq2XROCKNZqxoB3RcbEQ=",
    "sha256-wGbWnt0kj/Xo9H/A2L42I3sDPWK/J0dPUg7AgyJnGMI=",
)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def require(condition, message):
    if not condition:
        raise ValueError(message)


def script_hash(body):
    return "sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()


class MirrorMarkup(HTMLParser):
    """Remove hosting-only scripts and existing CSP tags, preserving all other bytes."""
    def __init__(self, text):
        super().__init__()
        self.text = text
        self.line_starts = [0]
        for index, char in enumerate(text):
            if char == "\n":
                self.line_starts.append(index + 1)
        self.omit = []
        self.script = None
        self.feed(text)
        self.close()
        require(self.script is None, "Unterminated script")

    def source_offset(self):
        line, column = self.getpos()
        return self.line_starts[line - 1] + column

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script":
            start = self.source_offset()
            self.script = start, start + len(self.get_starttag_text()), attrs
        elif tag == "meta" and (attrs.get("http-equiv") or "").lower() == "content-security-policy":
            start = self.source_offset()
            self.omit.append((start, start + len(self.get_starttag_text())))

    def handle_endtag(self, tag):
        if tag != "script" or self.script is None:
            return
        start, body_start, attrs = self.script
        end = self.source_offset()
        model = attrs.get("id") == "archive-data" and attrs.get("type") == "application/json"
        if not model and (attrs or script_hash(self.text[body_start:end]) not in APPROVED_SCRIPTS):
            self.omit.append((start, self.text.index(">", end) + 1))
        self.script = None

    def cleaned(self):
        chunks = []
        offset = 0
        for start, end in self.omit:
            chunks.append(self.text[offset:start])
            offset = end
        chunks.append(self.text[offset:])
        return "".join(chunks)


class Archive(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.sections = Counter()
        self.ids = Counter()
        self.classes = Counter()
        self.scripts = []
        self.titles = []
        self.models = []
        self.policy = []
        self.capture = None
        self.body = []
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        ident = attrs.get("id", "")
        self.ids[ident] += 1
        if tag == "section" and ident:
            self.sections[ident] += 1
        self.classes.update((attrs.get("class") or "").split())
        require(tag not in {"base", "iframe", "frame", "object", "embed", "form"},
                f"Unexpected element: {tag}")
        require(not any(k.startswith("on") or k in {"srcdoc", "action", "formaction", "ping"} for k in attrs),
                "Unexpected inline handler or form target")
        for key in ("src", "srcset", "poster", "xlink:href", "href"):
            if key not in attrs:
                continue
            value = attrs[key] or ""
            if tag == "a" and key == "href":
                require(value.startswith(("#", "https://")), "Unexpected navigation target")
            else:
                allowed_icon = tag == "link" and attrs.get("rel") == "icon" and value.startswith("data:image/")
                require(allowed_icon, f"Non-embedded resource: {tag} {key}")
        if tag == "meta" and "http-equiv" in attrs:
            require(attrs["http-equiv"].lower() == "content-security-policy" and ident == POLICY_ID,
                    "Unexpected page policy or navigation")
            self.policy.append(attrs["content"])
        if tag == "input":
            require(attrs.get("type") == "search", "Unexpected login or input field")
        if tag in ("title", "script"):
            self.capture = tag
            self.body = []
            if tag == "script":
                if ident == "archive-data" and attrs.get("type") == "application/json":
                    self.capture = "model"
                else:
                    require(not attrs, "Unexpected executable script attributes")

    def handle_data(self, data):
        if self.capture:
            self.body.append(data)

    def handle_endtag(self, tag):
        if tag not in ("title", "script") or not self.capture:
            return
        body = "".join(self.body)
        if self.capture == "title":
            self.titles.append(body)
        elif self.capture == "model":
            self.models.append(json.loads(body))
        else:
            self.scripts.append(script_hash(body))
        self.capture = None


def inspect(text):
    archive = Archive(text)
    require(archive.titles == [TITLE], "Homepage title does not match")
    require(all(archive.sections[key] == 1 for key in SECTIONS), "Archive sections missing or duplicated")
    require(len(archive.models) == 1 and len(archive.scripts) >= 2, "Missing inline application or content")
    model = archive.models[0]
    for group in ("history", "today"):
        items = model[group]
        require(isinstance(items, list) and items, f"Missing data: {group}")
        ids = [item["id"] for item in items]
        require(len(set(ids)) == len(ids) and all(archive.ids["entry-" + i] == 1 for i in ids),
                f"Entry records do not match rendered {group}")
        require(all(item.get("name") and item.get("outcome") for item in items), f"Incomplete {group} records")
    history_ids = {item["id"] for item in model["history"]}
    require(model["edges"] and all(a in history_ids and b in history_ids for a,b,_ in model["edges"]),
            "Invalid technology tree")
    require(model["annual"] and sum(row["selected"] for row in model["annual"]) == len(history_ids),
            "Annual counts do not match history")
    require(archive.ids["chart-shell"] == 1 and archive.ids["tech-board"] == 1 and
            archive.ids["archive-maintenance"] == 1 and archive.classes["app-card"] == 8 and
            archive.classes["topic-page"] > 0 and archive.classes["feed-groups"] == 1,
            "Archive is incomplete")
    return archive


def policy():
    scripts = " ".join("'" + item + "'" for item in APPROVED_SCRIPTS)
    return ("default-src 'none'; script-src " + scripts + "; style-src 'unsafe-inline'; "
            "img-src data:; font-src data:; connect-src " + VISITS_URL + "; form-action 'none'; base-uri 'none'")


def prepare(text):
    text = MirrorMarkup(text).cleaned()
    page = inspect(text)
    require(tuple(page.scripts) == APPROVED_SCRIPTS, "Inline program changed; review its source and digest")
    csp = policy()
    charset = '<meta charset="utf-8">'
    require(text.count(charset) == 1, "Missing unique encoding declaration")
    meta = '<meta id="' + POLICY_ID + '" http-equiv="Content-Security-Policy" content="' + escape(csp, quote=True) + '">'
    return text.replace(charset, charset + meta, 1)


def fetch_public():
    req = Request(ORIGIN, headers={"Accept": "text/html"})
    tls = ssl.create_default_context()
    os_ca = Path("/etc/ssl/cert.pem")
    if not tls.get_ca_certs() and os_ca.is_file():
        tls.load_verify_locations(cafile=str(os_ca))
    client = build_opener(NoRedirect(), HTTPSHandler(context=tls))
    with client.open(req, timeout=35) as response:
        require(response.status == 200 and response.geturl() == ORIGIN, "Expected public homepage HTTP 200")
        require(response.headers.get_content_type() == "text/html", "Expected HTML")
        data = response.read(MAX_BYTES + 1)
    require(len(data) <= MAX_BYTES, "Homepage exceeds size limit")
    return data.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Check and package the anonymous public homepage")
    mode.add_argument("--from-file", type=Path, help="Check and package an HTML build from the archive source")
    args = parser.parse_args()
    path = PUBLIC / "index.html"
    for notice in ("LICENSE-echarts.txt", "NOTICE-echarts.txt"):
        require((PUBLIC / notice).is_file(), f"Missing ECharts {notice}")
    expected = {"index.html", ".nojekyll", "LICENSE-echarts.txt", "NOTICE-echarts.txt"}
    require(not any(p.is_symlink() for p in PUBLIC.rglob("*")), "Unexpected symlink in public/")
    require({p.relative_to(PUBLIC).as_posix() for p in PUBLIC.rglob("*") if p.is_file()} == expected,
            "Unexpected files in public/")
    if args.refresh or args.from_file:
        if args.from_file:
            require(args.from_file.stat().st_size <= MAX_BYTES, "Homepage exceeds size limit")
        raw = args.from_file.read_text(encoding="utf-8") if args.from_file else fetch_public()
        accepted = prepare(raw)
        tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=PUBLIC, delete=False)
        name = Path(tmp.name)
        try:
            with tmp:
                tmp.write(accepted)
            name.chmod(0o644)
            os.replace(name, path)
        finally:
            name.unlink(missing_ok=True)
    current = path.read_text(encoding="utf-8")
    require(current == prepare(current), "Repository snapshot must include only approved scripts and one mirror policy")
    print("Validated six archive sections, approved scripts and the visits-only connect policy.")


if __name__ == "__main__":
    main()
