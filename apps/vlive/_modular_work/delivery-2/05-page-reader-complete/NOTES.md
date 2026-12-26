# Item 5: Things that aren't on the page's list

## Opinion

Delivery 1 already has the planner and prompt consumer (`tasks/job/map/` and `tasks/job/tell.mjs`).
However, the Chrome tab scripts (`page_reader.js` and `page_user.js`) never fed them the needed page facts:

1. `page_reader.js` clipped every paragraph at 160 characters (`MOST_NAME = 160`) and dropped the rest. Because of that, `tell` could never read a whole paragraph.
2. `page_reader.js` emitted zero `table`, `board`, `cell`, `inCard`, or `drawing` controls. Spreadsheet cells, card lists, and `<canvas>` or `<svg>` drawings stayed unreachable.
3. `page_user.js` rejected coordinate clicks (`{ do: 'click', x, y }`). It also could not double-click editable cells or list nearby dropdown options on a typo.
4. Three extension bugs sat beside the reader. First, `Website.open()` missed `windowId` and `tabs.onRemoved`, and `close()` lacked `.catch()` on `setBadgeText` (`OPINION.md` Bug #3). Second, `JobScreen.look()` leaked off-heap GPU `ImageBitmap` objects. Third, `withMarks()` ran up to 560 synchronous `getImageData` GPU readbacks per screenshot.

`5-test-jobs/reader-for-now/tab/page_reader.js` solved tables, cards, and SVG drawings.
However, it scanned `document.querySelectorAll('*')` twice per step and skipped `<canvas>` pixel changes.
We bring those capabilities into the extension's classic scripts with bounded selectors and per-scan WeakMap caches.
We also add a declarative role/state reader table, single-readback Set-of-Marks, and shared MV3 tab cleanup.

## Switch names & defaults

Both switches live in `apps/vlive/web/tasks/job/task.mjs`:

- `fixes.fullText`: `true` by default. Populates `full` (up to 4,000 chars) on long text items without changing any model prompt.
- `fixes.richReader`: `false` by default (also enabled whenever `fixes.map` is `true`). Exposes tables, cells, cards (`inCard`), and `<canvas>` or `<svg>` drawings. It stays off by default until tested on the live model because it changes the page list.

## What we tried first, what failed, and what we changed

- **What we tried first (v1):**
  We ported `gridsOn()`, `cardsIn()`, `drawingsOn()`, and `shapesOf()` from `reader-for-now`.
  We also preserved `full` text, upgraded `page_user.js`, and cached `rectOf`, `styleOf`, and `wordsOf` in persistent WeakMaps.
- **What failed (what went wrong):**
  1. Persistent `wordsOf` caching across `look()` calls returned stale pre-edit text when `saysIn(n)` checked an edited table cell.
  2. Calling `getImageData` on a cross-origin `<canvas>` threw `SecurityError`. Meanwhile, `withMarks()` still called `context.getImageData` up to seven times per control (350–560 GPU flushes per frame).
  3. In v2, duplicating Item 13's `JobScreen` `fixes` plumbing in `main.mjs` and `session.mjs` caused patch collisions. Also, `Website.open()` still lacked `windowId` and `tabs.onRemoved`, and `JobScreen` never closed old `ImageBitmap` instances.
- **What we changed (v3):**
  1. Scoped all four DOM WeakMap caches inside `beginScan() ... finally { endScan(); }`. We also unified ARIA, SVG, and state extraction into `ROLE_AND_STATE_READERS`.
  2. Wrapped `<canvas>` pixel hashing in `try / catch`. We replaced per-box `getImageData` in `withMarks()` with one full-canvas readback scored in memory, and skipped red marks on `cell` controls.
  3. Extracted `lib/mv3_tab.mjs` shared by `ChromeTab` and `Website` to fix `OPINION.md` Bug #3 (`windowId` init, `tabs.onRemoved`, safe `setBadgeText`). We added `ImageBitmap.close()` in `JobScreen.look()` and `detach()`, and left `JobScreen` `fixes` plumbing solely to Item 13.

## Automated test results

- New test file `tests/apps/vlive_web_reader_complete.mjs`: **11 of 11** pass.
- Covers classic-script `vm.Script` validity, `fullText` paragraph read-back via `inFull()`, table cell resolution, and double-click cell editing.
- Also covers repeating card attribution (`inCard` + `of`), dropdown nearest-option hints, `<canvas>`/`<svg>` coordinate clicks, tainted-canvas safety, and `form.children` shadowing.
- Finally covers `ImageBitmap.close()` leak prevention, `Website` Bug #3 lifecycle, single-readback `withMarks()` (1 `getImageData` call for 50 controls), and a 2,000-element scale benchmark.
- Full quick suite (`4-check/quick-tests.sh`): **889 of 889** pass (+11 new tests over Delivery 1, 0 failures).

## Live-model status

Not tried with the model. Verified with Node DOM-mock unit tests, golden-request checks, and real Chromium extension tests.
Smallest live-model test: run the table, card, long-paragraph, and drawing jobs in `5-test-jobs` on Qwen3-Omni with `fullText: true, richReader: true, map: true` vs baseline.
