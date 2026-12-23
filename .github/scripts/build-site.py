#!/usr/bin/env python3
"""
Assembles the GitHub Pages site: the project documentation and the API contract.

    pip install -r .github/scripts/requirements.txt
    python3 .github/scripts/build-site.py _site
    python3 .github/scripts/build-site.py --check-shared-rules   only the shared rules (#471)

What it produces:

    index.html            the README, as the landing page
    doc/<name>.html       every file in doc/, with a sidebar linking the others
    doc/<chapter>/        a chapter: doc/<chapter>/index.md and its sub-pages, nested in the
                          sidebar, in the order the chapter's index.md links to them
    doc/images/           the generated diagrams the docs refer to
    instructions/         the CLAUDE.md files, and the shared rules from conventions at the
                          tag .claude/settings.json pins (#471), fetched while building
    api/index.html        the versions of the contract
    api/main/             the moving snapshot: doc/api as it is on main
    api/v1.2.3/           one per release tag, read out of git history
    api/latest/           a copy of the newest final release
    videos/               the newest live run's recording of qa's signed-in scenarios and of the
                          app's flows, when the workflow passes `--videos` and `--app-videos` with
                          them (live-tests.yml, pages.yml)
    assets/               the stylesheet, the logo, the favicon, and lightbox.js: click an image
                          in the documentation to see it almost filling the window

Why the documentation is rendered here rather than left on GitHub: `doc/` is the source of
truth for this project, and reading it meant either cloning the repository or clicking through
a file browser. Rendering it costs one dependency and makes the docs linkable.

Why built from git history rather than accumulated on a branch: every version of the contract is
already committed at its tag, so the whole site is rebuilt from scratch on each run. Nothing has
to survive between deployments, and a deployment cannot be half a site.

Why `main` is published as well as the releases: a release-only spec answers what the last
release promised, never what the code currently does. The `api/main` directory is this project's
`-SNAPSHOT`.

Why the version is patched for a tag: `info.version` in the committed contract is permanently
`1.0.0-SNAPSHOT` on main (see `doc/releasing.md`), so the committed file at tag
`v1.2.3` claims to be a snapshot. The tag is the version, so it is written in. The release assets
need no such patching -- the release build generates them at the real version -- which is why
those, not these, are the authoritative download.

Why the API reference is vendored: Redocly's generated page loads Redoc from `cdn.redocly.com`.
It is fetched at build time and served from the site, and `--disableGoogleFont` keeps the web
fonts away, so a published page makes no third-party request at all.
"""
from __future__ import annotations

import html
import json
import os
import pathlib
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from typing import NamedTuple

import markdown

REPO = pathlib.Path(__file__).resolve().parents[2]
SCRIPTS = pathlib.Path(__file__).resolve().parent
CONTRACT = "doc/api"
DOCS = REPO / "doc"
IMAGES = DOCS / "images"

PROJECT = "ai-assisted-todolist"
REPO_URL = f"https://github.com/guhilling/{PROJECT}"
SITE_URL = "https://taskfest-docs.cloud.hilling.de/"

# Pinned deliberately. Renovate does not track an npx invocation, so this is bumped by hand; in
# exchange the rendered output is reproducible, and the Redoc version it pulls is pinned by the
# CLI version rather than by whatever "latest" happens to mean on the day.
REDOCLY_CLI = "@redocly/cli@2.55.0"
BUNDLE_NAME = "redoc.standalone.js"
BUNDLE_SRC = re.compile(r'src="(https://cdn\.redocly\.com/[^"]+\.js)"')

# The only version string the generated document contains, asserted rather than assumed.
SNAPSHOT_VERSION_LINE = "\n  version: 1.0.0-SNAPSHOT\n"

# The instruction files, as (slug, path in the repository, what the sidebar calls it). They are
# published because this project exists to build up experience with AI-assisted development, and
# these are the method rather than a description of it. The sidebar names them by the part of
# the repository they govern, because their own headings are all "CLAUDE.md".
INSTRUCTIONS = [
    ("index", "CLAUDE.md", "Repository"),
    ("serverless", "serverless/CLAUDE.md", "Backend"),
    ("frontend", "frontend/CLAUDE.md", "Frontend"),
    ("mobile", "mobile/CLAUDE.md", "Mobile app"),
]

# The rules this repository shares with Gunnar's others (#471). They live in conventions'
# `conventions` plugin, which .claude/settings.json pins to a tag; the CLAUDE.md files hold only
# what is particular to here. They are fetched at build time, at that tag, so a visitor's browser
# makes no request elsewhere and a Renovate bump of the pin is all it takes to change the page.
SETTINGS = REPO / ".claude" / "settings.json"
SHARED_RULES = ("shared", "Shared rules")
SHARED_RULES_FILE = "plugins/conventions/rules.md"

# The order the sidebar lists the documentation in, which is doc/README.md's order rather than
# the alphabetical one: it goes from why the project exists to how a release is cut, and ends with
# the privacy policy and the terms. A file that is added and not listed here still appears, at the
# end, rather than vanishing silently -- which is how `deployment` once ended up after the terms.
#
# An entry is a page (doc/<name>.md) or a chapter (doc/<name>/, with an index.md and sub-pages).
# A chapter's sub-pages are ordered by its own index.md -- the order it links to them in -- so the
# reading order is written down once, where a reader sees it, rather than here a second time.
DOC_ORDER = [
    "purpose",
    "message-from-gunnar",
    "architecture",
    "domain-model",
    "authentication",
    "local-development",
    "testing",
    "mobile",
    "deployment",
    "releasing",
    "decisions",
    "privacy",
    "datenschutz",
    "terms",
    "nutzungsbedingungen",
]


def git(*args: str) -> str:
    """Runs git in the repository and returns its stdout, failing loudly on a non-zero exit."""
    return subprocess.run(
        ["git", *args], cwd=REPO, check=True, capture_output=True, text=True
    ).stdout


# --------------------------------------------------------------------------------------------
# The API contract
# --------------------------------------------------------------------------------------------


def release_tags() -> list[str]:
    """
    Release tags, newest first. `-v:refname` sorts 1.10.0 above 1.9.0, which a text sort does not,
    and `versionsort.suffix=-` puts a pre-release after its final release (#433): without it,
    v1.3.0-rc.1 sorts above v1.3.0.
    """
    listed = git("-c", "versionsort.suffix=-", "tag", "--list", "v[0-9]*", "--sort=-v:refname").split()
    return [tag for tag in listed if f"{CONTRACT}/openapi.json" in git("ls-tree", "-r", "--name-only", tag)]


def latest_release(tags: list[str]) -> str | None:
    """The newest final release, `vX.Y.Z`, among `tags`, newest first: a pre-release is never the latest, as on GitHub."""
    return next((tag for tag in tags if re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag)), None)


def contract_files(ref: str | None) -> dict[str, str]:
    """
    The contract at one ref, as a mapping of path relative to `doc/api` to file contents.

    `None` means the working tree, which is how `main` is published: the checkout already has the
    files, and reading them from disk rather than from `HEAD` also makes the script usable on an
    uncommitted change.
    """
    if ref is None:
        directory = REPO / CONTRACT
        return {
            str(path.relative_to(directory)): path.read_text()
            for path in sorted(directory.rglob("*"))
            if path.is_file() and path.suffix in {".json", ".yaml"}
        }

    listed = git("ls-tree", "-r", "--name-only", ref, "--", CONTRACT).split()
    return {
        path[len(CONTRACT) + 1:]: git("show", f"{ref}:{path}")
        for path in listed
        if path.endswith((".json", ".yaml"))
    }


def with_version(files: dict[str, str], version: str) -> dict[str, str]:
    """
    Rewrites the snapshot version in both spec files to the released one.

    The substitution is asserted rather than attempted: if the document ever stops carrying
    exactly one snapshot version line, this fails instead of silently publishing a spec that
    claims to be something it is not.
    """
    patched = dict(files)
    json_snapshot = '"version": "1.0.0-SNAPSHOT"'
    for name, old in (("openapi.yaml", SNAPSHOT_VERSION_LINE), ("openapi.json", json_snapshot)):
        content = patched[name]
        if content.count(old) != 1:
            raise SystemExit(f"{name}: expected exactly one {old.strip()!r}, found {content.count(old)}")
        patched[name] = content.replace(old, old.replace("1.0.0-SNAPSHOT", version))
    return patched


def write_files(directory: pathlib.Path, files: dict[str, str]) -> None:
    """Writes one version's files, creating the `schema/` subdirectory the paths imply."""
    for name, content in files.items():
        target = directory / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)


def render_reference(directory: pathlib.Path, label: str) -> None:
    """Renders the API reference for one version, beside its spec."""
    subprocess.run(
        [
            "npx", "--yes", REDOCLY_CLI, "build-docs", "openapi.yaml",
            "-o", "index.html",
            "--title", f"{PROJECT} API · {label}",
            # Redoc otherwise links Montserrat and Roboto from Google Fonts. The site's own
            # stack is a system one, so there is nothing to fetch and nothing to wait for.
            "--disableGoogleFont",
            # The palette doc/images/generate.py draws the diagrams with, so the
            # reference does not look like a different project's page.
            "--theme.openapi.theme.colors.primary.main=#1a73e8",
            "--theme.openapi.theme.typography.fontFamily=system-ui, -apple-system, "
            "BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
            "--theme.openapi.theme.typography.headings.fontFamily=system-ui, -apple-system, "
            "BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif",
            "--theme.openapi.theme.typography.code.fontFamily=ui-monospace, SFMono-Regular, "
            "Menlo, Consolas, monospace",
            "--theme.openapi.theme.sidebar.width=17rem",
            # Redoc renders this as the words "Download OpenAPI specification:" followed by
            # nothing, because build-docs inlines the document rather than pointing at a URL.
            # The real files sit next to this page, and the bar above links them.
            "--theme.openapi.hideDownloadButton=true",
        ],
        cwd=directory,
        check=True,
        # npx fetches a package to run it, and a fetched package's install scripts would
        # otherwise run with whatever this job can reach. Nothing is being built from that
        # package here, only a document rendered, so the scripts have nothing to do.
        env={**os.environ, "npm_config_ignore_scripts": "true"},
    )


REFERENCE_BAR_STYLE = """<style>
  .site-return {
    position: sticky; top: 0; z-index: 100; display: flex; align-items: center; gap: 1rem;
    padding: 0.55rem 1.1rem; background: #ffffff; border-bottom: 1px solid #d5dbe1;
    font: 500 0.9rem/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      Helvetica, Arial, sans-serif;
  }
  .site-return a { color: #5b6672; text-decoration: none; }
  .site-return a:hover { color: #1a1f24; }
  .site-return .home { display: flex; align-items: center; gap: 0.5rem; color: #1a1f24;
    font-weight: 650; }
  .site-return .home img { display: block; width: 22px; height: 22px; }
  .site-return .rest { margin-left: auto; display: flex; gap: 1rem; }
  /* The links that leave the site, as site.css marks them on every other page. */
  .site-return .external::after { content: "\\202F\\2197"; content: "\\202F\\2197" / ""; }
  .site-return .visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap; }
</style>"""


# The operator's imprint and the contact, on every page (#193). The address is written with [at] and
# never as a mailto link, against harvesters.
IMPRINT_URL = "https://www.hilling.it/impressum/"
CONTACT = "demo-apps[at]hilling.de"


def reference_bar(up: str) -> str:
    """The one piece of the site that the API reference carries: a way back out of it."""
    return mark_external_links(
        f'<div class="site-return">'
        f'<a class="home" href="{up}"><img src="{up}assets/logo-light.svg" alt="">'
        f'{PROJECT}</a>'
        f'<span class="rest"><a href="openapi.yaml">openapi.yaml</a>'
        f'<a href="openapi.json">openapi.json</a>'
        f'<a href="{up}">Home</a>'
        f'<a href="{up}doc/">Docs</a>'
        f'<a href="{up}api/">All versions</a>'
        f'<a href="{REPO_URL}">GitHub</a>'
        # The legal links, here too: a page without the site footer still needs them one click away.
        f'<a href="{IMPRINT_URL}">Imprint</a>'
        f'<a href="{up}doc/privacy.html">Privacy policy</a>'
        f'<a href="{up}doc/datenschutz.html" lang="de">Datenschutz</a></span>'
        f"</div>"
    )


def vendor_renderer(site: pathlib.Path, pages: list[pathlib.Path]) -> None:
    """Downloads the bundle the rendered pages ask a CDN for, and points them at the copy."""
    urls = {match.group(1) for page in pages for match in [BUNDLE_SRC.search(page.read_text())] if match}
    if len(urls) != 1:
        raise SystemExit(f"expected one Redoc bundle URL across the rendered pages, found {sorted(urls)}")

    url = urls.pop()
    with urllib.request.urlopen(url) as response:
        (site / BUNDLE_NAME).write_bytes(response.read())
    print(f"vendored {url}")

    for page in pages:
        depth = len(page.relative_to(site).parts) - 1
        up = "../" * depth
        rendered = BUNDLE_SRC.sub(f'src="{up}{BUNDLE_NAME}"', page.read_text())
        # Redoc's page has no favicon of its own, and a tab with the project's mark on it is the
        # cheapest way to make the reference feel like part of the site rather than a detour.
        rendered = rendered.replace(
            "</head>",
            f'<link rel="icon" href="{up}assets/favicon.svg" type="image/svg+xml">'
            f"{REFERENCE_BAR_STYLE}</head>",
            1,
        )
        # A reference with no way back is a dead end, and Redoc renders no chrome of its own.
        # The bar is styled inline rather than by linking site.css, so that nothing here can
        # reach into Redoc's own layout: it is light-only, and site.css would repaint its
        # background in a dark browser.
        rendered = rendered.replace("<body>", f"<body>{reference_bar(up)}", 1)
        page.write_text(rendered)


# --------------------------------------------------------------------------------------------
# The page shell
# --------------------------------------------------------------------------------------------


def masthead(depth: int, current: str) -> str:
    """The bar at the top of every page this script writes. `depth` is how far from the root."""
    up = "../" * depth
    # Home first and in words: the logo links there too, but nothing about it says so, and a
    # reader deep in the docs looked for a way back and did not find one.
    links = [
        ("Home", up or "./", "home"),
        ("Docs", f"{up}doc/", "doc"),
        ("Instructions", f"{up}instructions/", "instructions"),
        ("API", f"{up}api/", "api"),
        ("GitHub", REPO_URL, ""),
    ]
    nav = "\n      ".join(
        f'<a href="{href}"{" aria-current=\"page\"" if key and key == current else ""}>{text}</a>'
        for text, href, key in links
    )
    return f"""  <header class="masthead">
    <a class="masthead__home" href="{up}">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="{up}assets/logo-dark.svg">
        <img src="{up}assets/logo-light.svg" alt="" width="26" height="26">
      </picture>
      {PROJECT}
    </a>
    <nav>
      {nav}
    </nav>
  </header>"""


def footer(depth: int) -> str:
    up = "../" * depth
    return f"""  <footer class="site-footer">
    <span>Apache-2.0</span>
    <a href="{REPO_URL}">Source on GitHub</a>
    <a href="{up}api/">API contract</a>
    <a href="{IMPRINT_URL}">Imprint</a>
    <a href="{up}doc/privacy.html">Privacy policy</a>
    <a href="{up}doc/datenschutz.html" lang="de">Datenschutz</a>
    <a href="{up}doc/terms.html">Terms of service</a>
    <a href="{up}doc/nutzungsbedingungen.html" lang="de">Nutzungsbedingungen</a>
    <span>Contact: {CONTACT}</span>
    <span>Built from <code>main</code>; every page here is generated.</span>
  </footer>"""


# Pages written in German (#203); every other page is English. The <html lang> follows, so screen
# readers and hyphenation treat the text as what it is.
GERMAN_PAGES = {"datenschutz", "nutzungsbedingungen"}


ANCHOR = re.compile(r"<a\s([^>]*)>(.*?)</a>", re.DOTALL)

# What a screen reader hears after a link that opens a new tab, in the language of the page.
NEW_TAB = {"en": " (opens in a new tab)", "de": " (öffnet in neuem Tab)"}


def attribute(name: str) -> re.Pattern[str]:
    """An attribute in a tag's attribute text, by its whole name: `class=`, never `data-class=`."""
    return re.compile(rf'(^|\s){name}="([^"]*)"')


def mark_external_links(rendered: str, lang: str = "en") -> str:
    """
    Opens every link that leaves the site in a new tab, and says so (#644).

    A reader comes here to read the documentation, and a link to another site in the same tab
    took them out of it; one that looked like a link to the next page gave no warning either. The
    class is what site.css puts a ↗ after, left off a link that is only an image, such as a badge,
    where the arrow would hang beside the picture. The hidden text says to a screen reader what
    the arrow says to the eye. A file on GitHub counts as another site: the reader leaves this one.
    """
    site_host = urllib.parse.urlsplit(SITE_URL).hostname

    def replace(match: re.Match[str]) -> str:
        attributes, content = match.group(1), match.group(2)
        href = attribute("href").search(attributes)
        if not href or attribute("target").search(attributes):
            return match.group(0)
        destination = urllib.parse.urlsplit(href.group(2))
        if destination.scheme not in {"http", "https"} or destination.hostname == site_host:
            return match.group(0)
        if re.sub(r"<[^>]+>", "", content).strip():
            if attribute("class").search(attributes):
                attributes = attribute("class").sub(r'\1class="\2 external"', attributes, count=1)
            else:
                attributes += ' class="external"'
        attributes += ' target="_blank"'
        if attribute("rel").search(attributes):
            attributes = attribute("rel").sub(r'\1rel="\2 noopener"', attributes, count=1)
        else:
            attributes += ' rel="noopener"'
        return f'<a {attributes}>{content}<span class="visually-hidden">{NEW_TAB[lang]}</span></a>'

    return ANCHOR.sub(replace, rendered)


def page(*, title: str, description: str, depth: int, current: str, body: str, lang: str = "en") -> str:
    """One complete HTML document, shell and all."""
    up = "../" * depth
    return mark_external_links(f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{html.escape(title)}</title>
<meta name="description" content="{html.escape(description)}">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="{up}assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="{up}assets/site.css">
<script src="{up}assets/lightbox.js" defer></script>
</head>
<body>
{masthead(depth, current)}
{body}
{footer(depth)}
</body>
</html>
""", lang)


# --------------------------------------------------------------------------------------------
# The documentation
# --------------------------------------------------------------------------------------------

# A link in the sources points at a file in the repository. On the site the same destination is
# a page, so `.md` becomes `.html`, and the two directories that are not documentation are sent
# where their content actually lives.
LINK = re.compile(r'(href|src)="([^"#:]+)(#[^"]*)?"')


def site_path(repo_relative: str) -> str | None:
    """
    Where a repository path lives on the site, or None if the site does not carry it.

    None is not a failure: a document linking to `LICENSE` or to a `CLAUDE.md` means the file in
    the repository, and the honest destination for those is GitHub rather than a page here that
    would not exist.
    """
    if repo_relative in {"doc/api", "doc/api/"} or repo_relative.startswith("doc/api/"):
        return "api/main/" + repo_relative[len("doc/api/"):] if len(repo_relative) > len("doc/api") else "api/main/"
    if repo_relative.startswith("doc/images/"):
        return repo_relative
    if repo_relative == "doc":
        return "doc/"
    # The root README is the landing page (build_landing), so a document links home through it.
    if repo_relative == "README.md":
        return "index.html"
    # A chapter directory, linked as a whole: its index page.
    if repo_relative.startswith("doc/") and (REPO / repo_relative.rstrip("/") / "index.md").is_file():
        return repo_relative.rstrip("/") + "/"
    if repo_relative.startswith("doc/") and repo_relative.endswith(".md"):
        stem = repo_relative[len("doc/"):-len(".md")]
        return "doc/index.html" if stem == "README" else f"doc/{stem}.html"
    for slug, source, _ in INSTRUCTIONS:
        if repo_relative == source:
            return f"instructions/{slug}.html"
    return None


def retarget_links(rendered: str, *, base: str, depth: int) -> str:
    """
    Rewrites links written for the repository so they resolve on the site.

    `base` is the directory the source file sits in, because its links are relative to that;
    `depth` is how deep the resulting page sits, because the rewritten ones are relative to it.
    """
    up = "../" * depth

    def replace(match: re.Match[str]) -> str:
        attribute, target, fragment = match.group(1), match.group(2), match.group(3) or ""
        if target.startswith(("/", "#")):
            return match.group(0)
        repo_relative = posixpath.normpath(posixpath.join(base, target))
        trailing = "/" if target.endswith("/") and not repo_relative.endswith("/") else ""
        moved = site_path(repo_relative + trailing)
        destination = f"{up}{moved}" if moved else f"{REPO_URL}/blob/main/{repo_relative}"
        return f'{attribute}="{destination}{fragment}"'

    return LINK.sub(replace, rendered)


def check_links(site: pathlib.Path) -> None:
    """
    Fails the build on an internal link that leads nowhere.

    Every page here is generated from files that move independently -- a document renamed, a
    diagram regenerated, a rule in `site_path` that stopped covering a case. Nothing else would
    notice; a published site simply grows 404s that only a reader finds.
    """
    link = re.compile(r'(?:href|src)="([^"]+)"')
    dead: dict[str, set[str]] = {}
    for page in sorted(site.rglob("*.html")):
        for target in link.findall(page.read_text(errors="ignore")):
            if target.startswith(("http://", "https://", "#", "mailto:", "data:")):
                continue
            clean = target.split("#")[0].split("?")[0]
            if not clean:
                continue
            resolved = (page.parent / clean).resolve()
            if not (resolved.exists() or (resolved / "index.html").exists()):
                dead.setdefault(str(page.relative_to(site)), set()).add(target)
    if dead:
        for page, targets in sorted(dead.items()):
            print(f"{page}: {', '.join(sorted(targets))}", file=sys.stderr)
        raise SystemExit("the site has links that lead nowhere")
    print("every internal link resolves")


class DocPage(NamedTuple):
    """One page of the documentation: `key` is its path under doc/ without `.md`."""
    key: str
    title: str
    children: tuple["DocPage", ...] = ()


def chapter_order(chapter: pathlib.Path) -> list[str]:
    """A chapter's sub-pages, in the order its index.md links to them, then any it does not."""
    stems = {path.stem for path in chapter.glob("*.md") if path.stem != "index"}
    linked = re.findall(r"\]\(([a-z0-9-]+)\.md[#)]", (chapter / "index.md").read_text())
    ordered = list(dict.fromkeys(stem for stem in linked if stem in stems))
    return ordered + sorted(stems - set(ordered))


def doc_pages() -> list[DocPage]:
    """Every documentation page, chapters with their sub-pages, in reading order."""
    entries = {path.stem for path in DOCS.glob("*.md") if path.stem != "README"}
    entries |= {path.parent.name for path in DOCS.glob("*/index.md")}
    ordered = [name for name in DOC_ORDER if name in entries]
    ordered += sorted(entries - set(DOC_ORDER))
    pages = []
    for name in ordered:
        chapter = DOCS / name
        if (chapter / "index.md").is_file():
            children = tuple(
                DocPage(f"{name}/{stem}", first_heading(chapter / f"{stem}.md")) for stem in chapter_order(chapter)
            )
            pages.append(DocPage(f"{name}/index", first_heading(chapter / "index.md"), children))
        else:
            pages.append(DocPage(name, first_heading(DOCS / f"{name}.md")))
    return pages


def first_heading(path: pathlib.Path) -> str:
    """A document's own `#` heading, so the navigation calls it what it calls itself."""
    for line in path.read_text().splitlines():
        if line.startswith("# "):
            return line[2:].strip()
    return path.stem


def sidebar(pages: list[DocPage], section: str, current: str, depth: int) -> str:
    """
    The navigation both sections share, marking the page being read.

    Links are written from the site root (`../` once per level of `depth`) because the same list
    is rendered into pages at different depths and has to resolve from each. A chapter shows its
    sub-pages only while one of its pages is being read, so the list stays short.
    """
    up = "../" * depth

    def item(directory: str, key: str, title: str, children: tuple[DocPage, ...] = ()) -> str:
        here = section == directory and key == current
        open_chapter = bool(children) and section == directory and current.split("/")[0] == key.split("/")[0]
        # A chapter is marked as one (sidebar__has-pages, with an arrow) whether open or not, so a
        # reader can tell it holds sub-pages before clicking it.
        attributes = (' class="sidebar__has-pages"' if children else "") + (" data-open" if open_chapter else "")
        link = (f'<a href="{up}{directory}/{key}.html"{attributes}{" aria-current=\"page\"" if here else ""}>'
                f"{html.escape(title)}</a>")
        if open_chapter:
            nested = "".join(item(directory, child.key, child.title) for child in children)
            return f'<li>{link}<ul class="sidebar__chapter">{nested}</ul></li>'
        return f"<li>{link}</li>"

    # The start page -- the README, the project's introduction -- first and at the same level as
    # the rest, then doc/README.md under the name of what it mainly is.
    introduction = f'<li><a href="{up}">Introduction</a></li>'
    documentation = "\n      ".join(
        [introduction, item("doc", "index", "Table of Contents")]
        + [item("doc", p.key, p.title, p.children) for p in pages]
    )
    # The shared rules come straight after the repository's own file, which points to them.
    entries = []
    for slug, _, label in INSTRUCTIONS:
        entries.append(item("instructions", slug, label))
        if slug == "index":
            entries.append(item("instructions", *SHARED_RULES))
    instructions = "\n      ".join(entries)
    return f"""  <aside class="sidebar">
    <h2>Documentation</h2>
    <ul>
      {documentation}
    </ul>
    <h2>Instructions to Claude</h2>
    <ul>
      {instructions}
    </ul>
    <h2>Reference</h2>
    <ul>
      <li><a href="{up}api/">API contract</a></li>
      <li><a href="{REPO_URL}">Source on GitHub</a></li>
    </ul>
  </aside>"""


def renderer() -> markdown.Markdown:
    """
    The markdown converter.

    `extra` brings the tables these documents use. Fenced code comes from `superfences` instead,
    because `extra`'s only finds a fence at the top of a page, and one inside a numbered step came
    out as a single line of inline code. `toc` is here for the heading anchors rather than for a
    table of contents: every `##` becomes linkable, which is what makes a 700-line decisions log
    worth publishing. No syntax highlighting: seventeen code blocks totalling fifty-five lines,
    nearly all shell, do not repay Pygments and a colour scheme to keep legible. `superfences`
    would use Pygments wherever it happens to be installed, as it is on GitHub's runners, so it is
    switched off rather than left to the machine.
    """
    return markdown.Markdown(
        extensions=["extra", "pymdownx.highlight", "pymdownx.superfences", "toc", "sane_lists"],
        extension_configs={
            "pymdownx.highlight": {"use_pygments": False},
            "toc": {"permalink": "#", "permalink_title": "Link to this section"},
        },
    )


def split_intro(text: str) -> tuple[str, str, str]:
    """
    A README's heading, its opening sentence, and what is left.

    The landing page shows the first two as a hero, so leaving them in the body as well would
    print the project's name twice and its description twice. Taking them from the README rather
    than restating them here is what keeps the page and the repository saying the same thing.
    """
    lines = text.splitlines()
    title = next((line[2:].strip() for line in lines if line.startswith("# ")), PROJECT)

    body: list[str] = []
    intro = ""
    cursor = 0
    while cursor < len(lines):
        line = lines[cursor].strip()
        if line.startswith("# ") and not intro and not body:
            cursor += 1
            continue
        # The first ordinary paragraph: not the badge block, not a heading, not raw HTML. The
        # test is on the stripped line, because the README's hero block is indented and its
        # inner lines would otherwise look like prose.
        if not intro and line and not line.startswith(("[!", "#", "<")):
            paragraph = []
            while cursor < len(lines) and lines[cursor].strip():
                paragraph.append(lines[cursor].strip())
                cursor += 1
            intro = " ".join(paragraph)
            continue
        body.append(line)
        cursor += 1
    return title, intro, "\n".join(body)


LIST_ITEM = re.compile(r"\s*(?:[-*+]|\d+\.)\s")
FENCE = re.compile(r"\s*(?:```|~~~)")


def underindented_blocks(text: str) -> list[int]:
    """
    The lines that start a block inside a list indented by fewer than four spaces.

    GitHub takes a block indented to line up with its item's text as part of the item. Python-Markdown
    wants four spaces, and without them ends the list there: the block lands outside it and the
    numbering restarts after it, without a word of warning. Code blocks are skipped -- what is
    indented inside one is the code's own.
    """
    found = []
    in_list = in_fence = False
    previous = ""
    for number, line in enumerate(text.splitlines(), start=1):
        if FENCE.match(line):
            if not in_fence and in_list and not previous.strip() and 0 < len(line) - len(line.lstrip(" ")) < 4:
                found.append(number)
            in_fence = not in_fence
        elif not in_fence and line.strip():
            indent = len(line) - len(line.lstrip(" "))
            if LIST_ITEM.match(line):
                in_list = True
            elif indent == 0:
                in_list = False
            elif in_list and not previous.strip() and indent < 4:
                found.append(number)
        previous = line
    return found


def render_markdown(source: pathlib.Path, *, base: str, depth: int) -> str:
    """One markdown file as HTML, with its links pointed at where the site keeps things."""
    text = source.read_text()
    if lines := underindented_blocks(text):
        raise SystemExit("\n".join(
            f"{source}:{line}: indent a block inside a list by four spaces, or the site takes it out of the list"
            for line in lines
        ))
    return retarget_links(renderer().convert(text), base=base, depth=depth)


def write_page(
    target: pathlib.Path, *, title: str, description: str, section: str, slug: str,
    body: str, pages: list[DocPage], depth: int = 1,
) -> None:
    """One page in a sidebar-bearing section, `depth` directories below the site root."""
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        page(
            title=f"{title} · {PROJECT}",
            description=description,
            depth=depth,
            current=section,
            body=f'  <div class="layout">\n{sidebar(pages, section, slug, depth)}\n'
            f'  <main class="prose">\n{body}\n  </main>\n  </div>',
            lang="de" if slug.split("/")[-1] in GERMAN_PAGES else "en",
        )
    )


def build_docs(site: pathlib.Path, pages: list[DocPage]) -> None:
    """Renders doc/ into doc/ on the site, each page carrying the shared sidebar."""
    out = site / "doc"
    out.mkdir(parents=True, exist_ok=True)
    # The artwork and the photos only. generate.py lives beside them and is not something to
    # publish.
    (out / "images").mkdir(exist_ok=True)
    for image in sorted(p for p in IMAGES.iterdir() if p.suffix in {".svg", ".jpg", ".png"}):
        shutil.copyfile(image, out / "images" / image.name)

    keys = ["index"] + [key for p in pages for key in [p.key] + [c.key for c in p.children]]
    sources = [(key, DOCS / ("README.md" if key == "index" else f"{key}.md")) for key in keys]
    chapters = {p.key.split("/")[0]: p.title for p in pages if p.children}
    for key, source in sources:
        title = first_heading(source)
        depth = 1 + key.count("/")
        chapter, _, page_name = key.partition("/")
        # A sub-page says which chapter it belongs to, above its heading.
        breadcrumb = (
            f'<nav class="breadcrumb" aria-label="Chapter"><a href="index.html">'
            f"{html.escape(chapters[chapter])}</a> › {html.escape(title)}</nav>\n"
            if page_name and page_name != "index" else ""
        )
        write_page(
            out / f"{key}.html",
            title=title,
            description=f"{title} — project documentation for {PROJECT}.",
            section="doc",
            slug=key,
            body=breadcrumb + render_markdown(source, base=posixpath.dirname(f"doc/{key}"), depth=depth),
            pages=pages,
            depth=depth,
        )
    print(f"rendered {len(sources)} documentation pages")


def build_instructions(site: pathlib.Path, pages: list[DocPage]) -> None:
    """
    Renders the CLAUDE.md files, which are the working agreement this repository is built under.

    Each is rendered from where it sits, because its links are relative to that directory: a
    link in mobile/CLAUDE.md means a file under mobile/.
    """
    out = site / "instructions"
    out.mkdir(parents=True, exist_ok=True)
    for slug, source, label in INSTRUCTIONS:
        path = REPO / source
        base = posixpath.dirname(source)
        write_page(
            out / f"{slug}.html",
            title=f"{label} instructions",
            description=f"The instructions Claude Code works under in {source}.",
            section="instructions",
            slug=slug,
            body=render_markdown(path, base=base, depth=1),
            pages=pages,
        )
    print(f"rendered {len(INSTRUCTIONS)} instruction pages")


class SharedRulesSource(NamedTuple):
    """Where the shared rules come from: a repository on GitHub, at a tag."""
    repo: str
    ref: str

    @property
    def raw_url(self) -> str:
        return f"https://raw.githubusercontent.com/{self.repo}/{self.ref}/{SHARED_RULES_FILE}"

    @property
    def blob_url(self) -> str:
        return f"https://github.com/{self.repo}/blob/{self.ref}/{SHARED_RULES_FILE}"


def shared_rules_source(settings: pathlib.Path) -> SharedRulesSource:
    """
    The repository and tag the settings file pins the plugin to, read rather than repeated, so
    that Renovate's pin stays the only one (as in .claude/hooks/cloud-session-rules.py).
    """
    source = json.loads(settings.read_text())["extraKnownMarketplaces"]["conventions"]["source"]
    return SharedRulesSource(source["repo"], source["ref"])


def fetch_shared_rules(
    source: SharedRulesSource, opener=urllib.request.urlopen, attempts: int = 3, pause: float = 5,
) -> str:
    """
    The rules as Markdown. A failed fetch is tried again, since one brief error from GitHub would
    otherwise cost a whole run's publishing; failing every time, it stops the build: a site that
    quietly left the rules out would show half the method this repository is built under.
    """
    def read() -> str:
        """One fetch of the rules, which raises an OSError when it fails."""
        with opener(source.raw_url, timeout=30) as response:
            return response.read().decode()

    try:
        return retrying(read, attempts, pause)
    except OSError as error:
        raise SystemExit(
            f"the shared rules could not be fetched from {source.raw_url}: {error}") from error


def retrying(fetch, attempts: int = 3, pause: float = 5):
    """
    What `fetch()` returns, called up to `attempts` times with `pause` seconds between while it
    raises an OSError, which a failed request is. The last attempt's error is raised. Shared with
    check-private-links.py, which asks GitHub about each repository the documentation links to.
    """
    for attempt in range(1, attempts + 1):
        try:
            return fetch()
        except OSError:
            if attempt == attempts:
                raise
            time.sleep(pause)
    raise AssertionError("unreachable")


def build_shared_rules(
    site: pathlib.Path, pages: list[DocPage], text: str, source: SharedRulesSource,
) -> None:
    """
    Renders the shared rules as one more instructions page, saying where they come from.

    A relative link in them is relative to the plugin in conventions, not to this repository,
    so it goes to that file on GitHub, at the same tag. What the site cannot show faithfully stops
    the build, as on every other page: a block its list would lose, a link that leaves
    conventions, and an image, which a visitor's browser would have to fetch from elsewhere.
    Empty rules stop it too, rather than publish a page with nothing on it.
    """
    if not text.strip():
        raise SystemExit(f"{SHARED_RULES_FILE} in {source.repo} at {source.ref} is empty")
    if lines := underindented_blocks(text):
        raise SystemExit("\n".join(
            f"{SHARED_RULES_FILE}:{line} in {source.repo} at {source.ref}: a block inside a "
            f"list is indented less than four spaces, so the site would take it out of the list"
            for line in lines
        ))
    here = posixpath.dirname(SHARED_RULES_FILE)

    def outward(match: re.Match[str]) -> str:
        attribute, target, fragment = match.group(1), match.group(2), match.group(3) or ""
        if target.startswith(("/", "#")):
            return match.group(0)
        path = posixpath.normpath(posixpath.join(here, target))
        if path == ".":
            return f'{attribute}="https://github.com/{source.repo}/tree/{source.ref}/{fragment}"'
        if path.startswith(".."):
            raise SystemExit(f"{SHARED_RULES_FILE} links to {target}, outside {source.repo}")
        return f'{attribute}="https://github.com/{source.repo}/blob/{source.ref}/{path}{fragment}"'

    rendered = renderer().convert(text)
    # By the element rather than its address, so neither a full URL nor raw HTML gets one through.
    if re.search(r"<img\b", rendered, re.IGNORECASE):
        raise SystemExit(
            f"{SHARED_RULES_FILE} embeds an image, which a visitor would fetch from elsewhere")
    slug, label = SHARED_RULES
    origin = (
        f'<p class="source-note">From <a href="{source.blob_url}">'
        f"{html.escape(SHARED_RULES_FILE)}</a> in {html.escape(source.repo)}, at "
        f"{html.escape(source.ref)}: the tag this repository pins in "
        f"<code>.claude/settings.json</code>.</p>\n"
    )
    write_page(
        site / "instructions" / f"{slug}.html",
        title=label,
        description=f"The rules Claude Code works under in every repository sharing them, "
        f"from {source.repo}.",
        section="instructions",
        slug=slug,
        body=origin + LINK.sub(outward, rendered),
        pages=pages,
    )
    print(f"rendered the shared rules from {source.repo} at {source.ref}")


def build_landing(site: pathlib.Path, versions: list[tuple[str, str]]) -> None:
    """The front page: a hero taken from the README, a few ways in, then the README itself."""
    readme = (REPO / "README.md").read_text()
    # The README opens with a centred logo, which is markup because GitHub's file view has no
    # stylesheet to do it. This page has one, and shows the logo in its hero, so the block goes.
    readme = re.sub(r'^<p align="center">.*?</p>\n+', "", readme, count=1, flags=re.DOTALL)
    title, intro, rest = split_intro(readme)
    # The README points readers here. On the page it points at, that paragraph is a link to
    # itself, so it is dropped rather than published as a circular instruction.
    rest = "\n\n".join(
        block for block in rest.split("\n\n") if SITE_URL not in block
    )
    body = retarget_links(renderer().convert(rest), base="", depth=0)
    newest = versions[0][0]
    cards = [
        ("Documentation", "doc/",
         "Why the project exists, how it fits together, and every decision taken, with the "
         "rejected alternatives."),
        ("Instructions to Claude", "instructions/",
         "The working agreement this repository is built under, published because it is the "
         "method rather than a description of it."),
        ("Videos", "videos/",
         "The newest live run against qa, recorded: the website's scenarios and the app's flows."),
        ("API reference", f"api/{newest}/",
         "The REST contract as OpenAPI 3.1, with one JSON Schema per type beside it."),
        ("Source", REPO_URL,
         "The repository, the pull requests, and the checks that gate them."),
    ]
    card_html = "\n      ".join(
        f'<a class="card" href="{href}"><strong>{html.escape(name)}</strong>'
        f'<span>{html.escape(text)}</span></a>'
        for name, href, text in cards
    )
    # The apps themselves, before every way into how they are made: as wide as the cards together,
    # on the mint of the logo's tile. iOS joins once the App Store has the app (#608).
    apps = [
        ("On the web", "https://taskfest.cloud.hilling.de/"),
        ("Android app on Google Play", "https://play.google.com/store/apps/details?id=de.hilling.taskfest"),
    ]
    apps_html = (
        '<div class="card card--apps"><strong>Use TaskFest</strong>'
        "<span>The task list itself, free, in English and German.</span>"
        '<p class="card__links">'
        + "".join(f'<a href="{href}">{html.escape(name)}</a>' for name, href in apps)
        + "</p></div>"
    )
    # The one page here Gunnar writes himself, rather than with Claude (#643), and the person
    # behind the project, beside what the project is (#646).
    author = (
        f'<a class="hero__author" href="{site_path("doc/message-from-gunnar.md")}">'
        f'<img src="{site_path("doc/images/gunnar-hilling.jpg")}" alt="Gunnar Hilling" width="128" height="160">'
        "<span>My contribution</span></a>"
    )
    hero = f"""  <main>
    <div class="hero">
      <div class="hero__project">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
          <img src="assets/logo-light.svg" alt="" width="84" height="84">
        </picture>
        <h1>{html.escape(title)}</h1>
        <p>{html.escape(intro)}</p>
      </div>
      {author}
    </div>
    <div class="cards">
      {apps_html}
      {card_html}
    </div>
    <div class="prose">
{body}
    </div>
  </main>"""
    (site / "index.html").write_text(
        page(title=PROJECT, description=intro, depth=0, current="home", body=hero)
    )


def build_api_index(site: pathlib.Path, versions: list[tuple[str, str]]) -> None:
    """The list of published versions of the contract."""
    rows = "\n      ".join(
        f'<li><a href="{slug}/">{html.escape(label)}</a>'
        f'{" <span class=\"tag\">tracks main</span>" if slug == "main" else ""}'
        f'<span class="files">'
        f'<a href="{slug}/openapi.yaml">openapi.yaml</a>'
        f'<a href="{slug}/openapi.json">openapi.json</a>'
        f'<a href="{slug}/schema/TaskResponse.schema.json">schema/</a>'
        f'</span></li>'
        for slug, label in versions
    )
    body = f"""  <main class="prose">
    <h1>API contract</h1>
    <p>The REST surface as OpenAPI 3.1, and one JSON Schema per type. Because the document is
    OpenAPI 3.1, those component schemas <em>are</em> JSON Schema 2020-12 — the frontend compiles
    them into the validators it checks every response with.</p>
    <p><strong>main</strong> tracks the current code rather than the last release, which is what
    a <code>-SNAPSHOT</code> gives you in Maven. Each release is published at its own version, and
    the same documents are attached to the GitHub Release.</p>
    <ul class="versions">
      {rows}
    </ul>
  </main>"""
    (site / "api" / "index.html").write_text(
        page(
            title=f"API contract · {PROJECT}",
            description=f"The {PROJECT} REST contract as OpenAPI 3.1 and JSON Schema.",
            depth=1,
            current="api",
            body=body,
        )
    )


def build_assets(site: pathlib.Path) -> None:
    """The stylesheet and the artwork every page refers to."""
    assets = site / "assets"
    assets.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(SCRIPTS / "site.css", assets / "site.css")
    # Click an image to see it almost filling the window (lightbox.js).
    shutil.copyfile(SCRIPTS / "lightbox.js", assets / "lightbox.js")
    for name in ("logo-light.svg", "logo-dark.svg", "favicon.svg"):
        shutil.copyfile(IMAGES / name, assets / name)


def video_section(out: pathlib.Path, source: pathlib.Path | None, what: str) -> str:
    """One live run's videos, copied into `out` under the names collect-live-videos.py gave them; a
    line saying there are none when the run's artifact is missing or expired."""
    index_file = source / "index.json" if source else None
    if index_file is None or not index_file.exists():
        return f"<p>No recording of {what} is available: the newest live run's videos have expired, or none was made yet.</p>"
    index = json.loads(index_file.read_text(encoding="utf-8"))
    figures = []
    for video in index["videos"]:
        shutil.copyfile(source / video["file"], out / video["file"])
        poster = ""
        if video.get("poster"):
            shutil.copyfile(source / video["poster"], out / video["poster"])
            poster = f' poster="{html.escape(video["poster"])}"'
        figures.append(
            f'<figure class="video">\n'
            f'  <video controls preload="metadata"{poster} src="{html.escape(video["file"])}"></video>\n'
            f'  <figcaption>{html.escape(video["title"])} <span>({html.escape(video["spec"])}, '
            f'{html.escape(video["status"])})</span></figcaption>\n</figure>')
    return (f'<p>{what[0].upper() + what[1:]}, recorded on <strong>{html.escape(index["environment"])}</strong> running '
            f'<strong>{html.escape(index["version"])}</strong>, {html.escape(index["recordedAt"])}, '
            f'by <a href="{html.escape(index["runUrl"])}">this run</a>.</p>\n' + "\n".join(figures))


def build_videos(site: pathlib.Path, source: pathlib.Path | None, app_source: pathlib.Path | None = None) -> None:
    """The newest live run's videos: the website's signed-in scenarios, one per scenario, and the
    Android app's flows (#278), one per flow."""
    out = site / "videos"
    out.mkdir(parents=True, exist_ok=True)
    body = ('<p>Each run replaces them. They play at half speed, since a scenario moves faster than anyone '
            "reads; the player's menu sets it back. The test accounts are reserved example.com addresses; "
            'their passwords show as dots and change with every run.</p>\n'
            '<h2 id="website">The website</h2>\n' + video_section(out, source, "the website's scenarios")
            + '\n<h2 id="app">The Android app</h2>\n' + video_section(out, app_source, "the app's flows")
            # Half speed by default: defaultPlaybackRate is what a play starts at, playbackRate the
            # current one, and both are needed for a video the visitor has not started yet.
            + "\n<script>for (const v of document.querySelectorAll('video')) "
              "{ v.defaultPlaybackRate = 0.5; v.playbackRate = 0.5 }</script>")
    (out / "index.html").write_text(page(
        title=f"Live run videos – {PROJECT}",
        description="The newest recording of the website's and the app's live runs against qa.",
        depth=1, current="",
        body=f'  <main class="prose">\n<h1>The newest live run</h1>\n{body}\n  </main>'), encoding="utf-8")


def check_shared_rules() -> int:
    """
    Fetches and renders the shared rules at the pinned tag, and nothing else: Script tests run it
    on every pull request, so a Renovate bump to a tag whose rules.md is gone, or one the site
    cannot render, fails there rather than in the first Pages run after the merge.
    """
    source = shared_rules_source(SETTINGS)
    with tempfile.TemporaryDirectory() as scratch:
        build_shared_rules(pathlib.Path(scratch), doc_pages(), fetch_shared_rules(source), source)
    return 0


def main(argv: list[str]) -> int:
    if argv[1:] == ["--check-shared-rules"]:
        return check_shared_rules()
    options = {"--videos": None, "--app-videos": None}
    rest = argv[:2]
    pairs = argv[2:]
    while len(pairs) >= 2 and pairs[0] in options:
        options[pairs[0]] = pathlib.Path(pairs[1])
        pairs = pairs[2:]
    if len(rest) != 2 or pairs:
        print(f"usage: {argv[0]} <output-directory> [--videos <directory>]"
              f" [--app-videos <directory>]\n"
              f"       {argv[0]} --check-shared-rules",
              file=sys.stderr)
        return 1
    argv = rest
    videos, app_videos = options["--videos"], options["--app-videos"]

    site = pathlib.Path(argv[1])
    if site.exists():
        shutil.rmtree(site)

    published: list[tuple[str, str]] = [("main", "main")]
    write_files(site / "api" / "main", contract_files(None))

    tags = release_tags()
    for tag in tags:
        write_files(site / "api" / tag, with_version(contract_files(tag), tag.removeprefix("v")))
        published.append((tag, tag))
    latest = latest_release(tags)
    if latest:
        shutil.copytree(site / "api" / latest, site / "api" / "latest")
        published.insert(0, ("latest", f"latest ({latest})"))

    pages = []
    for slug, label in published:
        directory = site / "api" / slug
        render_reference(directory, label)
        pages.append(directory / "index.html")
    vendor_renderer(site, pages)

    build_assets(site)
    pages = doc_pages()
    build_docs(site, pages)
    build_instructions(site, pages)
    source = shared_rules_source(SETTINGS)
    build_shared_rules(site, pages, fetch_shared_rules(source), source)
    build_api_index(site, published)
    build_landing(site, published)
    build_videos(site, videos, app_videos)
    check_links(site)
    print(f"built {site} with API versions: {', '.join(slug for slug, _ in published)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
