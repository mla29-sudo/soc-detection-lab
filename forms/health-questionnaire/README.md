# Printable health questionnaire — Aestelle Beauty Studio

`health-questionnaire.pdf` is the print-ready new-client health questionnaire:
4 pages, US Letter (8.5 × 11 in), portrait, single-sided or double-sided.

The questions are the studio's own 7-section intake form, taken verbatim from
`forms-schema.js` on aestellebeauty.ca and exported to `schema.json`, so the
paper form and the online form at `/forms` ask exactly the same things in the
same order.

## Printing

- Paper: US Letter. Print at **100% / Actual size** — do not use "Fit to page",
  which shrinks the writing lines.
- Margins are baked into the PDF (0.5 in), so set the printer's own margins to
  none/default.
- Colour is only used for the logo, the section numbers and the declaration
  bar; the form is fully legible printed in black and white.

## Regenerating

```
python3 generate.py
```

Rebuilds `health-questionnaire.html` and `health-questionnaire.pdf` from
`schema.json` and `logo.png`. The brand fonts (Cardo, Didact Gothic) are
downloaded into `fonts/` on first run and embedded in the HTML as data URIs,
so the PDF carries its own fonts. Rendering uses headless Chromium.

To change the questions, update `schema.json` — ideally by re-exporting it from
the site so the two forms stay in step:

```
curl -sS https://aestellebeauty.ca/forms-schema.js -o forms-schema.js
node -e "const F=require('./forms-schema.js'); require('fs').writeFileSync('schema.json', JSON.stringify({sections: F.consentSections, declaration: F.declaration}, null, 1))"
```

Layout notes: the page is written as one linear flow and split across fixed
Letter sheets by a small paginator in `generate.py` (`PAGINATOR_JS`). It moves
whole blocks, so a question never straddles a page break, carries the section
heading onto the next sheet marked *continued*, and numbers the footers once
the page count is known.
