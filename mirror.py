"""Publish only the guest preview and the empty admin shell to GitHub Pages."""
import argparse
import base64
from collections import Counter
import hashlib
from html import escape
from html.parser import HTMLParser
import os
import re
from pathlib import Path
import ssl
import tempfile
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

PUBLIC = Path(__file__).resolve().parent / "public"
ORIGIN = "https://what-remains-ai-archive.closedcity5.chatgpt.site/"
VISITS_URL = ORIGIN + "api/visits"
ACCOUNT_URL = ORIGIN + "api/account"
READER_CONTENT_URL = ORIGIN + "api/reader-content"
ADMIN_API = ORIGIN + "api/reader-admin"
ADMIN_PAGE = "https://jaschendonri.github.io/ai-fomo-pages/admin/"
TITLE = "AI FOMO 减压站 · AI 进展档案"
SECTIONS = {"rules", "history", "today", "topics", "apps", "updates"}
MAX_BYTES = 6 * 1024 * 1024
POLICY_ID = "mirror-content-policy"
MEMBER_ONLY_SCRIPTS = (
    "sha256-v0oiNSTkC3fDBL7GfhIiz1UfFIgM9Cxp3ARlWOEcB7E=",
    "sha256-fXAVsXmOp5fW8Qjc/6PvhXcRQm09igV3Xu9NWoCUo1U=",
    "sha256-5ly8ANg3Rtz6SQH1BkSQ10sWHnS4RHwHqxCpwwwgguE=",
    "sha256-Jqv7bXRFUAXUPP9XhwC4cggsq2XROCKNZqxoB3RcbEQ=",
)

# Both editions share the account client. The guest seed contains none of the four
# member-only scripts; their digests let the authenticated document initialize.
PREVIEW_SCRIPTS = ("sha256-jlpYDkvNDDmp6nlp5G7MNHY6lbCbAwXCXkxDmZkDg44=",)
APPROVED_SCRIPTS = MEMBER_ONLY_SCRIPTS + PREVIEW_SCRIPTS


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
        require(attrs.get("id") != "archive-data" and attrs.get("type", "").lower() != "application/json",
                "Archive data blobs cannot be published in a guest seed")
        checksum = script_hash(self.text[body_start:end])
        require(checksum not in MEMBER_ONLY_SCRIPTS, "A member-edition build cannot be used as a public seed")
        if attrs or checksum not in PREVIEW_SCRIPTS:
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
        self.guest_html = 0
        self.guest_body = 0
        self.section = None
        self.articles = Counter()
        self.policy = []
        self.in_dialog = False
        self.in_reader_form = False
        self.reader_fields = Counter()
        self.capture = None
        self.body = []
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        require(len(attrs) == len(dict(attrs)), f"Duplicate attributes on {tag}")
        attrs = dict(attrs)
        ident = attrs.get("id", "")
        self.ids[ident] += 1
        if tag == "html":
            require(attrs.get("data-edition") == "guest", "Expected the guest edition")
            self.guest_html += 1
        if tag == "body":
            require(attrs.get("data-reader-view") == "preview", "Missing the guest-reader marker")
            self.guest_body += 1
        if tag == "section":
            require(self.section is None and ident in SECTIONS, "Unexpected guest section")
            self.sections[ident] += 1
            self.section = ident
        if tag == "article":
            require(self.section in {"history", "today", "apps", "updates"}, "Unexpected guest article")
            self.articles[self.section] += 1
        self.classes.update((attrs.get("class") or "").split())
        if ident == "reader-owner-tools":
            require(self.in_dialog and tag == "div", "Owner controls must be inside the account dialog")
        if tag == "a":
            require(attrs.get("href") not in {ADMIN_PAGE, ORIGIN + "admin/visits"},
                    "Public homepage must not pre-render an owner link")
        require(tag not in {"base", "iframe", "frame", "object", "embed", "textarea", "template", "pre"},
                f"Unexpected element: {tag}")
        require(not any(k.startswith("on") or k.startswith("form") or k in {"srcdoc", "action", "ping"} for k in attrs),
                "Unexpected inline handler or form target")
        if tag == "dialog":
            require(not self.in_dialog and ident == "reader-account", "Unexpected account dialog")
            self.in_dialog = True
        if tag == "form":
            require(self.in_dialog and not self.in_reader_form and attrs == {"id": "reader-form"},
                    "Only the actionless reader-account form is allowed")
            self.in_reader_form = True
        if self.in_reader_form:
            require(tag in {"form", "label", "input", "p", "button"}, "Unexpected reader form content")
            if tag == "button":
                require(ident == "reader-submit" and attrs.get("type") == "submit",
                        "Unexpected reader form control")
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
            if self.in_reader_form:
                expected = {"reader-name": ("text", "username"), "reader-password": ("password", "current-password")}
                require(ident in expected and expected[ident] == (attrs.get("type"), attrs.get("autocomplete"))
                        and set(attrs) <= {"id", "type", "autocomplete", "required", "maxlength", "minlength",
                                           "autocapitalize", "spellcheck"}
                        and "required" in attrs, "Unexpected or prepopulated reader login field")
                self.reader_fields[ident] += 1
            else:
                require(not self.in_dialog and ident == "today-query" and attrs.get("type") == "search",
                        "Unexpected input outside the reader form")
        if tag == "details":
            require(ident == "preview-privacy" and "data-reader-public" in attrs, "Unexpected private details in preview")
        if tag in ("title", "script"):
            self.capture = tag
            self.body = []
            if tag == "script":
                require(not attrs, "Unexpected script or data in guest preview")

    def handle_data(self, data):
        if self.capture:
            self.body.append(data)

    def handle_endtag(self, tag):
        if tag == "section":
            self.section = None
        if tag == "form":
            require(self.in_reader_form, "Unexpected form closure")
            self.in_reader_form = False
        if tag == "dialog":
            require(self.in_dialog and not self.in_reader_form, "Mismatched reader form")
            self.in_dialog = False
        if tag not in ("title", "script") or not self.capture:
            return
        body = "".join(self.body)
        if self.capture == "title":
            self.titles.append(body)
        else:
            self.scripts.append(script_hash(body))
        self.capture = None


def inspect(text):
    archive = Archive(text)
    require(archive.titles == [TITLE], "Homepage title does not match")
    require(archive.ids["reader-owner-tools"] == 1 and '<div id="reader-owner-tools"></div>' in text,
            "The anonymous owner-controls slot must be empty")
    require(not archive.in_dialog and not archive.in_reader_form and
            archive.reader_fields == {"reader-name": 1, "reader-password": 1} and
            all(archive.ids[id_] == 1 for id_ in ("reader-account", "reader-form", "reader-name",
                                                  "reader-password", "reader-submit")),
            "The reader dialog needs one username and one empty password field")
    require(all(archive.sections[key] == 1 for key in SECTIONS), "Archive sections missing or duplicated")
    require(archive.guest_html == archive.guest_body == 1, "Expected a single guest document")
    require(archive.articles["apps"] == 4 and archive.classes["app-card"] == 4,
            "Guest applications must be exactly the first four")
    require(archive.articles["history"] == archive.articles["today"] == 3 and archive.classes["guest-entry"] == 6,
            "Guest history and progress lists must each contain three entries")
    require(archive.articles["updates"] == 3 and archive.classes["guest-feeds"] == 1,
            "Expected one guest feed card per publisher")
    require(archive.ids["tech-board"] == 1 and archive.classes["tech-node"] and archive.classes["tech-edge"]
            and archive.ids["history-list"] == archive.ids["today-list"] == archive.ids["preview-privacy"] == 1,
            "Guest tree, preview lists or privacy notice missing")
    require(not any(archive.ids[ident] for ident in ("archive-data","archive-maintenance","history-sort","today-query"))
            and not any(archive.classes[c] for c in ("entry-body","topic-page","topic-timeline","app-summary","app-question")),
            "Member-only content found in the guest preview")
    return archive


def policy():
    scripts = " ".join("'" + item + "'" for item in APPROVED_SCRIPTS)
    return ("default-src 'none'; script-src " + scripts + "; style-src 'unsafe-inline'; "
            "img-src data:; font-src data:; connect-src " + VISITS_URL + " " + ACCOUNT_URL + " " + READER_CONTENT_URL +
            "; form-action 'none'; base-uri 'none'")


def prepare(text):
    text = MirrorMarkup(text).cleaned()
    page = inspect(text)
    require(tuple(page.scripts) == PREVIEW_SCRIPTS, "Guest program changed; review the account client and its digest")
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


def validate_admin():
    # The admin shell is repository-owned. It never comes from the upstream mirror fetch.
    shell = (PUBLIC / "admin/index.html").read_text(encoding="utf-8")
    client = (PUBLIC / "admin/report.js").read_text(encoding="utf-8")
    styles = re.findall(r"<style>(.*?)</style>", shell, re.S)
    require(len(styles) == 1, "Expected one dashboard stylesheet")
    script = script_hash(client)
    css = script_hash(styles[0])
    expected = (f"default-src 'none'; script-src '{script}'; style-src '{css}'; "
                f"connect-src {ADMIN_API}; base-uri 'none'; form-action 'none'")
    require(re.findall(r'<meta http-equiv="Content-Security-Policy" content="([^"]*)">', shell) == [expected],
            "Admin shell must use the pinned local script, style and the precise read-only endpoint")
    require(re.findall(r'<script\b[^>]*>.*?</script>', shell, re.I | re.S) ==
            [f'<script defer src="report.js" integrity="{script}"></script>'],
            "Admin script or integrity differs")
    require('<div id="results"></div>' in shell and '<div id="report" hidden>' in shell
            and len(re.findall(r'<input\b', shell, re.I)) == 2
            and not re.search(r'<input\b[^>]*\b(?:value|name)=', shell, re.I),
            "Dashboard must start with an empty login and an empty private report")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--refresh", action="store_true", help="Check and package the anonymous public homepage")
    mode.add_argument("--from-file", type=Path, help="Check and package an HTML build from the archive source")
    args = parser.parse_args()
    path = PUBLIC / "index.html"
    for notice in ("LICENSE-echarts.txt", "NOTICE-echarts.txt"):
        require((PUBLIC / notice).is_file(), f"Missing ECharts {notice}")
    expected = {"index.html", ".nojekyll", "LICENSE-echarts.txt", "NOTICE-echarts.txt",
                "admin/index.html", "admin/report.js"}
    require(not any(p.is_symlink() for p in PUBLIC.rglob("*")), "Unexpected symlink in public/")
    require({p.relative_to(PUBLIC).as_posix() for p in PUBLIC.rglob("*") if p.is_file()} == expected,
            "Unexpected files in public/")
    validate_admin()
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
    print("Validated the guest-only 4/3/3 archive, mandatory member sign-in, separate empty admin shell and scoped CSPs.")


if __name__ == "__main__":
    main()
