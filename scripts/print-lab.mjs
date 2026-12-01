// Runs the print engine on a COPY of real notes: times it, saves the PDF and
// screenshots of the dialog. The notes folder itself is only read.
// Build first. Usage: node scripts/print-lab.mjs "Embedded Systems" [--vault C:\Notes] [--layout canvas] [--cells box] [--out DIR]
// Open the PDF's pages as pictures with: pdftoppm -r 60 -png out.pdf page
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { startNotes, sleep } from './lib/notes-e2e.mjs'

const args = process.argv.slice(2)
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`)
  return i >= 0 ? args[i + 1] : d
}
const name = args[0]
const from = opt('vault', 'C:\\Notes')
const layout = opt('layout', 'document')
const T = opt('out', path.join(os.tmpdir(), 'notes-print-lab'))
const VAULT = path.join(T, 'vault')
fs.rmSync(T, { recursive: true, force: true })
fs.mkdirSync(VAULT, { recursive: true })
for (const f of ['workspace.json', 'settings.json', 'pages', 'assets']) fs.cpSync(path.join(from, f), path.join(VAULT, f), { recursive: true })

const n = await startNotes({ dir: T, vault: VAULT, port: 9352 })
try {
  await n.ev(`localStorage.setItem('notes:export-options', JSON.stringify({ layout: ${JSON.stringify(layout)}, cells: ${JSON.stringify(opt('cells', 'line'))} }))`)
  const ids = await n.ev(`(async () => {
    const X = await __notesDebug.exportDoc()
    const find = (ns) => { for (const x of ns) { if (x.title === ${JSON.stringify(name)}) return x; const r = find(x.children); if (r) return r } return null }
    const node = find(__notesDebug.useStore.getState().workspace.tree)
    return node ? X.pagesUnder(node) : []
  })()`)
  console.log(ids.length, 'pages')
  for (const round of ['first time', 'again']) {
    const t = Date.now()
    await n.ev(`__notesDebug.useStore.getState().openExport({ pageIds: ${JSON.stringify(ids)} })`)
    await n.waitFor(`Boolean(window.__printEngine && __printEngine.sheetEls.length)`, 60000)
    const t1 = Date.now() - t
    await n.waitFor(`!__printEngine.busy && Boolean(__printEngine.sheetEls.length)`, 180000)
    console.log(`${round}: first sheets ${t1} ms, all laid out ${Date.now() - t} ms, ${await n.ev('__printEngine.sheetEls.length')} sheets, ${await n.ev("__printEngine.view.querySelectorAll('.pf').length")} figures, errors: ${await n.ev("__printEngine.view.querySelectorAll('.pf-error').length")}`)
    if (round === 'first time') {
      await n.ev(`__notesDebug.useStore.getState().openExport(null)`)
      await sleep(400)
    }
  }
  await sleep(700)
  await n.shot(path.join(T, 'dialog.png'))
  // Anything reaching past the written area of its sheet.
  const over = await n.ev(`(() => {
    const out = []
    __printEngine.sheetEls.forEach((s, i) => {
      const b = s.querySelector('.sb').getBoundingClientRect()
      s.querySelectorAll('.sb *').forEach((e) => {
        if (e.closest('.katex') || e.closest('svg') || e.closest('.slice') || e.closest('.win')) return
        const r = e.getBoundingClientRect()
        if (r.height && (r.bottom > b.bottom + 3 || r.right > b.right + 6)) out.push((i + 1) + ' ' + e.tagName + '.' + e.className + ' ' + Math.round(r.bottom - b.bottom) + 'x' + Math.round(r.right - b.right))
      })
    })
    return out
  })()`)
  console.log('outside the sheet:', over.length, over.slice(0, 15))
  const fill = await n.ev(`__printEngine.sheetEls.map((s) => { const b = s.querySelector('.sb').getBoundingClientRect(); let m = b.top; s.querySelectorAll('.sb > *').forEach((e) => { m = Math.max(m, e.getBoundingClientRect().bottom) }); return Math.round(100 * (m - b.top) / b.height) })`)
  console.log('fill %', fill.join(' '))
  const t = Date.now()
  const pdf = path.join(T, 'out.pdf')
  const r = await n.ev(`(async () => { const t = performance.now(); const h = await __printEngine.fileHtml({ title: 'lab' }); const t1 = performance.now() - t; const r = await window.notes.exporter.pdf(h, { pageSize: 'A4', landscape: false }, ${JSON.stringify(pdf)}); return { ...r, html: h.length, t1: Math.round(t1) } })()`)
  console.log('pdf', Date.now() - t, 'ms', JSON.stringify(r), fs.existsSync(pdf) ? `${Math.round(fs.statSync(pdf).size / 1024)} KB` : 'missing')
  const pages = (fs.readFileSync(pdf, 'latin1').match(/\/Type\s*\/Page[^s]/g) || []).length
  console.log('pdf pages', pages)
  if (n.errors.length) console.log('console errors', n.errors.slice(0, 5))
} finally {
  n.stop()
}
