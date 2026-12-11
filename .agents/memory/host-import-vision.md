---
name: Host import vision agent
description: How the operator material import reads screenshots and cuts photos; why boxes come from the server.
---
- Pixel boxes come from the server's background-segmentation detector (candidates c1… drawn in magenta on the model copy); the model only picks a candidate. Model-proposed boxes are a fallback and are always snapped with sharp trim.
  **Why:** vision models only approximate coordinates; an earlier colour-variance detector missed flat sky/white walls.
- The model needs a non-entry destination for general accommodation photos ("accommodation" target → form's general photos, max 20); without it, exterior/room photos were dumped onto random untitled stay entries.
- Untitled stay entries must be shown to the model with their category label, otherwise it cannot tell them apart.
- Import stays fill-only; a re-import of the same material legitimately places 0 text items.
- Verify with a real model probe after restarting the API workflow — a stale server silently runs the old prompt.
- PDF/web sources: pdfkit's built-in Helvetica garbles Slovenian č/š/ž in text extraction — synthetic test PDFs must embed Archivo.ttf. Linked legal PDFs (pogoji, zasebnost…) are filtered; otherwise a homepage pulls in its privacy policy as "material".
- Web fetch is operator-initiated: no robots check, any public redirect allowed but every hop re-checked for SSRF. mutool comes from the `mupdf` nix package; its presence in a deployment is unverified until the first publish.

## Import agent chat (»Vprašaj agenta«)
- Rule: gaps and counts are computed server-side (per-entry `manjka` lists + `povzetek` totals); the model only reads them. **Why:** an early version passed raw booleans and the model merged entries ("10 vnosov") and invented counting. **How to apply:** any new "what is missing" dimension goes into the deterministic overview, not the prompt.
- Rule: chat commands that change the form (so far only clearing) are proposals: the model returns a keep list, the server dry-runs the ordinary reset, and only the operator's confirm click calls the existing write endpoint. **Why:** owner chose "commands with confirmation"; the chat must never write by itself. **How to apply:** new chat actions reuse existing guarded endpoints behind an explicit confirm card.

## Listing crawl (subpages)
- Rule: a pasted listing URL is crawled one level deep only when a picture-card link group repeats on a probed subpage check (sidebar/menu groups rejected); one shared budget of 30 subpages per import. **Why:** owner asked the agent to copy every tour (photo + GPX) from tourism listing pages like visitmoravsketoplice.com. **How to apply:** new source kinds share the same budget; never recurse deeper.
- Rule: each described tour becomes a package-created place item whose id equals its recommendation row id; the form row is its only host-visible handle (remove = not created, rename = title). Transfer must not geocode these by name. **Why:** keeps fill-only review semantics without new UI.
- Sites append technical numbering to titles ("Rotunda-8"); the prompt strips it. Full two-listing import ≈ 4 min, ≈ $0.28.
- Rule: event teasers in crawled listing/subpage blocks are site chrome — ignored, not imported or reported, unless the listing's subpages are events. **Why:** owner decision (Dec 2026) after sidebar events polluted a tour import.
- Rule: re-import never duplicates places — fuzzy same-category name match (diacritics, parenthetical translation, '-N' suffix, trailing extra words); existing entry only gains a missing photo/GPX; a name-only rec is upgraded keeping its name; guide-held places are re-checked in the package mutation. **Why:** owner pasted the same listing twice and got short/long duplicates (Dec 2026). The draft package's recommendations also contain guide places (rec id = guide item id) — never upgrade those.
- Existing empty guide places (name-only, e.g. from earlier imports/Creator) must be FILLED by re-import (text if empty, photo, GPX), never skipped — owner reported empty hiking entries (Dec 2026). Package canonicalItems overlay guide explore items, so fuzzy match hits them as items.
