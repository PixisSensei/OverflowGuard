// OverflowGuard | MIT | https://github.com/PixisSensei/OverflowGuard
(() => {
  'use strict'

  // Use structural selectors so reports don't include page text, IDs or URLs.
  function selector(node) {
    const path = []
    while (node.parentElement) {
      let n = 1
      for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) n++
      path.unshift(node.localName + ':nth-child(' + n + ')')
      node = node.parentElement
    }
    return [':root', ...path].join(' > ')
  }

  function measure(doc, {
    root = 'body',
    panel = '.card, [data-overflow-panel]',
    ignore = '[data-overflow-ignore]',
    tolerance = 1
  } = {}) {
    if (!Number.isFinite(tolerance) || tolerance < 0) throw new RangeError('Invalid tolerance')
    const win = doc.defaultView
    const roots = [...doc.querySelectorAll(root)]
    if (!roots.length) throw new Error('No matching root')
    const panels = [...doc.querySelectorAll(panel)].filter(box =>
      roots.some(r => r.contains(box)) && !box.closest(ignore))
    const findings = []
    let checked = 0
    for (const box of panels) {
      const bounds = box.getBoundingClientRect()
      if (!bounds.width || !bounds.height) continue
      checked++
      const style = win.getComputedStyle(box)
      const left = bounds.left + parseFloat(style.borderLeftWidth)
      const right = bounds.right - parseFloat(style.borderRightWidth)
      const visited = new Set()
      // Check outer panels too. An intermediate wrapper may itself fit while
      // letting a child extend beyond a clipping grandparent.
      for (const child of box.querySelectorAll('*')) {
        if (visited.has(child.parentElement)) {
          visited.add(child)
          continue
        }
        const css = win.getComputedStyle(child)
        if (child.matches(ignore) || css.display === 'none' || css.position === 'fixed') {
          visited.add(child)
          continue
        }
        if (css.visibility !== 'visible') continue
        const rect = child.getBoundingClientRect()
        if (!rect.width || !rect.height) continue
        const leftPx = Math.max(0, left - rect.left)
        const rightPx = Math.max(0, rect.right - right)
        if (Math.max(leftPx, rightPx) <= tolerance) continue
        findings.push({
          panel: selector(box), element: selector(child),
          leftPx: Math.ceil(leftPx), rightPx: Math.ceil(rightPx),
          overflowX: style.overflowX
        })
        // Avoid reporting every grandchild of an already oversized element.
        visited.add(child)
      }
    }
    const html = doc.documentElement
    return {
      width: win.innerWidth, height: win.innerHeight,
      pageOverflowPx: Math.max(0, html.scrollWidth - html.clientWidth),
      panelsChecked: checked, findings
    }
  }

  function localURL(path) {
    if (typeof path !== 'string' || !path.trim()) throw new TypeError('Expected a page path')
    const url = new URL(path, location.href)
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin ||
        url.username || url.password) throw new Error('Use same-origin HTTP(S) pages')
    return url.href
  }

  async function load(url, width, height, settleMs, timeoutMs, options) {
    const frame = document.createElement('iframe')
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.inert = true
    frame.style.cssText = 'position:fixed;inset:0 auto auto 0;border:0;opacity:0;pointer-events:none;' +
      'max-width:none;max-height:none;width:' + width + 'px;height:' + height + 'px'
    let timer, settle
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Frame timed out')), timeoutMs)
        frame.onerror = () => reject(new Error('Frame load failed'))
        frame.onload = () => {
          clearTimeout(settle)
          settle = setTimeout(resolve, settleMs)
        }
        frame.src = url
        document.body.appendChild(frame)
      })
      const doc = frame.contentDocument
      if (!doc?.body || doc.URL === 'about:blank') throw new Error('Frame unavailable or blocked')
      if (doc.URL !== url) throw new Error('Frame redirected')
      if (frame.contentWindow.innerWidth !== width || frame.contentWindow.innerHeight !== height) {
        throw new Error('Frame size differs from requested viewport')
      }
      return measure(doc, options)
    } finally {
      clearTimeout(timer)
      clearTimeout(settle)
      frame.onload = frame.onerror = null
      frame.remove()
    }
  }

  async function scan({
    pages = [location.href], sizes = [[375, 812], [1440, 900]],
    settleMs = 250, timeoutMs = 10000, ...options
  } = {}) {
    if (!Array.isArray(pages) || !pages.length || !Array.isArray(sizes) || !sizes.length) {
      throw new TypeError('Provide nonempty pages and sizes arrays')
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs > 2147483647 ||
        !Number.isInteger(settleMs) || settleMs < 0 || timeoutMs <= settleMs) {
      throw new RangeError('Require 0 <= settleMs < timeoutMs')
    }
    const urls = Array.from(pages, localURL)
    for (const pair of sizes) {
      if (!Array.isArray(pair) || pair.length !== 2 ||
          ![...pair].every(n => Number.isInteger(n) && n > 0 && n <= 16384)) {
        throw new RangeError('Expected [width, height] in CSS pixels from 1 to 16384')
      }
    }
    const results = []
    for (const [width, height] of sizes) {
      for (const [pageIndex, url] of urls.entries()) {
        const report = await load(url, width, height, settleMs, timeoutMs, options)
        results.push({ pageIndex, ...report })
      }
    }
    return results
  }

  window.OverflowGuard = Object.freeze({ inspect: options => measure(document, options), scan })
})()
