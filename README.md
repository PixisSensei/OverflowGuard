# OverflowGuard

Find rows that extend beyond their cards, even when the page has **zero horizontal scroll**. OverflowGuard measures the rendered boxes and returns the offending element, its panel and the distance past each edge. It runs in the browser with no build step or runtime dependencies.

![A reference card shows the full price. The test card clips it, and OverflowGuard reports 60 pixels of overflow.](demo.png)

## Reproduce the bug

[Download the project](https://github.com/PixisSensei/OverflowGuard/archive/refs/heads/main.zip), extract it and open [demo.html](demo.html) locally. The second row extends **60 px** beyond the card. The document still fits because the card has `overflow: hidden`. Click **Fix the row** to see the finding disappear. No server needed.

## Check the current page

Copy [overflowguard.js](overflowguard.js) into your development site and load it with `<script src="/overflowguard.js"></script>`. Once your layout is ready, run this in the browser console.

```js
const report = OverflowGuard.inspect({ panel: '.card, .pricing-plan' })
console.table(report.findings)
const first = report.findings[0]
if (first) console.log(document.querySelector(first.element))
```

By default, the checker considers `.card` and `[data-overflow-panel]` anywhere under `body`. Mark a deliberately scrolling child, such as a carousel, with `data-overflow-ignore` to skip that subtree.

## Add a regression test with Playwright

Install the tagged source from GitHub with `npm install -D github:PixisSensei/OverflowGuard#v0.1.0` or keep a local copy of the script. In a CommonJS test, resolve its path and inject it into the browser after navigation.

```js
const { test, expect } = require('@playwright/test')

test('checkout totals fit at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('http://localhost:3000/checkout')
  await page.locator('.order-summary').first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.addScriptTag({ path: require.resolve('@pixissensei/overflowguard') })
  const report = await page.evaluate(() =>
    OverflowGuard.inspect({ panel: '.order-summary' }))
  expect(report.panelsChecked).toBeGreaterThan(0)
  expect(report.findings).toEqual([])
})
```

Replace the URL and selector with your own. The panel count prevents a stale selector from silently passing. For a vendored copy, pass its file path directly to `addScriptTag`. Loading the script directly in Node requires a browser environment.

## Scan several layouts from one tab

Use only trusted, read-only HTTP(S) pages. Each URL loads in a real iframe with the current session and runs the page's scripts. Use `inspect()` instead if reloading a page could trigger an action. Avoid calling `scan()` automatically inside pages being scanned.

```js
const reports = await OverflowGuard.scan({
  pages: ['/catalog', '/checkout'],
  sizes: [[375, 812], [768, 1024], [1440, 900]],
  root: '#main, main',
  panel: '.card, [data-overflow-panel]',
  settleMs: 500
})
console.table(reports.map(r => ({
  page: r.pageIndex, width: r.width, checked: r.panelsChecked,
  pageOverflow: r.pageOverflowPx, issues: r.findings.length
})))
```

### Options and results

| Option | Default | Meaning |
| --- | --- | --- |
| `root` | `body` | CSS selector for one or more areas to check. A missing root throws. |
| `panel` | `.card, [data-overflow-panel]` | Boxes whose descendants should fit. |
| `ignore` | `[data-overflow-ignore]` | Subtrees excluded from checks. |
| `tolerance` | `1` | Allow this many CSS pixels past either edge. |
| `pages` | Current URL | Same-origin paths for scan only. |
| `sizes` | 375×812 and 1440×900 | Width and height pairs for scan only. |
| `settleMs` | `250` | Wait after frame load for layout to settle. |
| `timeoutMs` | `10000` | Per-frame timeout including the wait. |

`inspect()` returns `width`, `height`, `pageOverflowPx`, `panelsChecked` and `findings`. Each finding includes structural CSS selectors for `panel` and `element`, rounded-up `leftPx` and `rightPx`, and the panel's computed `overflowX`. Selectors describe the DOM at measurement time. Reports omit page text, IDs and URLs.

`scan()` returns reports in size order, then page order, adding a zero-based `pageIndex`. It loads one frame at a time and removes it on success or error. Cross-origin inputs, blocked frames, changed final URLs, timeouts and incorrect viewport dimensions fail the scan. Use a test runner for response status checks or app-specific readiness signals.

### What to review

- Findings measure horizontal box geometry. An overhanging badge or a scrollable table may be intentional. Check before making a finding a CI failure.
- The checker reports the first overflowing box on each branch per panel. It skips fixed-position subtrees. It cannot detect every clipped text run, pseudo-element, shadow tree or transformed layout.
- Iframe widths exercise CSS breakpoints. Test touch, zoom and device-specific behavior separately.

## Development

Use Node.js 22 or newer. Run `npm ci`, `npx playwright install chromium` and `npm test`. Set `OG_BROWSER=chrome` to use an installed Chrome instead. Tests use synthetic layouts and the bundled demo.

If you find a missed case or false positive, [open an issue](https://github.com/PixisSensei/OverflowGuard/issues/new) with a minimal HTML/CSS example, viewport size and expected result. Please remove private content.

Released under the [MIT license](LICENSE).
