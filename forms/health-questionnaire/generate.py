#!/usr/bin/env python3
"""Build the printable Aestelle Beauty Studio health questionnaire.

Renders `schema.json` (exported verbatim from the studio site's
forms-schema.js) into a US Letter, print-ready HTML page, then prints that
page to PDF with headless Chromium.

    python3 generate.py

Outputs health-questionnaire.html and health-questionnaire.pdf next to this
file. Brand fonts (Cardo, Didact Gothic) are downloaded into fonts/ on first
run and embedded in the HTML as data URIs so the PDF is self-contained.
"""

import base64
import html
import json
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
FONT_DIR = HERE / "fonts"

FONTS = {
    "cardo-regular.ttf": "https://fonts.gstatic.com/s/cardo/v21/wlp_gwjKBV1pqiv_.ttf",
    "cardo-bold.ttf": "https://fonts.gstatic.com/s/cardo/v21/wlpygwjKBV1pqhND-aQR.ttf",
    "cardo-italic.ttf": "https://fonts.gstatic.com/s/cardo/v21/wlpxgwjKBV1pqhv93IQ.ttf",
    "didact.ttf": "https://fonts.gstatic.com/s/didactgothic/v21/ahcfv8qz1zt6hCC5G4F_P4ASpUw.ttf",
}

PAGINATOR_JS = r"""
/* Distribute the linear flow across fixed-height Letter sheets.
   Blocks are moved whole, so a question never splits across a page break. */
(function () {
  var flow = document.getElementById('flow');
  var blocks = Array.prototype.slice.call(flow.children);
  var sheets = [];
  var sheet, body, section = null;

  function newSheet() {
    sheet = document.createElement('div');
    sheet.className = 'sheet';
    body = document.createElement('div');
    body.className = 'sheet-body';
    sheet.appendChild(body);
    document.body.appendChild(sheet);
    sheets.push(sheet);
    if (sheets.length > 1) {
      body.insertAdjacentHTML('beforeend',
        '<div class="contbar"><span>New client health questionnaire</span>' +
        '<span>Client name</span><span class="rule"></span></div>');
      // Carry the current section heading onto the new sheet.
      if (section) {
        body.insertAdjacentHTML('beforeend',
          '<div class="blk sechead cont" data-sec="' + section.num + '"><h2><span class="num">' +
          section.num + '</span>' + section.title +
          '<span class="ctd">continued</span></h2></div>');
      }
    }
    return sheet;
  }

  // scrollHeight bottoms out at clientHeight, so measure the last block's
  // bottom edge against the bottom of the sheet body instead.
  function overflows() {
    var last = body.lastElementChild;
    if (!last) return false;
    return last.getBoundingClientRect().bottom >
           body.getBoundingClientRect().top + body.clientHeight;
  }

  newSheet();
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    var isHead = b.classList.contains('sechead');
    body.appendChild(b);
    if (overflows()) {
      body.removeChild(b);
      // A heading stranded at the foot of a sheet travels with its section.
      var carried = null, last = body.lastElementChild;
      if (!isHead && last && last.classList.contains('sechead')) {
        carried = last;
        body.removeChild(last);
      }
      newSheet();
      if (isHead || carried) {
        var dup = body.querySelector('.sechead.cont');
        if (dup) body.removeChild(dup);  // the real heading follows
      }
      if (carried) body.appendChild(carried);
      body.appendChild(b);
    }
    if (isHead) section = { num: b.dataset.sec, title: b.dataset.title };
  }
  flow.parentNode.removeChild(flow);

  // Footers, once the page count is known.
  sheets.forEach(function (s, i) {
    var f = document.createElement('div');
    f.className = 'sheet-foot';
    f.innerHTML =
      '<span><span class="st">Aestelle Beauty Studio</span> &nbsp;·&nbsp; Your health ' +
      'information is used only to provide safe treatment and is stored securely. ' +
      'It is never shared.</span>' +
      '<span>Page ' + (i + 1) + ' of ' + sheets.length + '</span>';
    s.appendChild(f);
  });
  document.documentElement.setAttribute('data-paginated', sheets.length);
})();
"""

CHROME_CANDIDATES = [
    "/opt/pw-browsers/chromium",
    "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
    shutil.which("chromium") or "",
    shutil.which("chromium-browser") or "",
    shutil.which("google-chrome") or "",
]

# Questions whose wording makes them a follow-up to the question above.
CONDITIONAL_PREFIXES = ("If yes",)

# Checkbox groups whose option labels are too long for three columns.
TWO_COLUMN_KEYS: set = set()

# Extra writing room for open questions where clients tend to write a lot.
TALL_KEYS = {"allergies", "skin_concerns", "home_products", "diagnostic"}


def fetch_fonts():
    FONT_DIR.mkdir(exist_ok=True)
    for name, url in FONTS.items():
        dest = FONT_DIR / name
        if dest.exists():
            continue
        print(f"downloading {name}", file=sys.stderr)
        with urllib.request.urlopen(url) as r:
            dest.write_bytes(r.read())


def data_uri(path: Path, mime: str) -> str:
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


def esc(s: str) -> str:
    return html.escape(s, quote=False)


def box(label: str = "", cls: str = "") -> str:
    """A tick box followed by its caption."""
    cap = f'<span class="cap">{esc(label)}</span>' if label else ""
    return f'<span class="opt {cls}"><span class="box"></span>{cap}</span>'


def rule(cls: str = "") -> str:
    return f'<span class="rule {cls}"></span>'


def req(q) -> str:
    return '<span class="req">*</span>' if q.get("required") else ""


def render_question(q) -> str:
    key, label, qtype = q["key"], q["label"], q["type"]
    cond = " cond" if label.startswith(CONDITIONAL_PREFIXES) else ""

    if qtype in ("text", "date"):
        hint = ' <span class="hint">dd / mm / yyyy</span>' if qtype == "date" else ""
        if q.get("long") or key in TALL_KEYS:
            lines = 3 if q.get("long") else 2
            body = "".join(f'<span class="wline"></span>' for _ in range(lines))
            return (
                f'<div class="q block{cond}"><div class="lbl">{esc(label)}{req(q)}</div>'
                f'<div class="lines">{body}</div></div>'
            )
        return (
            f'<div class="q inline{cond}"><span class="lbl">{esc(label)}{req(q)}{hint}</span>'
            f'{rule()}</div>'
        )

    if qtype == "yesno":
        return (
            f'<div class="q yesno{cond}"><span class="lbl">{esc(label)}{req(q)}</span>'
            f'<span class="dots"></span><span class="choices">{box("Yes")}{box("No")}</span></div>'
        )

    if qtype == "radio":
        opts = "".join(box(o) for o in q.get("options", []))
        other = f'{box("Other", "tight")}{rule("short")}' if q.get("other") else ""
        return (
            f'<div class="q radio{cond}"><span class="lbl">{esc(label)}{req(q)}</span>'
            f'<span class="choices wrap">{opts}{other}</span></div>'
        )

    if qtype == "checkbox":
        cols = "two" if key in TWO_COLUMN_KEYS else "three"
        opts = "".join(f'<span class="item">{box(o)}</span>' for o in q.get("options", []))
        other = (
            f'<div class="otherline"><span class="opt">{box()}<span class="cap">Other</span></span>{rule()}</div>'
            if q.get("other") else ""
        )
        return (
            f'<div class="q group{cond}"><div class="lbl">{esc(label)}{req(q)}</div>'
            f'<div class="grid {cols}">{opts}</div>{other}</div>'
        )

    raise ValueError(f"unhandled question type: {qtype}")


def render_section(index: int, section) -> str:
    """Section header + questions as flat sibling blocks.

    The paginator moves whole blocks between sheets, so nothing here may wrap
    the questions in a container — that would make the section unbreakable.
    """
    num, title = f"{index:02d}", esc(section["title"])
    head = (
        f'<div class="blk sechead" data-sec="{num}" data-title="{title}">'
        f'<h2><span class="num">{num}</span>{title}</h2></div>'
    )
    qs = "".join(
        f'<div class="blk" data-sec="{num}">{render_question(q)}</div>'
        for q in section["questions"]
    )
    return head + qs


def build_html(schema, logo_uri, font_uris) -> str:
    sections = "".join(
        render_section(i, s) for i, s in enumerate(schema["sections"], start=1)
    )

    faces = "\n".join(
        f"""@font-face {{ font-family: '{fam}'; font-style: {style}; font-weight: {weight};
  src: url({font_uris[f]}) format('truetype'); font-display: block; }}"""
        for f, fam, style, weight in [
            ("cardo-regular.ttf", "Cardo", "normal", 400),
            ("cardo-bold.ttf", "Cardo", "normal", 700),
            ("cardo-italic.ttf", "Cardo", "italic", 400),
            ("didact.ttf", "Didact Gothic", "normal", 400),
        ]
    )

    declaration = esc(schema["declaration"])

    paginator = PAGINATOR_JS
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Aestelle Beauty Studio — New client health questionnaire</title>
<style>
{faces}

:root {{
  --ink: #000;
  --muted: #666;
  --line: #d9d9d9;
  --rule: #9a9a9a;
  --red: #ff3131;
  --soft: #fde2e2;
}}

/* Sheets carry their own margins so the PDF paginates identically no matter
   what margins a printer dialog suggests. */
@page {{ size: Letter; margin: 0; }}

* {{ box-sizing: border-box; margin: 0; padding: 0; }}

html {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}

body {{
  font-family: 'Didact Gothic', 'Segoe UI', sans-serif;
  color: var(--ink);
  font-size: 8.7pt;
  line-height: 1.35;
  background: #fff;
}}

.sheet {{
  width: 8.5in; height: 11in; padding: 0.5in 0.55in 0.45in;
  position: relative; overflow: hidden; break-after: page; background: #fff;
}}
.sheet:last-of-type {{ break-after: auto; }}
/* Fixed height is what the paginator measures against. */
.sheet-body {{ height: 9.62in; position: relative; overflow: hidden; }}

.sheet-foot {{
  position: absolute; left: 0.55in; right: 0.55in; bottom: 0.34in;
  display: flex; justify-content: space-between; align-items: baseline;
  padding-top: 4pt; border-top: 0.5pt solid var(--line);
  font-size: 7.2pt; color: var(--muted); letter-spacing: 0.3pt;
}}
.sheet-foot .st {{ font-family: 'Cardo', Georgia, serif; font-style: italic; color: #444; }}

/* Continuation strip on every sheet after the first. */
.contbar {{
  display: flex; align-items: baseline; gap: 8pt; margin-bottom: 11pt;
  font-size: 7.4pt; color: var(--muted); text-transform: uppercase; letter-spacing: 0.7pt;
}}
.contbar .rule {{ height: 8pt; }}
.contbar .pg {{ flex: none; letter-spacing: 0.5pt; }}

.sechead.cont h2 .ctd {{
  font-family: 'Cardo', Georgia, serif; font-style: italic; font-weight: 400;
  font-size: 9pt; color: var(--muted); margin-left: 6pt; letter-spacing: 0;
}}

/* ---------- masthead (first page only) ---------- */
.mast {{ text-align: center; padding-bottom: 9pt; border-bottom: 1.6pt solid var(--red); }}
.mast img {{ width: 158pt; height: auto; display: block; margin: 0 auto 5pt; }}
.mast h1 {{
  font-family: 'Cardo', Georgia, serif; font-weight: 400; font-size: 19pt;
  letter-spacing: 0.4pt; line-height: 1.1;
}}
.mast .sub {{
  font-family: 'Cardo', Georgia, serif; font-style: italic; color: var(--red);
  font-size: 9.6pt; margin-top: 2pt;
}}

.intro {{
  display: flex; gap: 14pt; align-items: flex-start;
  margin: 8pt 0 11pt; padding-bottom: 8pt; border-bottom: 0.5pt solid var(--line);
}}
.intro p {{ flex: 1; color: #333; font-size: 8.6pt; }}
.intro .datefield {{ width: 148pt; flex: none; }}
.intro .datefield .lbl {{ font-size: 7.6pt; color: var(--muted); text-transform: uppercase; letter-spacing: 0.6pt; }}
.intro .datefield .wline {{ margin-top: 9pt; }}

/* ---------- sections ---------- */
.sechead {{ margin: 11pt 0 5pt; }}
.sechead:first-child {{ margin-top: 0; }}
h2 {{
  font-family: 'Cardo', Georgia, serif; font-size: 11.6pt; font-weight: 700;
  letter-spacing: 0.3pt; padding: 3pt 0 3.5pt;
  border-top: 1pt solid var(--ink); border-bottom: 0.5pt solid var(--line);
  break-after: avoid; break-inside: avoid;
}}
h2 .num {{
  font-family: 'Didact Gothic', sans-serif; font-size: 8pt; color: var(--red);
  letter-spacing: 1pt; margin-right: 7pt; vertical-align: 1.2pt;
}}

/* ---------- questions ---------- */
.q {{ margin-bottom: 6.5pt; break-inside: avoid; }}
.q.cond {{ margin-left: 11pt; padding-left: 8pt; border-left: 1.5pt solid var(--soft); }}
.lbl {{ color: var(--ink); }}
.req {{ color: var(--red); margin-left: 2pt; }}
.hint {{ color: var(--muted); font-size: 7.4pt; letter-spacing: 0.3pt; }}

.q.inline {{ display: flex; align-items: baseline; gap: 6pt; }}
.q.inline .lbl {{ flex: none; max-width: 62%; }}

.rule {{
  flex: 1; min-width: 40pt; height: 9pt;
  border-bottom: 0.6pt solid var(--rule); display: inline-block;
}}
.rule.short {{ min-width: 58pt; width: 58pt; flex: none; }}

.lines {{ margin-top: 3pt; }}
.wline {{ display: block; height: 15pt; border-bottom: 0.6pt solid var(--rule); }}

.q.yesno {{ display: flex; align-items: baseline; gap: 5pt; }}
.q.yesno .dots {{ flex: 1; border-bottom: 0.6pt dotted var(--line); height: 7pt; }}
.q.yesno .choices {{ flex: none; }}

.q.radio {{ display: flex; align-items: baseline; gap: 8pt; flex-wrap: wrap; }}
.q.radio .lbl {{ flex: none; }}
.choices.wrap {{ display: inline; }}

.opt {{ display: inline-flex; align-items: baseline; margin-right: 11pt; white-space: nowrap; }}
.opt.tight {{ margin-right: 4pt; }}
.box {{
  width: 8pt; height: 8pt; flex: none; margin-right: 4pt;
  border: 0.7pt solid #444; border-radius: 1pt; background: #fff;
  position: relative; top: 0.8pt;
}}
.cap {{ white-space: normal; }}

.q.group .lbl {{ margin-bottom: 3.5pt; }}
.grid {{ display: grid; column-gap: 10pt; row-gap: 3.2pt; }}
.grid.three {{ grid-template-columns: repeat(3, 1fr); }}
.grid.two {{ grid-template-columns: repeat(2, 1fr); }}
.item {{ break-inside: avoid; }}
.item .opt {{ margin-right: 0; white-space: normal; align-items: flex-start; }}
.item .box {{ top: 1.4pt; }}

.otherline {{ display: flex; align-items: baseline; gap: 6pt; margin-top: 4pt; }}
.otherline .opt {{ margin-right: 0; flex: none; }}

/* ---------- declaration ---------- */
.declaration {{ margin-top: 13pt; break-inside: avoid; }}
.declaration .boxed {{
  border: 0.8pt solid var(--ink); border-left: 3pt solid var(--red);
  padding: 9pt 11pt; background: #fcfcfc;
}}
.declaration h3 {{
  font-family: 'Cardo', Georgia, serif; font-size: 11pt; font-weight: 700; margin-bottom: 4pt;
}}
.declaration p {{ font-size: 8.5pt; line-height: 1.45; color: #1a1a1a; }}
.declaration .agree {{ margin-top: 7pt; padding-top: 6pt; border-top: 0.5pt solid var(--line); }}

.signrow {{ display: flex; gap: 16pt; margin-top: 13pt; }}
.signrow .f {{ flex: 1; }}
.signrow .f.sig {{ flex: 1.5; }}
.signrow .f .line {{ height: 26pt; border-bottom: 0.8pt solid var(--ink); }}
.signrow .f .cap2 {{
  margin-top: 3pt; font-size: 7.6pt; color: var(--muted);
  text-transform: uppercase; letter-spacing: 0.7pt;
}}

.studiouse {{
  margin-top: 14pt; border: 0.5pt dashed var(--line); padding: 7pt 9pt;
  break-inside: avoid; color: var(--muted);
}}
.studiouse .h {{
  font-size: 7.4pt; text-transform: uppercase; letter-spacing: 1pt; color: var(--muted);
  margin-bottom: 6pt;
}}
.studiouse .row {{ display: flex; gap: 14pt; }}
.studiouse .row .f {{ flex: 1; }}
.studiouse .row .f .line {{ height: 13pt; border-bottom: 0.5pt solid var(--rule); }}
.studiouse .row .f .cap2 {{ font-size: 7pt; margin-top: 2pt; letter-spacing: 0.5pt; text-transform: uppercase; }}

</style>
</head>
<body>

<!-- Everything below is laid out linearly, then distributed across fixed
     Letter sheets by the paginator at the end of this file. -->
<div id="flow">

<header class="blk mast">
  <img src="{logo_uri}" alt="Aestelle Beauty Studio">
  <h1>New client health questionnaire</h1>
  <div class="sub">Please complete before your first treatment</div>
</header>

<div class="blk intro">
  <p>Your answers help us treat you safely and choose the right settings for your
  skin. Please answer every question as fully as you can, and tell your technician
  about anything that changes before treatment begins. Questions marked
  <span class="req">*</span> are required. Your answers are kept private and are
  seen only by the studio.</p>
  <div class="datefield">
    <div class="lbl">Date completed</div>
    <div class="wline"></div>
  </div>
</div>

{sections}

<div class="blk declaration">
  <div class="boxed">
    <h3>Declaration</h3>
    <p>{declaration}</p>
    <div class="agree">{box("I have read and agree to the declaration above.")}</div>
  </div>

  <div class="signrow">
    <div class="f">
      <div class="line"></div>
      <div class="cap2">Name (please print)</div>
    </div>
    <div class="f sig">
      <div class="line"></div>
      <div class="cap2">Signature</div>
    </div>
    <div class="f">
      <div class="line"></div>
      <div class="cap2">Date</div>
    </div>
  </div>
</div>

<div class="blk studiouse">
  <div class="h">Studio use only</div>
  <div class="row">
    <div class="f"><div class="line"></div><div class="cap2">Reviewed by</div></div>
    <div class="f"><div class="line"></div><div class="cap2">Date</div></div>
    <div class="f" style="flex:2"><div class="line"></div><div class="cap2">Notes / items to review before treating</div></div>
  </div>
</div>

</div><!-- /flow -->

<script>
{paginator}
</script>

</body>
</html>
"""


def find_chrome() -> str:
    for c in CHROME_CANDIDATES:
        if c and Path(c).exists():
            return c
    sys.exit("no Chromium/Chrome binary found for PDF rendering")


def main():
    fetch_fonts()
    schema = json.loads((HERE / "schema.json").read_text())
    font_uris = {n: data_uri(FONT_DIR / n, "font/ttf") for n in FONTS}
    logo_uri = data_uri(HERE / "logo.png", "image/png")

    html_path = HERE / "health-questionnaire.html"
    pdf_path = HERE / "health-questionnaire.pdf"
    html_path.write_text(build_html(schema, logo_uri, font_uris))

    subprocess.run(
        [
            find_chrome(),
            "--headless",
            "--disable-gpu",
            "--no-sandbox",
            "--no-pdf-header-footer",
            "--run-all-compositor-stages-before-draw",
            "--virtual-time-budget=8000",
            f"--print-to-pdf={pdf_path}",
            html_path.as_uri(),
        ],
        check=True,
        capture_output=True,
    )
    print(f"wrote {pdf_path} ({pdf_path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
