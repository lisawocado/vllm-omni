# Item 20: Opt-In Multi-Tab and Cross-Site Navigation (`+multiTab`)

## Opinion

Our verdict is that multi-tab and cross-site navigation must be strictly opt-in and off by default. Keeping `multiTab: false` preserves v0.1 single-tab `activeTab` privacy until the person explicitly enables cross-tab work. When enabled, every tab switch or cross-origin jump must enforce zero-regex URL scheme allowlisting and prompt-injection-proof user-turn authorization.

## Switch and Default

- Switch name: `job.fixes.multiTab` (`+multiTab` in `#fixes-spec`, `localStorage['vlive.fixes']`, or `?fixes=+multiTab`).
- Default value: `false`, so single-tab sessions keep exact v0.1 behavior and zero prompt changes.
- Extension manifest permissions: `optional_permissions: ["tabs"]` and `optional_host_permissions: ["http://*/*", "https://*/*"]`, leaving default install permissions unchanged.

## Iteration: What Was Tried First and What Changed

### V1 (What Was Tried First and What Failed)

Our initial V1 attempt fell short on three counts during design and trace verification:

1. Patching `tasks/job/website.mjs` directly collided with `05`, `14`, and `16` hunks at `--fuzz=0`.
2. Calling `chrome.tabs.create({ active: true })` before closing the active `Website` listener triggered `onActivated` and aborted with `NOT_IN_FRONT`.
3. Allowing raw model URLs without user-turn token matching left an exfiltration path if page text injected a third-party URL.

### V2 (What Changed Next)

We redesigned V2 around a standalone `tasks/job/multi_tab.mjs` wrapper and five zero-regex safety seatbelts:

1. **Zero-conflict `Website` wrapper in `tasks/registry.mjs`**: `createMultiTabWebsite` closes the old `Website` instance before `chrome.tabs.create` or `chrome.tabs.update`, then re-opens on the target tab.
2. **Window-level side-panel continuity**: Enabling `+multiTab` promotes `chrome.sidePanel.setOptions` to the active panel path so tab switches never hide or reload the live voice session.
3. **Strict `new URL()` allowlist (`S2`)**: Only `http:` and `https:` URLs pass, blocking `chrome:`, `chrome-extension:`, `file:`, `javascript:`, `data:`, and cloud metadata hosts with zero regexes.
4. **User-turn intent and anti-exfiltration gate (`S3` and `S4`)**: `authorizeSurfaceStep` checks only user-originated speech or typed text. It asks confirmation on unfamiliar origins, clears per-tab caches, and keeps `isPersonal` and commit guards intact.

## Automated Tests

- `tests/apps/vlive_web_multi_tab.mjs` adds 4 suites covering default-off refusal, URL scheme and metadata blocking, non-web tab skipping, anti-exfiltration confirmation, and multi-tab lifecycle rebinding.
- `4-check/quick-tests.sh` passes **882 / 882** standalone tests on top of Delivery 1 (`878` baseline + `4` new multi-tab suites) with `0` golden request diffs when `multiTab` is off.
- Strict `--fuzz=0` composition passes across all `19 / 19` pairs `(01..19, 20)` and the full `1..20` stack with zero regex violations.

## Live-Model Status and Smallest Deciding Test

- **Not tried with the model yet** on multi-tab Chrome workflows while the dual-GPU `128`-job single-tab Pareto sweeps are running.
- The smallest deciding test is two real spoken Chrome MV3 runs with `?fixes=+multiTab`. First, ask to open a new tab for LA-to-NY flights without dropping the WebSocket. Second, ask to switch tabs to Calendar while skipping `chrome://` tabs and keeping submit confirmation.
