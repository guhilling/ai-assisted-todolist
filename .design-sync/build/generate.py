"""
Writes the Design System artifact's content files under <out>/project/ from the repository's
library build (frontend/dist-ds), its sources and the compiled previews in <out>/previews, and
fails when a pair of colours the system promises no longer has the contrast it needs.

    python3 generate.py <repo> <out> <ref> <now, ISO 8601>

<ref> names what was built, as sync.sh gives it: `<branch>@<short sha>`, with `-dirty` when
frontend/ or .design-sync/ had uncommitted changes.

sync.sh runs it after build.mjs; .design-sync/NOTES.md says what is published and how.
"""
import base64
import json
import re
import sys
from pathlib import Path

# ---------------------------------------------------------------- what the tests pin down

DARK_BLOCK = "@media (prefers-color-scheme:dark){"
LIGHT_DARK = "html{--lightningcss-light:initial;--lightningcss-dark: ;color-scheme:light dark}"
LIGHT_DARK_SYSTEM = DARK_BLOCK + "html{--lightningcss-light: ;--lightningcss-dark:initial}}"


def follow_data_theme(css):
    """
    The built stylesheet with its dark scheme following the page's `data-theme="dark"`, which the
    system's pages set, instead of the operating system's colour scheme.

    Each rule of a `prefers-color-scheme: dark` block is prefixed with `[data-theme=dark]`, and
    lightningcss's light-dark() switch is turned on by the attribute. Raises ValueError when the
    switch is missing or a dark block holds anything but plain rules, so that a change in the build
    fails here rather than leaving part of the stylesheet on the system's scheme.
    """
    if LIGHT_DARK not in css or LIGHT_DARK_SYSTEM not in css:
        raise ValueError("the stylesheet has no light-dark() switch: has the build changed?")
    css = css.replace(LIGHT_DARK, "html{--lightningcss-light:initial;--lightningcss-dark: ;color-scheme:light}")
    css = css.replace(LIGHT_DARK_SYSTEM, "html[data-theme=dark]{--lightningcss-light: ;"
                                         "--lightningcss-dark:initial;color-scheme:dark}")
    parts, i = [], 0
    while (start := css.find(DARK_BLOCK, i)) >= 0:
        parts.append(css[i:start])
        j = start + len(DARK_BLOCK)
        while css[j] != "}":
            opening = css.index("{", j)
            closing = css.index("}", opening)
            selectors = css[j:opening]
            if selectors.startswith("@") or "{" in css[opening + 1:closing]:
                raise ValueError(f"a dark block holds more than plain rules: {css[start:closing + 1]}")
            themed = [f"[data-theme=dark] {s}" for s in re.split(r",(?![^(]*\))", selectors)]
            parts.append(",".join(themed) + css[opening:closing + 1])
            j = closing + 1
        i = j + 1
    css = "".join(parts) + css[i:]
    if "prefers-color-scheme" in css:
        raise ValueError("part of the stylesheet still follows the system's colour scheme")
    return css


def lum(hexv):
    hexv = hexv.lstrip("#")
    if len(hexv) == 3:
        hexv = "".join(c * 2 for c in hexv)
    rgb = [int(hexv[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]


def ratio(a, b):
    la, lb = sorted([lum(a), lum(b)], reverse=True)
    return (la + 0.05) / (lb + 0.05)


def floor_in(floor, theme):
    """A pair's floor in `theme`: one number for both themes, or a number per theme."""
    return floor[theme] if isinstance(floor, dict) else floor


def contrast_failures(values, pairs):
    """Each `<theme>: <fg> on <bg>` whose contrast is under its floor; `values` maps a colour's name
    to its value per theme."""
    return [f"{theme}: {fg} on {bg}" for theme in ("light", "dark") for fg, bg, floor in pairs
            if ratio(values[fg][theme], values[bg][theme]) < floor_in(floor, theme)]


def declaration(text, start):
    """The declaration starting at `start`, through its closing brace's semicolon."""
    depth, i = 0, start
    while i < len(text):
        c = text[i]
        if text.startswith("/*", i):
            i = text.index("*/", i) + 2
            continue
        if text.startswith("//", i):
            i = text.index("\n", i) + 1
            continue
        if c in "{(<":
            depth += 1
        elif c in "})>" and text[i - 1:i + 1] != "=>":
            depth -= 1
        elif c == ";" and depth == 0:
            return text[start:i + 1]
        i += 1
    raise ValueError(text[start:start + 80])


def exported(text, name):
    m = re.search(rf"(?:/\*\*(?:(?!\*/).)*\*/\s*)?export type {name}\b", text, re.S)
    return declaration(text, m.start())


def shared_imports(props, shared_names):
    """
    The line that imports, from the card's `../index`, each of `shared_names` its props use, so a
    card's own `<Name>.d.ts` compiles alone; empty when it uses none. Names in comments don't count.
    """
    code = re.sub(r"/\*.*?\*/|//[^\n]*", "", props, flags=re.S)
    used = sorted(n for n in set(shared_names) if re.search(rf"\b{n}\b", code))
    return f"import type {{ {', '.join(used)} }} from '../index';\n" if used else ""


def react_qualified(props):
    """
    `props` with React's `ReactNode` named through the `React` namespace that the type files import,
    so a prop that takes markup, as `WeekView`'s do (#728), compiles there.
    """
    return re.sub(r"(?<![\w.])ReactNode\b", "React.ReactNode", props)


def main():
    repo, out, ref = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
    front = repo / "frontend"
    dist = front / "dist-ds"
    proj = out / "project"
    NOW = sys.argv[4]

    # The cards' groups and heights, which build.mjs reads too.
    _cards = json.loads((repo / ".design-sync/components.json").read_text())
    COMPONENTS, HEIGHTS = _cards["groups"], _cards["heights"]
    assert set(HEIGHTS) == {n for g in COMPONENTS.values() for n in g}, "components.json: a height per card"
    # Every component the library entry exports gets a card, and nothing else does.
    _exported = set(re.findall(r"export \{ default as (\w+) \} from './components/",
                               (repo / "frontend/src/design-system.ts").read_text()))
    assert _exported == set(HEIGHTS), (
        f"components.json and design-system.ts disagree: only in design-system.ts {_exported - set(HEIGHTS)}, "
        f"only in components.json {set(HEIGHTS) - _exported}")

    # Where each component sits, and what it must not be used without (from .design-sync/NOTES.md and
    # the conventions the design agent was given).
    CONTAINERS = {
        "TaskRow": "It renders an `<li>`: put it inside `<ul className=\"task-list\">`, or use `TaskSection`, "
                   "which does that for you.",
        "UndoToast": "It is `position: fixed`, centred at the bottom of the window: not a flow element, so "
                     "don't place it in a layout.",
        "CompletedSection": "It is a `<details>`, closed by default, with no prop to open it.",
        "TaskEditor": "The app shows it only in its editing row, `<li className=\"task-row task-row--editing\">` "
                      "inside a `.task-list`. Without `attachments` it offers no files at all.",
        "CalendarPanel": "Its colours come from react-day-picker's variables, which the stylesheet sets under "
                         "`.date-field`: wrap it in `.date-field` and `.date-field-popover`, or it wears the "
                         "library's defaults. `DueDateField` already does.",
        "DueDateField": "Its calendar is lazy: a button opens it, and no prop does.",
        "FilePreview": "A modal `<dialog>` over the whole window: render it only while a file is open, and "
                       "unmount it in `onClose`.",
        "AccountMenu": "It sits at the right of `.app-header`; its popover takes the header row as its "
                       "containing block, and on a narrow screen is fixed under it.",
        "AccountDeletion": "`AccountMenu` already holds it; render it alone only inside "
                           "`.account-menu-actions`, with `onAsking` given.",
        "UserAvatar": "It falls back to the initials when the picture fails to load.",
        "SignedOut": "It takes the sign-in providers and the API's base URL as props and fetches nothing.",
        "AttachmentList": "Its images ask for a link through `actions` and show an empty box until one loads.",
    }

    # ---------------------------------------------------------------- tokens.json

    SRC_CSS = (front / "src/App.css").read_text()


    def block(selector_re, text):
        m = re.search(selector_re + r"\s*\{(.*?)\n\s*\}", text, re.S)
        return m.group(1)


    def declarations(body):
        body = re.sub(r"/\*.*?\*/", "", body, flags=re.S)
        return dict(re.findall(r"--([a-z0-9-]+):\s*([^;]+);", body))


    light = declarations(block(r"(?m)^:root", SRC_CSS))
    dark = declarations(block(r"@media \(prefers-color-scheme: dark\) \{\s*:root", SRC_CSS))

    COLOR_USAGE = {
        "bg": "The page behind everything; `text` and `text-muted` read on it.",
        "surface": "Cards and popovers that sit on `bg`: the account dialog, the editor's fields.",
        "surface-raised": "Hovered rows, chips and the row menu; `text` and `danger` read on it.",
        "border": "Hairlines between rows and around popovers; a divider, never a field's edge.",
        "text": "Body copy and task descriptions, on `bg`, `surface` and `surface-raised`.",
        "text-muted": "Due dates, hints, section weekdays and the footer, on `bg` and `surface`.",
        "accent": "The one accent: primary buttons, links, the focus ring and a picked date; also text on "
                  "`bg`.",
        "accent-contrast": "Text and icons on an `accent` fill, such as the primary button's label.",
        "brand": "hilling.it's green, a decoration only: the band along the top of the page. It fails "
                 "contrast on white (2.6:1), so it never carries text or a control.",
        "brand-strong": "The same green where it must be read: text and marks in the brand's hue, on `bg`.",
        "danger": "Overdue dates, errors and the row menu's Delete, on `bg` and `surface-raised`.",
        "importance-low": "The dot of a low-importance task, beside its description.",
        "importance-medium": "The dot of a medium-importance task.",
        "importance-high": "The dot of a high-importance task.",
        "field-edge": "A form field's edge, so it shows where the field is: 3:1 or more on `bg` in both "
                      "themes.",
    }
    SPACE_USAGE = {
        "space-1": "The smallest gap: an icon beside its word, a dot beside a description.",
        "space-2": "Between controls in a row, and inside chips.",
        "space-3": "A row's vertical padding.",
        "space-4": "Card and popover padding, and the page's side gutter on a phone.",
        "space-6": "Between a section's heading and its rows.",
        "space-8": "Between the board's sections.",
        "space-12": "Above the footer.",
        "space-16": "The page's top margin, and where a narrow-screen popover starts below the header.",
    }
    colors = []
    for name, usage in COLOR_USAGE.items():
        value = {"light": light[name].strip().lower(), "dark": dark.get(name, light[name]).strip().lower()}
        colors.append({"name": name, "value": value, "usage": usage})
    assert set(COLOR_USAGE) == {k for k in light if not k.startswith(("space", "font", "radius"))}, light

    # The faces, out of the stylesheet the library build inlined them into.
    built = (dist / "frontend.css").read_text()
    SUBSETS = {"U+102-103": "vietnamese", "U+100-2BA": "latin-ext", "U+??": "latin",
               "U+460-52F": "cyrillic-ext", "U+301,U+400": "cyrillic", "U+1F??": "greek-ext",
               "U+370-377": "greek"}


    def plain_range(r):
        r = re.sub(r"U\+1F\?\?", "U+1F00-1FFF", r)
        return re.sub(r"U\+\?\?", "U+0-FF", r)


    fonts = []
    (proj / "fonts").mkdir(parents=True, exist_ok=True)
    for face in re.findall(r"@font-face\{[^}]*\}", built):
        family = re.search(r"font-family:([^;]+);", face).group(1).strip().strip('"')
        weight = re.search(r"font-weight:([^;]+);", face).group(1).strip()
        data = re.search(r"url\(data:font/woff2;base64,([^)]+)\)", face).group(1)
        urange = re.search(r"unicode-range:([^;}]+)", face).group(1).strip()
        subset = next(v for k, v in SUBSETS.items() if urange.startswith(k))
        file = f"{family.replace(' Variable', '').replace(' ', '')}-{subset}.woff2"
        (proj / "fonts" / file).write_bytes(base64.b64decode(data))
        fonts.append({"family": family, "file": f"fonts/{file}", "weight": weight, "style": "normal",
                      "unicodeRange": plain_range(urange)})
    assert len(fonts) == 13, len(fonts)

    families = {k: light[f"font-{k}"].strip() for k in ("brand", "heading", "text")}
    FONT_SIZES = ["font-display", "font-title", "font-body", "font-small"]
    assert {k for k in light if k.startswith("font-")} == {f"font-{k}" for k in families} | set(FONT_SIZES), light
    # Each style's size is the token App.css gives its class, e.g. `.section-title` uses --font-small.
    size = {k: light[k].strip() for k in FONT_SIZES}
    tokens = {
        "name": "ai-assisted-todolist",
        "version": 1,
        "meta": {"source": "github", "repo": "guhilling/ai-assisted-todolist", "ref": ref,
                 "package": "frontend",
                 "paths": {"tokens": ["frontend/src/App.css"], "fonts": ["frontend/src/index.css"],
                           "docs": [".design-sync/conventions.md"]},
                 "components": {n: f"frontend/src/components/{n}.tsx"
                                for g in COMPONENTS.values() for n in g},
                 "synced": NOW[:10]},
        "color": {"themes": [{"id": "light", "name": "Light"}, {"id": "dark", "name": "Dark"}],
                  "tokens": colors},
        "type": {
            "fonts": fonts,
            "families": families,
            "groups": [
                {"name": "Brand", "family": "brand", "styles": [
                    {"name": "display", "fontSize": size["font-display"], "lineHeight": 1.4, "fontWeight": 700,
                     "sample": "TaskFest", "usage": "The signed-out and paused pages' title "
                     "(`.signed-out-title`): `--font-display` in Quicksand."},
                    {"name": "wordmark", "fontSize": size["font-title"], "lineHeight": 1.4, "fontWeight": 700,
                     "sample": "TaskFest", "usage": "The header's wordmark (`.app-title`): `--font-title` "
                     "in Quicksand."}]},
                {"name": "Headings", "family": "heading", "styles": [
                    {"name": "title", "fontSize": size["font-title"], "lineHeight": 1.4, "fontWeight": 600,
                     "sample": "Taking a break", "usage": "A page's message, such as `.paused-message`."},
                    {"name": "section", "fontSize": size["font-small"], "lineHeight": 1.4, "fontWeight": 600,
                     "sample": "Tomorrow", "usage": "A board section's heading (`.section-title`)."}]},
                {"name": "Text", "family": "text", "styles": [
                    {"name": "body", "fontSize": size["font-body"], "lineHeight": 1.4, "fontWeight": 400,
                     "sample": "Renew the passport", "usage": "Task descriptions and running text: "
                     "`--font-body`."},
                    {"name": "small", "fontSize": size["font-small"], "lineHeight": 1.4, "fontWeight": 400,
                     "sample": "Due Wednesday, 18 March", "usage": "Due dates, hints and the footer: "
                     "`--font-small`."}]},
            ],
        },
        "spacing": {"note": "A strict 4px grid, named by its number of steps; every padding, margin and gap "
                            "comes from it.",
                    "tokens": [{"name": k, "value": light[k].strip(), "usage": u}
                               for k, u in SPACE_USAGE.items()]},
        "radius": {"tokens": [{"name": "radius", "value": light["radius"].strip(),
                               "usage": "Fields, buttons, popovers and the editor. Chips and the "
                                        "importance dots are round (999px), not a token."}]},
    }
    assert all(k in light for k in SPACE_USAGE)
    (proj / "tokens.json").write_text(json.dumps(tokens, indent=2, ensure_ascii=False) + "\n")

    # ---------------------------------------------------------------- contrast check


    PAIRS = [("text", "bg", 4.5), ("text", "surface", 4.5), ("text", "surface-raised", 4.5),
             ("text-muted", "bg", 4.5), ("text-muted", "surface", 4.5),
             ("accent", "bg", 4.5), ("accent-contrast", "accent", 4.5), ("danger", "bg", 4.5),
             # 3.9:1 in dark, accepted for the lighter raised grey (Gunnar, 2026-12-10;
             # doc/decisions/frontend.md).
             ("danger", "surface-raised", {"light": 4.5, "dark": 3.7}), ("brand-strong", "bg", 4.5), ("field-edge", "bg", 3),
             ("accent-contrast", "brand-strong", 3),
             ("importance-low", "bg", 3), ("importance-medium", "bg", 3), ("importance-high", "bg", 3)]
    values = {c["name"]: c["value"] for c in colors}
    for theme in ("light", "dark"):
        for fg, bg, floor in PAIRS:
            r = ratio(values[fg][theme], values[bg][theme])
            least = floor_in(floor, theme)
            print(f"contrast {theme:5} {fg:18} on {bg:15} {r:5.2f} {'ok' if r >= least else 'FAILS ' + str(least)}")
    too_low = contrast_failures(values, PAIRS)
    if too_low:
        sys.exit("contrast too low: " + "; ".join(too_low))

    # ---------------------------------------------------------------- tokens.css

    lines = ["/* ai-assisted-todolist — generated from tokens.json */",
             ':root, [data-theme="light"] {']
    lines += [f"  --{c['name']}: {c['value']['light']};" for c in colors] + ["}", '[data-theme="dark"] {']
    lines += [f"  --{c['name']}: {c['value']['dark']};" for c in colors if c["value"]["dark"] != c["value"]["light"]]
    lines += ["}", ":root {"]
    lines += [f"  --{t['name']}: {t['value']};" for t in tokens["spacing"]["tokens"]]
    lines += [f"  --{t['name']}: {t['value']};" for t in tokens["radius"]["tokens"]]
    lines += [f"  --font-{k}: {v};" for k, v in families.items()]
    # The type scale's sizes, which bundle.css uses as var(--font-small) and the like.
    lines += [f"  --{k}: {light[k].strip()};" for k in FONT_SIZES] + ["}"]
    for group in tokens["type"]["groups"]:
        for s in group["styles"]:
            lines.append(f".{s['name']} {{ font-family: var(--font-{group['family']}); font-size: {s['fontSize']}; "
                         f"line-height: {s['lineHeight']}; font-weight: {s['fontWeight']}; }}")
    for f in fonts:
        lines.append(f"@font-face {{ font-family: \"{f['family']}\"; src: url(\"{f['file']}\") format(\"woff2\"); "
                     f"font-weight: {f['weight']}; font-style: {f['style']}; font-display: swap; "
                     f"unicode-range: {f['unicodeRange']}; }}")
    (proj / "tokens.css").write_text("\n".join(lines) + "\n")

    # ---------------------------------------------------------------- components/bundle.css

    css = re.sub(r"@font-face\{[^}]*\}", "", built)
    token_names = set(COLOR_USAGE) | set(SPACE_USAGE) | {"radius", "font-brand", "font-heading", "font-text",
                                                         *FONT_SIZES}
    dark_root = re.search(r"@media \(prefers-color-scheme:dark\)\{:root\{[^}]*\}\}", css)
    assert dark_root
    css = css.replace(dark_root.group(0), "")
    root = re.search(r"(?<=\}):root\{([^}]*)\}", css)
    kept = [d for d in re.split(r";(?![^(]*\))", root.group(1))
            if d and not (d.startswith("--") and d[2:d.index(":")] in token_names)]
    css = css[:root.start()] + ":root{" + ";".join(kept) + "}" + css[root.end():]
    css = follow_data_theme(css)
    assert "</style" not in css.lower()
    header = (f"/* The board's components' stylesheet, from frontend/src/index.css and App.css at {ref}. The "
              "colour, spacing, radius and font tokens are in tokens.css; the dark scheme follows the "
              "page's data-theme. */\n")
    (proj / "components").mkdir(exist_ok=True)
    (proj / "components/bundle.css").write_text(header + css)

    # ---------------------------------------------------------------- index.d.ts and guides


    wire = (front / "src/generated/types.d.ts").read_text()
    shared = ["/**\n * The board's components, as `window.TodoBoard.<Name>`: documentation, not type-checked.\n"
              " * The wire types come from the backend's published JSON Schemas.\n */",
              "import * as React from 'react';", ""]
    for name in ["LocalDate", "TaskImportance", "TaskState", "TaskResponse", "TaskCreateRequest",
                 "AttachmentResponse", "AuthProviderResponse", "AuthProvidersResponse", "CurrentUserResponse"]:
        shared.append(exported(wire, name))
    shared += ["export type Task = TaskResponse;", "export type TaskInput = TaskCreateRequest;",
               "export type Attachment = AttachmentResponse;", "export type AuthProvider = AuthProviderResponse;",
               "export type CurrentUser = CurrentUserResponse;"]
    for file, names in [("AttachmentList", ["UploadOutcome", "AttachmentActions"]), ("DueTimeField", ["DueTimeValue"]),
                        ("FilePreview", ["PreviewedFile"]), ("TaskEditor", ["TaskEdit"])]:
        text = (dist / f"components/{file}.d.ts").read_text()
        shared += [exported(text, n) for n in names]
    shared += [exported(wire, "RefusalResponse"), "export type AttachmentRefusal = RefusalResponse['refusal'];"]
    shared_names = re.findall(r"export type (\w+)", "\n".join(shared))

    decls, guides = [], {}
    for name in [n for g in COMPONENTS.values() for n in g]:
        text = (dist / f"components/{name}.d.ts").read_text()
        fn = re.search(rf"(/\*\*((?:(?!\*/).)*)\*/\s*)?declare function {name}\(", text, re.S)
        doc = re.sub(r"(?m)^\s*\* ?", "", fn.group(2) or "").strip()
        props_name = f"{name}Props"
        pm = re.search(rf"type {props_name} = ", text)
        if pm:
            props = "export " + declaration(text, pm.start())
        else:
            inline = re.search(rf"declare function {name}\(\{{[^}}]*\}}: Readonly<(\{{.*?\}})>\)", text, re.S)
            props = f"export type {props_name} = {inline.group(1) if inline else '{}'};"
        props = react_qualified(props)
        decls.append(props)
        decls.append(f"export declare const {name}: React.ComponentType<{props_name}>;")
        guides[name] = (doc, props)
    (proj / "components/index.d.ts").write_text("\n\n".join([s for s in shared if s] + decls) + "\n")

    for group, names in COMPONENTS.items():
        for name in names:
            doc, props = guides[name]
            body = [f"# {name}", "", doc, ""]
            if name in CONTAINERS:
                body += ["## Where it goes", "", CONTAINERS[name], ""]
            fetches = ("Download fetches the file through `link`; nothing else is fetched" if name == "FilePreview"
                       else "It fetches nothing")
            body += ["## What it takes", "", "```ts", props, "```", "",
                     f"Mount it as `window.TodoBoard.{name}`. {fetches}: data comes in as props, and what it "
                     "does goes out through the callbacks.", ""]
            (proj / f"components/{name}").mkdir(parents=True, exist_ok=True)
            (proj / f"components/{name}/README.md").write_text("\n".join(body))
            summary = doc.split("\n\n")[0].replace("\n", " ")
            (proj / f"components/{name}/{name}.d.ts").write_text(
                f"import * as React from 'react';\n{shared_imports(props, shared_names)}\n/** {summary} */\n{props}\n\n"
                f"export declare const {name}: React.ComponentType<{name}Props>;\n")
            script = (out / "previews" / f"{name}.js").read_text()
            assert "</script" not in script.lower() and "<!--" not in script
            html = f"""<!-- @dsCard group="{group}" height={HEIGHTS[name]} -->
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{name} — preview</title>
<style>
  body {{ margin: 0; padding: var(--space-4); background: var(--bg); }}
  #root {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: var(--space-4);
    align-items: start; }}
  /* A cell is the containing block of what is fixed inside it, as the toast and the menus are. */
  .ds-cell {{ min-width: 0; transform: translateZ(0); }}
  .ds-cell > h4 {{ margin: 0 0 var(--space-2); font: 600 12px/1.4 var(--font-heading); color: var(--text-muted);
    text-transform: uppercase; letter-spacing: 0.04em; }}
</style>
</head>
<body>
<div id="root"></div>
<script>
{script}
</script>
</body>
</html>
"""
            (proj / f"components/{name}/preview.html").write_text(html)
    print("generated", sum(len(v) for v in COMPONENTS.values()), "components")


if __name__ == "__main__":
    main()
