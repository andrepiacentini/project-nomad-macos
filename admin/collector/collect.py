#!/usr/bin/env python3
"""
NOMAD content collector: crawls a website within a URL scope, downloads the files its pages link to
(PDFs and other documents, public Google Drive files) and packs everything into a ZIM file that Kiwix
serves offline.

Run by the admin's CollectContentJob (app/jobs/collect_content_job.ts):

    collect.py <config.json>

config.json:
    {
      "start_url": "https://example.com/p/library.html",
      "scope": "https://example.com/p/",        # pages are followed only under this prefix
      "title": "Example library",
      "language": "por",                         # ISO 639-3, for the ZIM metadata and search index
      "max_depth": 2, "max_pages": 200, "delay": 1.0,
      "download_files": true, "download_images": true,
      "max_file_mb": 200, "max_files": 0,        # 0 = no limit
      "output": "/app/storage/zim/example_library_2026-12.zim",
      "work_dir": "/app/storage/collector/<job id>",
      "cancel_file": "/app/storage/collector/<job id>.cancel"
    }

Progress goes to stdout as JSON lines: {"type": "progress"|"log"|"done"|"error", ...}.
"""

from __future__ import annotations

import hashlib
import html
import json
import mimetypes
import os
import re
import sys
import time
import urllib.parse
import urllib.request
import urllib.robotparser
from collections import deque
from datetime import date
from email.message import Message
from pathlib import Path

from bs4 import BeautifulSoup
from libzim.writer import Creator, FileProvider, Hint, Item, StringProvider

USER_AGENT = "Mozilla/5.0 (compatible; NOMAD-Collector/1.0; personal offline archive)"
TIMEOUT = 60
FILE_EXTENSIONS = {
    ".pdf", ".epub", ".mobi", ".djvu", ".doc", ".docx", ".odt", ".rtf", ".txt", ".xls", ".xlsx",
    ".ods", ".ppt", ".pptx", ".odp", ".csv", ".zip", ".mp3", ".ogg", ".m4a", ".mp4", ".webm",
}
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".bmp"}
DRIVE_FILE_RE = re.compile(r"https?://(?:drive|docs)\.google\.com/(?:file/d/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]{10,})")
# Main content containers, most specific first (Blogger, WordPress, generic)
CONTENT_SELECTORS = [".post-body", ".entry-content", "article", "main", "#content", ".content", "#main"]


class Cancelled(Exception):
    pass


def emit(kind: str, **data) -> None:
    print(json.dumps({"type": kind, **data}, ensure_ascii=False), flush=True)


def log(message: str) -> None:
    emit("log", message=message)


class Collector:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.start_url = self.normalize(cfg["start_url"])
        self.scope = cfg.get("scope") or self.start_url.rsplit("/", 1)[0] + "/"
        self.max_depth = int(cfg.get("max_depth", 2))
        self.max_pages = int(cfg.get("max_pages", 200))
        self.delay = float(cfg.get("delay", 1.0))
        self.download_files = bool(cfg.get("download_files", True))
        self.download_images = bool(cfg.get("download_images", True))
        self.max_file_bytes = int(float(cfg.get("max_file_mb", 200)) * 1024 * 1024)
        self.max_files = int(cfg.get("max_files", 0))  # 0 = no limit
        self.work_dir = Path(cfg["work_dir"])
        self.files_dir = self.work_dir / "files"
        self.files_dir.mkdir(parents=True, exist_ok=True)
        self.cancel_file = cfg.get("cancel_file")

        self.pages: dict[str, dict] = {}  # url -> {path, title, html}
        self.files: dict[str, dict] = {}  # source url -> {path, title, mime, local, size, from_page}
        self.images: dict[str, dict] = {}
        self.failed: list[dict] = []
        self.robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self.last_request = 0.0

    # ---------- helpers ----------

    def check_cancel(self) -> None:
        if self.cancel_file and os.path.exists(self.cancel_file):
            raise Cancelled()

    @staticmethod
    def normalize(url: str) -> str:
        parts = urllib.parse.urlsplit(url.strip())
        # Drop fragments and Blogger's mobile switch, keep the query (it can select content)
        query = "&".join(q for q in parts.query.split("&") if q and not q.startswith("m="))
        # Percent-encode non-ASCII characters (urllib only sends ASCII); unquote first so "%C3%AD" and "í" match
        path = urllib.parse.quote(urllib.parse.unquote(parts.path or "/"), safe="/:@!$&'()*+,;=-._~")
        query = urllib.parse.quote(urllib.parse.unquote(query), safe="=&/:@!$'()*+,;-._~")
        netloc = parts.netloc.lower().encode("idna").decode("ascii") if parts.netloc else ""
        return urllib.parse.urlunsplit((parts.scheme.lower(), netloc, path, query, ""))

    def in_scope(self, url: str) -> bool:
        return url.startswith(self.scope) or url == self.start_url

    def allowed_by_robots(self, url: str) -> bool:
        origin = "{0.scheme}://{0.netloc}".format(urllib.parse.urlsplit(url))
        if origin not in self.robots:
            parser = urllib.robotparser.RobotFileParser()
            try:
                body = self.fetch(origin + "/robots.txt", polite=False)[0].decode("utf-8", "replace")
                parser.parse(body.splitlines())
            except Exception:
                parser = None  # no robots.txt: everything allowed
            self.robots[origin] = parser
        parser = self.robots[origin]
        return parser is None or parser.can_fetch(USER_AGENT, url)

    def fetch(self, url: str, polite: bool = True, max_bytes: int | None = None, to_file: Path | None = None):
        """GET url. Returns (body bytes or b'' when written to_file, headers, final url)."""
        self.check_cancel()
        if polite:
            wait = self.delay - (time.monotonic() - self.last_request)
            if wait > 0:
                time.sleep(wait)
        self.last_request = time.monotonic()
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.8"})
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            length = resp.headers.get("Content-Length")
            if max_bytes and length and int(length) > max_bytes:
                raise ValueError(f"file too large ({int(length) // (1024 * 1024)} MB)")
            if to_file is None:
                body = resp.read(max_bytes + 1 if max_bytes else -1)
                if max_bytes and len(body) > max_bytes:
                    raise ValueError("file too large")
                return body, resp.headers, resp.geturl()
            total = 0
            with open(to_file, "wb") as out:
                while chunk := resp.read(1024 * 256):
                    self.check_cancel()
                    total += len(chunk)
                    if max_bytes and total > max_bytes:
                        raise ValueError("file too large")
                    out.write(chunk)
            return b"", resp.headers, resp.geturl()

    @staticmethod
    def filename_from_headers(headers: Message) -> str | None:
        disposition = headers.get("Content-Disposition") or ""
        match = re.search(r"filename\*=UTF-8''([^;]+)", disposition, re.I)
        if match:
            return urllib.parse.unquote(match.group(1))
        match = re.search(r'filename="?([^";]+)"?', disposition, re.I)
        if match:
            name = match.group(1)
            try:  # servers often send UTF-8 bytes as latin-1
                return name.encode("latin-1").decode("utf-8")
            except UnicodeError:
                return name
        return None

    @staticmethod
    def url_basename(url: str) -> str:
        return urllib.parse.unquote(os.path.basename(urllib.parse.urlsplit(url).path))

    @staticmethod
    def safe_name(name: str) -> str:
        name = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", "_", name).strip(" .") or "file"
        return name[:150]

    def unique_path(self, folder: str, name: str, used: set[str]) -> str:
        base, ext = os.path.splitext(self.safe_name(name))
        candidate, n = f"{folder}/{base}{ext}", 2
        while candidate in used:
            candidate, n = f"{folder}/{base}-{n}{ext}", n + 1
        used.add(candidate)
        return candidate

    def progress(self, stage: str, current: str = "") -> None:
        emit("progress", stage=stage, pages=len(self.pages), files=len(self.files),
             images=len(self.images), failed=len(self.failed), current=current)

    # ---------- crawl ----------

    def crawl(self) -> None:
        queue: deque[tuple[str, int]] = deque([(self.start_url, 0)])
        seen = {self.start_url}
        used_paths: set[str] = set()
        while queue and len(self.pages) < self.max_pages:
            url, depth = queue.popleft()
            self.progress("crawling", url)
            if not self.allowed_by_robots(url):
                self.failed.append({"url": url, "error": "blocked by robots.txt"})
                continue
            try:
                body, headers, final_url = self.fetch(url)
            except Cancelled:
                raise
            except Exception as error:
                self.failed.append({"url": url, "error": str(error)})
                continue
            if "html" not in (headers.get("Content-Type") or "text/html"):
                # A file linked as if it were a page
                self.files.setdefault(url, {"title": "", "from_page": url})
                continue

            soup = BeautifulSoup(body, "html.parser")
            title = (soup.title.string or "").strip() if soup.title and soup.title.string else url
            slug = urllib.parse.urlsplit(url).path.strip("/").replace("/", "_") or "index"
            slug = re.sub(r"\.html?$", "", slug)
            path = self.unique_path("pages", slug + ".html", used_paths)
            self.pages[url] = {"path": path, "title": html.unescape(title), "soup": soup, "base": final_url}

            for anchor in soup.find_all("a", href=True):
                href = urllib.parse.urljoin(final_url, anchor["href"])
                if not href.startswith(("http://", "https://")):
                    continue
                text = anchor.get_text(" ", strip=True)
                if self.download_files and (DRIVE_FILE_RE.match(href) or self.is_file_url(href)):
                    self.files.setdefault(self.normalize(href), {"title": text, "from_page": url})
                    continue
                target = self.normalize(href)
                if depth < self.max_depth and self.in_scope(target) and target not in seen:
                    seen.add(target)
                    queue.append((target, depth + 1))
        if queue:
            log(f"page limit reached ({self.max_pages}); {len(queue)} pages left out")

    @staticmethod
    def is_file_url(url: str) -> bool:
        return os.path.splitext(urllib.parse.urlsplit(url).path)[1].lower() in FILE_EXTENSIONS

    # ---------- files ----------

    def drive_download(self, file_id: str, resource_key: str | None, dest: Path):
        params = {"id": file_id, "export": "download"}
        if resource_key:
            params["resourcekey"] = resource_key
        url = "https://drive.usercontent.google.com/download?" + urllib.parse.urlencode(params)
        body, headers, _ = self.fetch(url, max_bytes=self.max_file_bytes, to_file=dest)
        if "text/html" in (headers.get("Content-Type") or ""):
            # Big files: Google asks to confirm (no virus scan). The form carries the real download parameters.
            page = dest.read_text("utf-8", "replace")
            form = BeautifulSoup(page, "html.parser").find("form")
            if not form:
                raise ValueError("Google Drive did not return the file (not public?)")
            action = form.get("action") or "https://drive.usercontent.google.com/download"
            fields = {i.get("name"): i.get("value", "") for i in form.find_all("input") if i.get("name")}
            url = action + "?" + urllib.parse.urlencode(fields)
            body, headers, _ = self.fetch(url, max_bytes=self.max_file_bytes, to_file=dest)
            if "text/html" in (headers.get("Content-Type") or ""):
                raise ValueError("Google Drive did not return the file (not public?)")
        return headers

    def download_all_files(self) -> None:
        used: set[str] = set()
        items = list(self.files.items())
        if self.max_files and len(items) > self.max_files:
            log(f"file limit reached ({self.max_files}); {len(items) - self.max_files} files left out")
            for url, _ in items[self.max_files:]:
                del self.files[url]
            items = items[: self.max_files]
        total = len(items)
        for index, (url, info) in enumerate(items, start=1):
            self.progress("files", f"{index}/{total} {info.get('title') or url}")
            tmp = self.files_dir / hashlib.sha1(url.encode()).hexdigest()
            try:
                drive = DRIVE_FILE_RE.match(url)
                if drive:
                    query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
                    headers = self.drive_download(drive.group(1), (query.get("resourcekey") or [None])[0], tmp)
                else:
                    if not self.allowed_by_robots(url):
                        raise ValueError("blocked by robots.txt")
                    _, headers, _ = self.fetch(url, max_bytes=self.max_file_bytes, to_file=tmp)
                name = self.filename_from_headers(headers) or self.url_basename(url) or "file"
                mime = (headers.get("Content-Type") or "").split(";")[0].strip()
                if not mime or mime == "application/octet-stream":
                    mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
                if "." not in name:
                    name += mimetypes.guess_extension(mime) or ""
                info.update(path=self.unique_path("files", name, used), local=tmp, mime=mime,
                            size=tmp.stat().st_size, title=info.get("title") or os.path.splitext(name)[0])
            except Cancelled:
                raise
            except Exception as error:
                tmp.unlink(missing_ok=True)
                info["error"] = str(error)
                self.failed.append({"url": url, "error": str(error)})

    def download_image(self, url: str, used: set[str]) -> str | None:
        if url in self.images:
            return self.images[url].get("path")
        info: dict = {}
        self.images[url] = info
        tmp = self.files_dir / ("img-" + hashlib.sha1(url.encode()).hexdigest())
        try:
            _, headers, _ = self.fetch(url, max_bytes=10 * 1024 * 1024, to_file=tmp)
            mime = (headers.get("Content-Type") or "").split(";")[0].strip()
            if not mime.startswith("image/"):
                raise ValueError("not an image")
            name = self.url_basename(url) or "image"
            if not os.path.splitext(name)[1]:
                name += mimetypes.guess_extension(mime) or ""
            info.update(path=self.unique_path("images", name, used), local=tmp, mime=mime)
            return info["path"]
        except Cancelled:
            raise
        except Exception:
            tmp.unlink(missing_ok=True)
            return None

    # ---------- pages ----------

    def relative(self, from_path: str, to_path: str) -> str:
        # Percent-encoded, so names with spaces or accents resolve inside the ZIM
        rel = os.path.relpath(to_path, os.path.dirname(from_path)).replace(os.sep, "/")
        return urllib.parse.quote(rel, safe="/")

    def render_page(self, url: str, page: dict, image_paths: set[str]) -> str:
        soup: BeautifulSoup = page["soup"]
        content = None
        for selector in CONTENT_SELECTORS:
            found = soup.select(selector)
            if found:
                content = found[0] if len(found) == 1 else None
                if content is None:  # several posts on one page: keep them all
                    wrapper = soup.new_tag("div")
                    for node in found:
                        wrapper.append(node)
                    content = wrapper
                break
        content = content or soup.body or soup
        for tag in content.find_all(["script", "style", "noscript", "iframe", "form", "input", "button", "link", "meta"]):
            tag.decompose()

        files_by_url = {u: f for u, f in self.files.items() if f.get("path")}
        for anchor in content.find_all("a", href=True):
            href = self.normalize(urllib.parse.urljoin(page["base"], anchor["href"]))
            if href in self.pages:
                anchor["href"] = self.relative(page["path"], self.pages[href]["path"])
            elif href in files_by_url:
                anchor["href"] = self.relative(page["path"], files_by_url[href]["path"])
                anchor["class"] = (anchor.get("class") or []) + ["nomad-file"]
            elif href.startswith(("http://", "https://")):
                anchor["class"] = (anchor.get("class") or []) + ["nomad-external"]
                anchor["title"] = "Online: " + href

        for img in content.find_all("img"):
            src = img.get("src") or img.get("data-src")
            if not src:
                img.decompose()
                continue
            src = urllib.parse.urljoin(page["base"], src)
            local = self.download_image(src, image_paths) if self.download_images else None
            if local:
                img["src"] = self.relative(page["path"], local)
                for attr in ("srcset", "data-src", "width", "height", "style"):
                    img.attrs.pop(attr, None)
            else:
                img.decompose()

        nav = self.relative(page["path"], "index.html")
        return self.document(page["title"], f'<nav class="nomad-nav"><a href="{nav}">← {html.escape(self.cfg.get("title") or "Início")}</a>'
                             f' · <a href="{html.escape(url)}" class="nomad-external">Original</a></nav>'
                             f"<h1>{html.escape(page['title'])}</h1>{content}", "../style.css")

    @staticmethod
    def document(title: str, body: str, css: str) -> str:
        return (f'<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
                f'<title>{html.escape(title)}</title><link rel="stylesheet" href="{css}"></head><body>{body}</body></html>')

    def render_index(self) -> str:
        title = self.cfg.get("title") or "Coleção"
        start = self.pages.get(self.start_url)
        parts = [f"<h1>{html.escape(title)}</h1>",
                 f'<p class="nomad-meta">Coletado de <a class="nomad-external" href="{html.escape(self.start_url)}">'
                 f"{html.escape(self.start_url)}</a> em {date.today().strftime('%d/%m/%Y')}.</p>"]
        if start:
            parts.append(f'<p><a href="{urllib.parse.quote(start["path"])}">Abrir a página inicial do site →</a></p>')

        by_page: dict[str, list[dict]] = {}
        for info in self.files.values():
            if info.get("path"):
                by_page.setdefault(info.get("from_page", ""), []).append(info)
        total = sum(len(v) for v in by_page.values())
        parts.append(f"<h2>Arquivos ({total})</h2>")
        for page_url, page in self.pages.items():
            items = by_page.get(page_url)
            if not items:
                continue
            parts.append(f'<h3><a href="{urllib.parse.quote(page["path"])}">{html.escape(page["title"])}</a></h3><ul>')
            for info in sorted(items, key=lambda i: i["title"].lower()):
                size = info["size"] / (1024 * 1024)
                parts.append(f'<li><a class="nomad-file" href="{urllib.parse.quote(info["path"])}">{html.escape(info["title"])}</a>'
                             f' <span class="nomad-meta">{size:.1f} MB</span></li>')
            parts.append("</ul>")
        parts.append(f"<h2>Páginas ({len(self.pages)})</h2><ul>")
        for page in self.pages.values():
            parts.append(f'<li><a href="{urllib.parse.quote(page["path"])}">{html.escape(page["title"])}</a></li>')
        parts.append("</ul>")
        return self.document(title, "".join(parts), "style.css")

    STYLE = """
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:52rem;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#222;background:#fdfcf8}
a{color:#424420}h1{font-size:1.8rem;line-height:1.25}img{max-width:100%;height:auto}
.nomad-nav{font-size:.9rem;margin-bottom:1rem}.nomad-meta{color:#777;font-size:.85rem}
a.nomad-file::before{content:"📄 "}a.nomad-external{color:#888}
ul{padding-left:1.2rem}li{margin:.25rem 0}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:.3rem}
"""

    # ---------- zim ----------

    def write_zim(self) -> dict:
        output = Path(self.cfg["output"])
        tmp_output = Path(self.cfg["work_dir"]) / output.name
        image_paths: set[str] = set()
        rendered = []
        for index, (url, page) in enumerate(self.pages.items(), start=1):
            self.progress("pages", f"{index}/{len(self.pages)} {page['title']}")
            rendered.append((page["path"], page["title"], self.render_page(url, page, image_paths)))

        self.progress("zim", output.name)
        with Creator(str(tmp_output)).config_indexing(True, self.cfg.get("language", "por")) as creator:
            creator.set_mainpath("index.html")
            creator.add_item(ZimItem("index.html", self.cfg.get("title") or "Index", "text/html", self.render_index(), front=True))
            creator.add_item(ZimItem("style.css", "style", "text/css", self.STYLE))
            for path, title, content in rendered:
                creator.add_item(ZimItem(path, title, "text/html", content, front=True))
            for info in list(self.files.values()) + list(self.images.values()):
                if info.get("path") and info.get("local"):
                    creator.add_item(ZimItem(info["path"], info.get("title") or info["path"], info["mime"], file=info["local"]))
            metadata = {
                "Name": self.cfg.get("name") or output.stem.rsplit("_", 1)[0],
                "Title": (self.cfg.get("title") or output.stem)[:30],
                "Description": (self.cfg.get("description") or f"Coletado de {self.start_url}")[:80],
                "Language": self.cfg.get("language", "por"),
                "Creator": urllib.parse.urlsplit(self.start_url).netloc,
                "Publisher": "Project N.O.M.A.D. Collector",
                "Date": date.today().isoformat(),
                "Source": self.start_url,
                "Tags": "_category:other;nomad-collector",
            }
            for key, value in metadata.items():
                creator.add_metadata(key, value)
        os.replace(tmp_output, output)  # same volume: atomic, Kiwix never sees a half-written ZIM
        return {"zim": str(output), "size": output.stat().st_size}


class ZimItem(Item):
    def __init__(self, path: str, title: str, mime: str, content: str | bytes | None = None, file: Path | None = None, front: bool = False):
        super().__init__()
        self.path, self.title, self.mime, self.content, self.file, self.front = path, title, mime, content, file, front

    def get_path(self):
        return self.path

    def get_title(self):
        return self.title

    def get_mimetype(self):
        return self.mime

    def get_contentprovider(self):
        return FileProvider(str(self.file)) if self.file else StringProvider(self.content)

    def get_hints(self):
        return {Hint.FRONT_ARTICLE: self.front, Hint.COMPRESS: not (self.mime.startswith("image/") or self.mime == "application/pdf")}


def main() -> int:
    cfg = json.loads(Path(sys.argv[1]).read_text("utf-8"))
    collector = Collector(cfg)
    try:
        collector.crawl()
        if not collector.pages:
            emit("error", message="no page could be read", failed=collector.failed[:50])
            return 2
        if collector.download_files:
            collector.download_all_files()
        result = collector.write_zim()
        emit("done", pages=len(collector.pages),
             files=sum(1 for f in collector.files.values() if f.get("path")),
             images=sum(1 for i in collector.images.values() if i.get("path")),
             failed=collector.failed[:100], **result)
        return 0
    except Cancelled:
        emit("error", message="cancelled", cancelled=True)
        return 3
    except Exception as error:  # noqa: BLE001 - reported to the admin, which shows it
        emit("error", message=f"{type(error).__name__}: {error}", failed=collector.failed[:50])
        return 1


if __name__ == "__main__":
    sys.exit(main())
