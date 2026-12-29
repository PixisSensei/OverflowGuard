const { before, after, test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')

let browser
before(async () => {
  browser = await chromium.launch({ channel: process.env.OG_BROWSER || undefined })
})
after(async () => { await browser?.close() })

async function fixture(t, markup = '') {
  const page = await browser.newPage()
  t.after(() => page.close())
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    assert.equal(url.origin, 'https://layout.test')
    if (url.pathname === '/stall') return
    if (url.pathname === '/redirect') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><script>history.replaceState(null, "", "/login")</script><body>Login</body>'
    })
    if (url.pathname === '/blocked') return route.fulfill({
      contentType: 'text/html', headers: { 'X-Frame-Options': 'DENY' }, body: '<body>Blocked</body>'
    })
    return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><style>.card{width:200px;overflow:hidden}</style>' + markup
    })
  })
  await page.goto('https://layout.test/')
  await page.addScriptTag({ path: path.join(__dirname, 'overflowguard.js') })
  return page
}

for (const width of [320, 375, 1440]) {
  test('demo shows the hidden defect, fixes and restores it at ' + width, async t => {
    const page = await browser.newPage({ viewport: { width, height: 812 } })
    t.after(() => page.close())
    await page.goto(pathToFileURL(path.resolve(__dirname, 'demo.html')).href)
    const inspect = () => page.evaluate(() => OverflowGuard.inspect())
    const broken = await inspect()
    assert.equal(broken.panelsChecked, 2)
    assert.equal(broken.pageOverflowPx, 0)
    assert.equal(broken.findings.length, 1)
    assert.equal(broken.findings[0].rightPx, 60)
    assert.equal(await page.locator(broken.findings[0].element).getAttribute('id'), 'sample')
    await page.getByRole('button').press('Enter')
    assert.deepEqual((await inspect()).findings, [])
    await page.getByRole('button').click()
    assert.deepEqual(await inspect(), broken)
  })
}

test('matches both selector branches and deduplicates nested roots', async t => {
  const page = await fixture(t, '<div id="main"><div class="card"><p style="width:240px">A</p></div>' +
    '<main><div class="card"><p style="width:240px">B</p></div></main></div>')
  const report = await page.evaluate(() => OverflowGuard.inspect({ root: '#main, main' }))
  assert.equal(report.panelsChecked, 2)
  assert.deepEqual(report.findings.map(f => f.rightPx), [40, 40])
})

test('handles left overflow, tolerance, hidden panels, ignored widgets and duplicate children', async t => {
  const page = await fixture(t, '<div class="card"><div style="width:201px">ok</div>' +
    '<div style="margin-left:-8px"><p>nested</p></div>' +
    '<div data-overflow-ignore><div style="width:900px">carousel</div></div></div>' +
    '<div hidden class="card"><p style="width:300px">hidden</p></div>')
  const result = await page.evaluate(() => OverflowGuard.inspect())
  assert.equal(result.panelsChecked, 1)
  assert.deepEqual(result.findings.map(f => f.leftPx), [8])
  assert.equal(await page.evaluate(() => OverflowGuard.inspect({ tolerance: 0 }).findings.length), 2)
})

test('reports page overflow independently of panel matches', async t => {
  const page = await fixture(t, '<div style="width:150vw">wide</div>')
  const result = await page.evaluate(() => OverflowGuard.inspect())
  assert.ok(result.pageOverflowPx > 0)
  assert.equal(result.panelsChecked, 0)
  assert.deepEqual(result.findings, [])
})

test('scans multiple paths at real frame widths without including URL details in results', async t => {
  const page = await fixture(t, '<style>@media(max-width:500px){p{width:115%}}</style>' +
    '<div class="card"><p id="private-name">private-text</p></div>')
  const reports = await page.evaluate(() => OverflowGuard.scan({
    pages: ['/', '/private-path?example=1'], sizes: [[375, 812], [1440, 900]], settleMs: 0
  }))
  assert.deepEqual(reports.map(r => [r.pageIndex, r.width, r.pageOverflowPx, r.findings.length]),
    [[0, 375, 0, 1], [1, 375, 0, 1], [0, 1440, 0, 0], [1, 1440, 0, 0]])
  assert.doesNotMatch(JSON.stringify(reports), /private/)
  assert.equal(await page.locator('iframe').count(), 0)
})

test('rejects invalid URLs and dimensions before loading a frame', async t => {
  const page = await fixture(t)
  let requests = 0
  page.on('request', () => requests++)
  for (const options of [{ pages: ['/', 'https://elsewhere.test'] }, { pages: ['data:,x'] },
    { sizes: [[0, 500]] }, { timeoutMs: 10, settleMs: 50 }]) {
    await assert.rejects(page.evaluate(opts => OverflowGuard.scan(opts), options), /same-origin|Expected|Require/)
  }
  assert.equal(requests, 0)
})

test('cleans up after timeout, redirection, missing root and measurement errors', async t => {
  const page = await fixture(t)
  for (const [options, expected] of [
    [{ pages: ['/stall'], timeoutMs: 100 }, /timed out/],
    [{ pages: ['/redirect'] }, /redirected/],
    [{ pages: ['/blocked'] }, /blocked|load failed/],
    [{ root: '.absent' }, /matching root/],
    [{ tolerance: -1 }, /tolerance/]
  ]) {
    await assert.rejects(page.evaluate(opts => OverflowGuard.scan({ settleMs: 0, ...opts }), options), expected)
    assert.equal(await page.locator('iframe').count(), 0)
  }
})

test('detects an oversized descendant of a nested wrapper inside a custom panel', async t => {
  const page = await fixture(t, '<section style="width:160px;overflow:clip">' +
    '<div style="width:150px"><div style="width:180px">test</div></div></section>')
  const report = await page.evaluate(() => OverflowGuard.inspect({ panel: 'section' }))
  assert.deepEqual(report.findings.map(f => [f.rightPx, f.overflowX]), [[20, 'clip']])
})

test('refuses to report measurements at the wrong viewport width', async t => {
  const page = await fixture(t, '<style>iframe { width: 900px !important }</style>')
  await assert.rejects(page.evaluate(() => OverflowGuard.scan({ settleMs: 0 })), /size differs/)
  assert.equal(await page.locator('iframe').count(), 0)
})
