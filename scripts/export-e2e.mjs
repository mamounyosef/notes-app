// End to end check of export and print in a throwaway Notes: real A4 sheets,
// good page breaks, arranging by hand (drag, resize, undo, hide), PDF, HTML and
// Markdown. No save dialogs, no printer. Run after `npm run build`.
// Output goes to %TEMP%/notes-export-e2e/out.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { startNotes, sleep } from './lib/notes-e2e.mjs'

const T = path.join(os.tmpdir(), 'notes-export-e2e')
const VAULT = path.join(T, 'vault')
const OUT = path.join(T, 'out')
fs.rmSync(T, { recursive: true, force: true })
for (const d of [VAULT, OUT]) fs.mkdirSync(d, { recursive: true })

const fails = []
const check = (ok, what, extra) => {
  console.log(ok ? 'PASS' : 'FAIL', what, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300))
  if (!ok) fails.push(what)
}
const B64 = (s) => Buffer.from(s, 'utf8').toString('base64')
const mermaid = B64('graph LR\n  A[Start] --> B{Choice}\n  B --> C[One]\n  B --> D[Two]')
const gate = B64('<svg viewBox="0 0 400 160" style="width:100%"><rect x="120" y="20" width="120" height="120" fill="none" stroke="currentColor" stroke-width="4"/><text x="10" y="60" font-size="24" fill="currentColor">In 1</text><text x="320" y="90" font-size="24" fill="currentColor">Out</text></svg><button>Hide</button>')
const tall = B64('<svg viewBox="0 0 300 4200" width="600" height="8400"><rect width="300" height="4200" fill="#eee"/><text x="20" y="4100" font-size="14">end</text></svg>')
const long = Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i + 1}: ${'the quick brown fox jumps over the lazy dog and keeps running through the long grass. '.repeat(1 + (i % 4))}</p>`).join('')
const rows = Array.from({ length: 70 }, (_, i) => `<tr><td><p>${i}</p></td><td><p>value ${i * 7}</p></td></tr>`).join('')
const code = Array.from({ length: 120 }, (_, i) => `def f${i}(x):  # line ${i}`).join('\n')
const list = Array.from({ length: 80 }, (_, i) => `<li><p>Item number ${i + 1}</p></li>`).join('')

const PAGE1 = [
  { x: 40, y: 120, w: 520, h: 200, title: 'Math and code', html: `<p>Euler: <span data-latex="e^{i\\pi}+1=0"></span> and a <strong>bold</strong> word in <span style="color: #ffffff">white text</span>.</p><div data-latex="\\int_0^1 x^2\\,dx = \\frac{1}{3}"></div><pre class="code-block" data-language="python"><code class="language-python">def hello(name):\n    return f"hi {name}"</code></pre>` },
  { x: 600, y: 120, w: 420, h: 200, title: 'Side by side', html: '<ul><li><p>First</p></li><li><p>Second</p></li></ul><table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>' },
  { x: 40, y: 400, w: 700, h: 260, title: 'Diagram', html: `<div data-html-embed="" data-kind="mermaid" data-html-src="${mermaid}">HTML Widget</div>` },
  { x: 40, y: 700, w: 900, h: 260, title: 'Gate', html: `<p>Symbol:</p><div data-html-embed="" data-html-src="${gate}">HTML Widget</div><p>After the gate.</p>` },
]
const PAGE2 = [
  { x: 40, y: 100, w: 700, h: 2000, title: 'Long text', html: long },
  { x: 40, y: 2200, w: 700, h: 2000, title: 'Long table', html: `<table><tbody><tr><th><p>No</p></th><th><p>Value</p></th></tr>${rows}</tbody></table>` },
  { x: 40, y: 4300, w: 700, h: 2000, title: 'Long code', html: `<pre class="code-block" data-language="python"><code class="language-python">${code}</code></pre>` },
  { x: 40, y: 6400, w: 700, h: 900, title: 'Long list', html: `<ol>${list}</ol>` },
  { x: 40, y: 7400, w: 700, h: 900, title: 'Wide math', html: `<div data-latex="${'a_1 + b_2 + c_3 + '.repeat(14)}z"></div>` },
  { x: 40, y: 8400, w: 700, h: 900, title: 'Tall figure', html: `<div data-html-embed="" data-html-src="${tall}">HTML Widget</div>` },
  { x: 40, y: 9400, w: 700, h: 300, title: 'Unsafe', html: `<p>before <img src="x" onerror="window.top.__hacked=1"><a href="javascript:window.top.__hacked=1">link</a></p>` },
]

const n = await startNotes({ dir: T, vault: VAULT, port: 9341, width: 1600, height: 1000 })
const S = `__notesDebug.useStore.getState()`
/** An element inside the preview, as window coordinates. */
const spot = (sel, fx = 0.5, fy = 0.5, i = 0) =>
  n.ev(`(() => { const e = __printEngine; const el = e.doc.querySelectorAll(${JSON.stringify(sel)})[${i}]; if (!el) return null; const f = e.frame.getBoundingClientRect(); const r = el.getBoundingClientRect(); return [f.left + r.left + r.width * ${fx}, f.top + r.top + r.height * ${fy}] })()`)
const settled = async () => {
  await sleep(60)
  await n.waitFor(`!__printEngine.busy && __printEngine.sheetEls.length > 0`, 60000)
  await sleep(150)
}
const order = (page) => n.ev(`[...new Set([...__printEngine.doc.querySelectorAll('.pr[data-page="${page}"] .pc')].map((c) => c.querySelector('.pt')?.textContent || c.dataset.cell))]`)
const rowsOf = (page) => n.ev(`[...__printEngine.doc.querySelectorAll('.pr[data-page="${page}"]:not(.cont)')].map((r) => [...r.querySelectorAll('.pc')].map((c) => c.querySelector('.pt')?.textContent))`)
const cellSel = (title) => n.ev(`(() => { const c = [...__printEngine.doc.querySelectorAll('.pc')].find((c) => c.querySelector('.pt')?.textContent === ${JSON.stringify(title)}); return c ? '.pc[data-cell="' + c.dataset.cell + '"]' : null })()`)
const show = async (sel) => {
  await n.ev(`(() => { const el = __printEngine.doc.querySelector(${JSON.stringify(sel)}); const w = __printEngine.frame.contentWindow; w.scrollTo(0, w.scrollY + el.getBoundingClientRect().top - 260) })()`)
  await sleep(150)
}

try {
  const ids = await n.ev(`(async () => {
    const st = () => __notesDebug.useStore.getState()
    const nb = await st().addNode('notebook', null)
    const sec = await st().addNode('section', nb)
    const mk = async (title, cells) => {
      const p = await st().addNode('page', sec)
      await new Promise(r => setTimeout(r, 300))
      st().setPageTitle(title)
      for (const c of cells) {
        st().addCell({ x: c.x, y: c.y })
        const cell = st().page.cells[st().page.cells.length - 1]
        st().updateCell(cell.id, { title: c.title, html: c.html, w: c.w, h: c.h, x: c.x, y: c.y, showTitle: true, autoHeight: false }, true)
      }
      __notesDebug.useStore.setState({ editingCellId: null })
      await st().save()
      return p
    }
    const p1 = await mk('Export test page', ${JSON.stringify(PAGE1)})
    const p2 = await mk('Long page', ${JSON.stringify(PAGE2)})
    const p3 = await mk('Ink page', [{ x: 60, y: 140, w: 400, h: 100, title: 'Notes', html: '<p>Plain notes.</p>' }])
    const pts = []; for (let i = 0; i <= 40; i++) pts.push(80 + i * 8, 420 + Math.sin(i / 4) * 40)
    __notesDebug.useStore.setState({ page: { ...st().page, strokes: [{ color: '#e06c75', size: 3, points: pts }] }, dirty: true })
    await st().save()
    return { p1, p2, p3 }
  })()`)
  await sleep(500)
  const all = JSON.stringify([ids.p1, ids.p2, ids.p3])
  const before = await n.ev(`(async () => JSON.stringify((await (await __notesDebug.exportDoc()).loadItems([${JSON.stringify(ids.p1)}]))[0].cells.map((c) => [c.id, c.x, c.y, c.w, c.h, c.html])))()`)

  /* ---------------- sheets ---------------- */
  await n.ev(`${S}.openExport({ pageIds: ${all} })`)
  check(await n.waitFor(`Boolean(document.querySelector('.ex-modal'))`), 'export dialog opens')
  await settled()
  await sleep(300)
  const pv = await n.ev(`(() => {
    const e = __printEngine, d = e.doc
    const sheets = e.sheetEls
    const s0 = sheets[0]
    const over = []
    sheets.forEach((s, i) => { const b = s.querySelector('.sb').getBoundingClientRect(); s.querySelectorAll('.sb p, .sb li, .sb tr, .sb img, .sb h2, .sb .pf, .sb pre').forEach((x) => { const r = x.getBoundingClientRect(); if (r.height && !x.closest('.slice') && (r.bottom > b.bottom + 6 || r.right > b.right + 4)) over.push([i + 1, x.tagName, Math.round(r.bottom - b.bottom), Math.round(r.right - b.right)]) }) })
    return {
      n: sheets.length, w: s0.offsetWidth, h: s0.offsetHeight,
      katex: d.querySelectorAll('.katex').length,
      hljs: d.querySelectorAll('.hljs-keyword').length,
      figs: [...d.querySelectorAll('.pf img')].map((i) => [i.complete && i.naturalWidth > 0, Math.round(i.offsetWidth), Math.round(i.offsetHeight)]),
      side: [...d.querySelectorAll('.pr')].some((r) => r.children.length > 1),
      toc: [...d.querySelectorAll('.toc a')].map((a) => a.querySelector('.name').textContent + ':' + a.querySelector('.no').textContent),
      white: [...d.querySelectorAll('.ProseMirror [style*="color"]')].map((x) => x.style.color),
      numbers: sheets.map((s) => s.querySelector('.ft').textContent),
      over,
      headers: [...d.querySelectorAll('table')].filter((t) => t.textContent.includes('value')).map((t) => t.rows[0].textContent),
      wraps: [...d.querySelectorAll('td')].filter((x) => /^value /.test(x.textContent) && x.offsetHeight > 50).length,
      tableRows: [...d.querySelectorAll('td')].filter((x) => /^value /.test(x.textContent)).length,
      paras: new Set([...d.querySelectorAll('p')].map((p) => /^Paragraph (\\d+):/.exec(p.textContent)?.[1]).filter(Boolean)).size,
      words: [...d.querySelectorAll('p')].filter((p) => /fox/.test(p.textContent) || p.classList.contains('cont')).map((p) => p.textContent).join(' ').split(/lazy\\s+dog/).length - 1,
      items: [...d.querySelectorAll('ol > li')].filter((l) => /Item number/.test(l.textContent)).length,
      starts: [...d.querySelectorAll('ol')].filter((x) => /Item number/.test(x.textContent)).map((x) => x.start + '|' + x.querySelector('li').textContent),
      codeLines: [...d.querySelectorAll('pre')].map((p) => p.textContent).join('\\n').match(/# line \\d+/g)?.length,
      slices: d.querySelectorAll('.pf.slice').length,
      math: (() => { const m = [...d.querySelectorAll('.ex-math-block')].pop(); const r = [...m.querySelectorAll('.base')].map((b) => b.getBoundingClientRect()); return Math.round(Math.max(...r.map((x) => x.right)) - m.getBoundingClientRect().right) })(),
      hacked: Boolean(window.__hacked),
      on: d.querySelectorAll('[onerror]').length + d.querySelectorAll('a[href^="javascript"]').length,
    }
  })()`)
  check(pv.n > 8, 'several sheets', pv.n)
  check(Math.abs(pv.w - 794) <= 1 && Math.abs(pv.h - 1123) <= 1, 'sheets are A4', [pv.w, pv.h])
  check(pv.katex >= 2 && pv.hljs >= 1, 'math drawn, code colored')
  check(pv.figs.length >= 3 && pv.figs.every((f) => f[0]), 'every figure is drawn', pv.figs)
  check(pv.figs[0][1] / pv.figs[0][2] > 2.3, 'no blank space under a diagram', pv.figs[0])
  check(pv.side, 'side by side cells stay side by side')
  check(pv.toc.length === 3 && /:2$/.test(pv.toc[0]) && pv.toc.every((t) => /:\d+$/.test(t)), 'contents list with sheet numbers', pv.toc)
  check(!pv.white.includes('rgb(255, 255, 255)'), 'white text darkened on light paper')
  check(pv.numbers[2] === `3 / ${pv.n}`, 'page numbers', pv.numbers[2])
  check(!pv.over.length, 'nothing runs off a sheet', pv.over)
  check(pv.headers.length >= 2 && pv.headers.every((h) => h === 'NoValue'), 'table goes on with its header', pv.headers)
  check(pv.tableRows === 70, 'every table row once', pv.tableRows)
  check(pv.wraps === 0, 'table columns keep their width over the sheets', pv.wraps)
  check(pv.paras === 60, 'every paragraph there', pv.paras)
  check(pv.words === Array.from({ length: 60 }, (_, i) => 1 + (i % 4)).reduce((a, b) => a + b, 0), 'no words lost or doubled at the breaks', pv.words)
  check(pv.items === 80 && pv.starts.length >= 2 && pv.starts.every((s) => s.split('|')[0] === /Item number (\d+)/.exec(s)[1]), 'numbered list carries on its numbers', pv.starts)
  check(pv.codeLines === 120, 'every code line once', pv.codeLines)
  check(pv.slices >= 2, 'a very tall figure goes over several sheets', pv.slices)
  check(pv.math <= 2, 'wide formula shrunk to fit', pv.math)
  check(!pv.hacked && pv.on === 0, 'nothing in the notes can run')
  const gateFig = await n.ev(`(() => { const p = [...__printEngine.doc.querySelectorAll('.pf')].find((x) => x.closest('.pc').querySelector('.pt')?.textContent === 'Gate'); return { w: p.firstElementChild.offsetWidth, r: +p.dataset.r } })()`)
  check(gateFig.w < 520 && gateFig.r > 2.2, 'a stretchy symbol is kept to a sensible size, its button left out', gateFig)
  await n.shot(path.join(OUT, 'dialog-document.png'))

  /* ---------------- arranging ---------------- */
  check(JSON.stringify(await rowsOf(ids.p1)) === JSON.stringify([['Math and code', 'Side by side'], ['Diagram'], ['Gate']]), 'rows as on the page', await rowsOf(ids.p1))
  const gateSel = await cellSel('Gate')
  const diagSel = await cellSel('Diagram')
  const mathSel = await cellSel('Math and code')
  const sideSel = await cellSel('Side by side')
  await show(mathSel)
  // Drag the gate above the diagram.
  await n.drag(await spot(`${gateSel} .pt`, 0.3), await spot(diagSel, 0.5, 0.15))
  await settled()
  check(JSON.stringify(await rowsOf(ids.p1)) === JSON.stringify([['Math and code', 'Side by side'], ['Gate'], ['Diagram']]), 'drag moves a cell up', await rowsOf(ids.p1))
  // Put the diagram beside the gate.
  await show(gateSel)
  await n.drag(await spot(`${diagSel} .pt`, 0.3), await spot(gateSel, 0.93, 0.5))
  await settled()
  check(JSON.stringify((await rowsOf(ids.p1))[1]) === JSON.stringify(['Gate', 'Diagram']), 'drag puts cells side by side', await rowsOf(ids.p1))
  await n.shot(path.join(OUT, 'arranged.png'))
  // Width between the two.
  await show(gateSel)
  const gp = await spot(gateSel, 0.5, 0.3)
  await n.click(gp[0], gp[1])
  const w0 = await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel)}).offsetWidth`)
  const edge = await spot('.ui .edge')
  check(Boolean(edge), 'width handle shows')
  await n.drag(edge, [edge[0] - 90, edge[1]])
  await settled()
  const w1 = await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel)}).offsetWidth`)
  check(w1 < w0 - 40, 'dragging the edge changes the widths', [w0, w1])
  // Undo, redo.
  await n.ev(`__printEngine.frame.contentWindow.focus()`)
  await n.key('z', 2)
  await settled()
  const w2 = await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel)}).offsetWidth`)
  check(Math.abs(w2 - w0) < 3, 'Ctrl+Z puts it back', [w0, w2])
  await n.key('y', 2)
  await settled()
  check(Math.abs((await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel)}).offsetWidth`)) - w1) < 3, 'Ctrl+Y does it again')
  await n.ev(`document.querySelector('.ex-modal .tb-btn[title^="Undo"]').click()`)
  await settled()

  // Resize a figure by its corner.
  await show(gateSel)
  const fp = await spot(`${gateSel} .pf img`)
  await n.click(fp[0], fp[1])
  const f0 = await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel + ' .pf img')}).offsetWidth`)
  const corner = await spot('.ui .h.se')
  check(Boolean(corner), 'figure handles show')
  await n.shot(path.join(OUT, 'figure-picked.png'))
  await n.drag(corner, [corner[0] - 70, corner[1] - 30])
  await settled()
  const f1 = await n.ev(`(() => { const i = __printEngine.doc.querySelector(${JSON.stringify(gateSel + ' .pf img')}); return [i.offsetWidth, i.offsetHeight] })()`)
  check(f1[0] < f0 - 30 && Math.abs(f1[0] / f1[1] - gateFig.r) < 0.1, 'dragging a corner resizes the figure, shape kept', [f0, f1])
  // Its bar: center, bigger.
  const press = async (title) => {
    const p = await n.ev(`(() => { const b = [...__printEngine.doc.querySelectorAll('.ui button')].find((x) => x.title.startsWith(${JSON.stringify(title)})); if (!b) return null; const f = __printEngine.frame.getBoundingClientRect(), r = b.getBoundingClientRect(); return [f.left + r.left + r.width / 2, f.top + r.top + r.height / 2] })()`)
    if (!p) return false
    await n.click(p[0], p[1])
    await settled()
    return true
  }
  check(await press('Align center'), 'align button')
  check((await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel + ' .pf')}).style.textAlign`)) === 'center', 'figure centered')
  await press('Bigger (+)')
  check((await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(gateSel + ' .pf img')}).offsetWidth`)) > f1[0], 'bigger button')

  // Cell bar: smaller, new sheet, leave out and back.
  await n.ev(`__printEngine.frame.contentWindow.focus()`)
  await n.key('Escape', 0, 27)
  check(await n.ev(`Boolean(document.querySelector('.ex-modal'))`), 'Esc first lets go of the cell')
  await show(sideSel)
  const sp = await spot(`${sideSel} .pt`, 0.5)
  await n.click(sp[0], sp[1])
  await press('Smaller')
  check((await n.ev(`__printEngine.doc.querySelector(${JSON.stringify(sideSel)}).style.zoom`)) === '0.95', 'cell made smaller')
  const n0 = await n.ev(`__printEngine.sheetEls.length`)
  await press('Leave this cell out')
  check(!(await n.ev(`Boolean(__printEngine.doc.querySelector(${JSON.stringify(sideSel)}))`)), 'cell left out')
  check(await n.waitFor(`document.querySelectorAll('.ex-hidden button').length === 1`), 'listed under left out')
  await n.ev(`document.querySelector('.ex-hidden button').click()`)
  await settled()
  check(await n.ev(`Boolean(__printEngine.doc.querySelector(${JSON.stringify(sideSel)}))`), 'and brought back')
  await show(gateSel)
  const g2 = await spot(`${gateSel} .pt`, 0.2)
  await n.click(g2[0], g2[1])
  await press('Start on a new sheet')
  check((await n.ev(`__printEngine.sheetEls.length`)) === n0 + 1, 'starts on a new sheet')
  await n.shot(path.join(OUT, 'bar.png'))

  // Kept for next time; the notes are untouched.
  await n.ev(`${S}.openExport(null)`)
  await sleep(200)
  await n.ev(`${S}.openExport({ pageIds: ${all} })`)
  await settled()
  check(JSON.stringify((await rowsOf(ids.p1))[1]) === JSON.stringify(['Gate', 'Diagram']), 'the arrangement is remembered')
  const after = await n.ev(`(async () => JSON.stringify((await (await __notesDebug.exportDoc()).loadItems([${JSON.stringify(ids.p1)}]))[0].cells.map((c) => [c.id, c.x, c.y, c.w, c.h, c.html])))()`)
  check(before === after, 'the notes themselves are unchanged')
  await n.ev(`[...document.querySelectorAll('.ex-side .ex-link')].find((b) => b.textContent === 'Reset').click()`)
  await settled()
  check(JSON.stringify(await rowsOf(ids.p1)) === JSON.stringify([['Math and code', 'Side by side'], ['Diagram'], ['Gate']]), 'reset')

  /* ---------------- options ---------------- */
  const mid = await n.ev(`[...document.querySelectorAll('.ex-modal .xc-check, .xc-turn button, .ex-pill button:not(.txt)')].map((b) => { const i = b.querySelector('svg, i').getBoundingClientRect(), r = b.getBoundingClientRect(); return Math.max(Math.abs(i.left + i.right - r.left - r.right), Math.abs(i.top + i.bottom - r.top - r.bottom)) / 2 })`)
  check(mid.length > 6 && mid.every((d) => d <= 0.6), 'icons sit in the middle of their boxes', mid)
  const t = Date.now()
  await n.ev(`document.querySelector('.xc-turn [title="Landscape"]').click()`)
  await settled()
  check(await n.ev(`(() => { const s = __printEngine.sheetEls[0]; return s.offsetWidth > s.offsetHeight })()`), `landscape (${Date.now() - t} ms)`)
  await n.ev(`document.querySelector('.xc-turn [title="Portrait"]').click()`)
  await settled()
  await n.ev(`[...document.querySelectorAll('.xc-card')].find(b => b.textContent === 'As on page').click()`)
  await settled()
  check(await n.ev(`Boolean(__printEngine.doc.querySelector('.pgink polyline'))`), 'page ink in "as on page"')
  await n.shot(path.join(OUT, 'dialog-canvas.png'))
  await n.ev(`[...document.querySelectorAll('.xc-card')].find(b => b.textContent === 'Document').click()`)
  await settled()
  await n.ev(`[...document.querySelectorAll('.ex-pill button')].find(b => b.textContent === 'Overview').click()`)
  await sleep(500)
  await n.shot(path.join(OUT, 'overview.png'))
  // Cells side by side are told apart.
  const bar = () => n.ev(`(() => { const d = __printEngine.doc; const c = d.querySelector('.pcol + .pcol'); const s = d.defaultView.getComputedStyle(c, '::before'); return [s.content, s.width, Math.round(parseFloat(s.height)), Math.round(c.parentElement.offsetHeight)] })()`)
  const b1 = await bar()
  check(b1[0] !== 'none' && b1[2] > 40 && b1[2] >= b1[3] - 6, 'a divider runs the whole height between cells side by side', b1)
  await n.ev(`document.querySelectorAll('.xc-cellpick button')[1].click()`)
  await settled()
  check((await bar())[0] === 'none' && (await n.ev(`__printEngine.doc.querySelectorAll('.pcol.boxed').length`)) > 5, 'boxes instead')
  const overBox = await n.ev(`(() => { const out = []; __printEngine.sheetEls.forEach((s, i) => { const b = s.querySelector('.sb').getBoundingClientRect(); s.querySelectorAll('.pcol').forEach((x) => { const r = x.getBoundingClientRect(); if (r.bottom > b.bottom + 6 && !x.querySelector('.slice')) out.push([i + 1, Math.round(r.bottom - b.bottom)]) }) }); return out })()`)
  check(!overBox.length, 'boxes stay on their sheets', overBox)
  // A box that goes on over the next sheet is open at the cut, and reaches it.
  const open = await n.ev(`(() => { const d = __printEngine.doc; const W = d.defaultView; let cut = 0; const bad = []; __printEngine.sheetEls.forEach((s, i, all) => { const end = s.querySelector('.sb').getBoundingClientRect(); s.querySelectorAll('.pcol.boxed').forEach((c) => { const q = W.getComputedStyle(c); const more = c.classList.contains('more'), cont = c.classList.contains('cont'), gone = c.classList.contains('void'); if (more) { cut++; const gap = end.bottom - c.getBoundingClientRect().bottom; if (gap > 6 || gap < -3) bad.push(['reach', i + 1, gap]); if (!all[i + 1] || !all[i + 1].querySelector('.pcol.boxed.cont')) bad.push(['goes on', i + 1]) } if (!gone && (q.borderBottomStyle === 'none') !== more) bad.push(['bottom', i + 1]); if ((q.borderTopStyle === 'none') !== cont) bad.push(['top', i + 1]); if (cont && i && !all[i - 1].querySelector('.pcol.boxed.more')) bad.push(['came from', i + 1]) }) }); return { cut, bad } })()`)
  check(open.cut > 0 && !open.bad.length, 'a box cut by the end of a sheet stays open there', open)
  await n.ev(`[...document.querySelectorAll('.ex-pill button')].find(b => b.textContent === 'Width').click()`)
  await n.ev(`__printEngine.frame.contentWindow.scrollTo(0, 1330)`)
  await sleep(400)
  await n.shot(path.join(OUT, 'boxes.png'))
  await n.ev(`document.querySelectorAll('.xc-cellpick button')[0].click()`)
  await settled()
  await sleep(300)
  await n.shot(path.join(OUT, 'divider.png'))
  // Leaving a page out, changing the order.
  await n.ev(`document.querySelectorAll('.ex-page-row .xc-check')[2].click()`)
  await settled()
  check((await n.ev(`__printEngine.doc.querySelectorAll('.toc a').length`)) === 2, 'page left out')
  await n.ev(`document.querySelectorAll('.ex-page-row .xc-check')[2].click()`)
  await settled()
  await n.ev(`document.querySelectorAll('.ex-foot .ex-print-wrap .btn')[1].click()`)
  check(await n.waitFor(`Boolean(document.querySelector('.ex-print'))`), 'printer panel opens')
  await sleep(900)
  await n.shot(path.join(OUT, 'printer.png'))

  await n.ev(`document.querySelectorAll('.ex-foot .ex-print-wrap .btn')[0].click()`)
  check(await n.waitFor(`Boolean(document.querySelector('.ex-menu')) && !document.querySelector('.ex-print')`), 'other formats menu opens, the printer panel closes')
  await n.ev(`[...document.querySelectorAll('.ex-pill button')].find(b => b.textContent === 'Width').click()`)
  await n.ev(`__printEngine.frame.contentWindow.scrollTo(0, 1500)`)
  await sleep(400)
  await n.shot(path.join(OUT, 'menu.png'))
  const inside = await n.ev(`(() => { const f = __printEngine.frame.getBoundingClientRect(); return [f.left + 40, f.top + 300] })()`)
  await n.click(inside[0], inside[1])
  check(!(await n.ev(`Boolean(document.querySelector('.ex-menu'))`)), 'a click in the preview closes it')
  const sheetsNow = await n.ev(`__printEngine.sheetEls.length`)
  await n.ev(`document.querySelector('.xc-presets button').click()`)
  await settled()
  check((await n.ev(`__printEngine.sheetEls.length`)) < sheetsNow, 'Save paper takes fewer sheets', [sheetsNow, await n.ev(`__printEngine.sheetEls.length`)])
  await n.ev(`document.querySelectorAll('.xc-presets button')[1].click()`)
  await settled()

  /* ---------------- files ---------------- */
  const pdf = path.join(OUT, 'export.pdf')
  const part = path.join(OUT, 'part.pdf')
  const canvasPdf = path.join(OUT, 'canvas.pdf')
  const r = await n.ev(`(async () => {
    const X = await __notesDebug.exportDoc()
    const items = await X.loadItems(${all})
    const o = { ...X.DEFAULT_EXPORT }
    const t0 = performance.now()
    const html = await __printEngine.fileHtml({ title: 'Export test' })
    const a = await window.notes.exporter.pdf(html, o.paper, ${JSON.stringify(pdf)})
    const ms = Math.round(performance.now() - t0)
    const p = await window.notes.exporter.pdf(await __printEngine.fileHtml({ title: 'Part', only: new Set([2, 3]) }), o.paper, ${JSON.stringify(part)})
    const b = await window.notes.exporter.pdf(await X.buildHtml(items, { ...o, layout: 'canvas', fitSheet: true, paper: { ...o.paper, landscape: true } }), { ...o.paper, landscape: true }, ${JSON.stringify(canvasPdf)})
    const alone = await X.buildHtml(items, o, { title: 'Alone', standalone: true })
    await window.notes.exporter.writeText(${JSON.stringify(path.join(OUT, 'export.html'))}, alone)
    const md = X.buildMarkdown(items, { ...o, files: 'separate', frontMatter: true }, 'Export test')
    const some = await X.loadItems([${JSON.stringify(ids.p1)}], [items[0].cells[0].id])
    return { a, p, b, ms, sheets: __printEngine.sheetEls.length, md: md.files.map((f) => [f.name, f.text.slice(0, 2500)]), drawings: md.drawings.length, partial: X.buildMarkdown(some, o, 'x').files[0].text, blobs: (html.match(/blob:/g) || []).length, scripts: (html.match(/<script|<iframe/g) || []).length, fontsIn: (alone.match(/data:font\\/woff2/g) || []).length, aloneLinks: (alone.match(/url\\("(file|https?):/g) || []).length }
  })()`)
  const pages = (f) => (fs.readFileSync(f, 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  check(r.a.ok && pages(pdf) === r.sheets, `PDF has one page per sheet (${r.ms} ms)`, [pages(pdf), r.sheets])
  check(/MediaBox\s*\[0 0 59[45](\.\d+)? 84[12](\.\d+)?\]/.test(fs.readFileSync(pdf, 'latin1')), 'PDF pages are A4')
  check(/KaTeX/.test(fs.readFileSync(pdf, 'latin1')), 'math fonts are in the PDF')
  check(r.p.ok && pages(part) === 2, 'only the sheets asked for', pages(part))
  check(r.b.ok && pages(canvasPdf) === 4, 'one sheet per page in the fitted layout (and the contents)', pages(canvasPdf))
  check(r.blobs === 0 && r.scripts === 0, 'the file has no links into the app and runs nothing', [r.blobs, r.scripts])
  check(r.fontsIn > 5 && r.aloneLinks === 0, 'HTML stands alone', [r.fontsIn, r.aloneLinks])
  const md1 = r.md[0][1]
  check(r.md.length === 3 && md1.startsWith('---\ntitle:') && md1.includes('$e^{i\\pi}+1=0$') && md1.includes('```python') && md1.includes('```mermaid'), 'Markdown per page')
  check(r.drawings >= 1, 'page ink saved as a drawing')
  check((r.partial.match(/^## /gm) || []).length === 1, 'selected cells only')

  /* ---------------- layers over the title bar ---------------- */
  check((await n.ev(`getComputedStyle(document.querySelector('.overlay')).webkitAppRegion || getComputedStyle(document.querySelector('.overlay')).getPropertyValue('-webkit-app-region')`)) === 'no-drag', 'clicks over the title bar are not window drags')
  const bad = n.errors.filter((e) => !/sandboxed|Blocked script execution/.test(e))
  check(!bad.length, 'no errors in the console', bad.slice(0, 4))
} catch (e) {
  console.error(e)
  fails.push(String(e))
} finally {
  n.stop()
  console.log(fails.length ? `\n${fails.length} FAILED\n${fails.join('\n')}` : '\nALL PASSED')
  process.exit(fails.length ? 1 : 0)
}
