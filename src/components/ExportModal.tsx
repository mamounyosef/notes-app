/**
 * Export / print dialog: pick and order pages (or a few cells), the look and
 * the paper, arrange cells and diagrams on the real sheets, then save a PDF,
 * Markdown or HTML, or print.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useStore, findNode, pathTo } from '../store'
import {
  DEFAULT_EXPORT,
  buildHtml,
  buildMarkdown,
  dirOf,
  exportName,
  exporter,
  fileNameFor,
  joinPath,
  loadItems,
  paperPx,
  safeFileName,
  savedExportOptions,
  saveExportOptions,
  type ExportItem,
  type ExportOptions,
  type PrintHow,
  type PrinterInfo,
} from '../lib/exportDoc'
import { PrintEngine, type Progress } from '../print/engine'
import { EDIT_CSS, PreviewEditor } from '../print/edit'
import { emptyPlan, isEmptyPlan, loadPlan, savePlan, type PagePlan } from '../print/plan'
import { storage } from '../lib/storage'
import { CellPick, ChipIcon, Chips, LayoutCards, PaperPick, Presets, PrinterI, Seg, Slide, ThemePick } from './ExportControls'
import { X, Download, File as FileIcon, Copy, Check, Undo, Redo, ZoomIn, ZoomOut, Grip, Eye, Chevron, CodeI } from './Icons'

/** "1-3, 5, 8-" as sheet numbers; null when empty or not a list. */
function parseRange(text: string, total: number): Set<number> | null {
  const t = text.trim()
  if (!t) return null
  const out = new Set<number>()
  for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part)
    if (!m || (!m[1] && !m[3])) return null
    const a = m[1] ? Number(m[1]) : 1
    const b = m[2] ? (m[3] ? Number(m[3]) : total) : a
    for (let i = Math.min(a, b); i <= Math.min(total, Math.max(a, b)); i++) if (i >= 1) out.add(i)
  }
  return out.size ? out : null
}

const HOW_KEY = 'notes:print-how'
const savedHow = (): PrintHow => {
  try {
    return { copies: 1, duplex: 'simplex', color: true, perPage: 1, ...JSON.parse(localStorage.getItem(HOW_KEY) || '{}') }
  } catch {
    return { copies: 1, duplex: 'simplex', color: true, perPage: 1 }
  }
}

interface Step {
  pageId: string
  before: PagePlan
  after: PagePlan
}

type ZoomMode = 'fit' | 'sheet' | 'all' | number

export default function ExportModal() {
  const req = useStore((s) => s.exportRequest)!
  const tree = useStore((s) => s.workspace.tree)
  const close = () => useStore.getState().openExport(null)

  const [o, setO] = useState<ExportOptions>(savedExportOptions)
  const set = (patch: Partial<ExportOptions>) => setO((cur) => ({ ...cur, ...patch }))
  const setPaper = (patch: Partial<ExportOptions['paper']>) => setO((cur) => ({ ...cur, paper: { ...cur.paper, ...patch } }))
  useEffect(() => saveExportOptions(o), [o])

  /* ---------------- pages ---------------- */

  const [order, setOrder] = useState<string[]>(req.pageIds)
  const [picked, setPicked] = useState<string[]>(req.pageIds)
  const [wholePage, setWholePage] = useState(false)
  const cellIds = req.cellIds?.length && !wholePage ? req.cellIds : undefined
  const ids = useMemo(() => order.filter((id) => picked.includes(id)), [order, picked])

  const cache = useRef(new Map<string, ExportItem>())
  const [items, setItems] = useState<ExportItem[] | null>(null)
  useEffect(() => {
    let cancelled = false
    const key = (id: string) => `${id}|${cellIds?.join(',') || ''}`
    const missing = ids.filter((id) => !cache.current.has(key(id)))
    loadItems(missing, cellIds).then((r) => {
      if (cancelled) return
      r.forEach((it) => cache.current.set(key(it.page.id), it))
      setItems(ids.map((id) => cache.current.get(key(id))).filter((x): x is ExportItem => Boolean(x)))
    })
    return () => {
      cancelled = true
    }
  }, [ids.join(','), cellIds?.join(',')])

  const multi = (items?.length || 0) > 1
  const combinedName = useMemo(() => exportName(items || []), [items])

  /* ---------------- the arrangement ---------------- */

  const [plans, setPlans] = useState<Map<string, PagePlan>>(() => new Map(req.pageIds.map((id) => [id, loadPlan(id)])))
  const plansRef = useRef(plans)
  plansRef.current = plans
  const past = useRef<Step[]>([])
  const future = useRef<Step[]>([])
  const [, bump] = useState(0)

  const putPlan = useCallback((pageId: string, p: PagePlan) => {
    savePlan(pageId, p)
    const next = new Map(plansRef.current).set(pageId, p)
    plansRef.current = next
    setPlans(next)
  }, [])
  const change = useCallback(
    (pageId: string, after: PagePlan) => {
      past.current = [...past.current, { pageId, before: plansRef.current.get(pageId) || emptyPlan(), after }].slice(-200)
      future.current = []
      putPlan(pageId, after)
    },
    [putPlan],
  )
  const undo = useCallback(() => {
    const s = past.current.pop()
    if (!s) return
    future.current.push(s)
    putPlan(s.pageId, s.before)
    bump((n) => n + 1)
  }, [putPlan])
  const redo = useCallback(() => {
    const s = future.current.pop()
    if (!s) return
    past.current.push(s)
    putPlan(s.pageId, s.after)
    bump((n) => n + 1)
  }, [putPlan])

  const arranged = ids.filter((id) => plans.get(id) && !isEmptyPlan(plans.get(id)!))
  const resetPlans = () => arranged.forEach((id) => change(id, emptyPlan()))

  /** Everything left out by hand, to bring back. */
  const hidden = useMemo(() => {
    const out: { pageId: string; id: string; fig: boolean; label: string }[] = []
    for (const it of items || []) {
      const p = plans.get(it.page.id)
      if (!p) continue
      for (const c of it.cells) if (p.cells[c.id]?.hide) out.push({ pageId: it.page.id, id: c.id, fig: false, label: c.title?.trim() || 'Cell without a title' })
      for (const [id, f] of Object.entries(p.figs)) {
        const c = f.hide && it.cells.find((x) => id.startsWith(`${x.id}:`))
        if (c) out.push({ pageId: it.page.id, id, fig: true, label: `Figure in "${c.title?.trim() || 'cell'}"` })
      }
    }
    return out
  }, [items, plans])
  const bringBack = (h: (typeof hidden)[number]) => {
    const p = plansRef.current.get(h.pageId) || emptyPlan()
    if (h.fig) change(h.pageId, { ...p, figs: { ...p.figs, [h.id]: { ...p.figs[h.id], hide: undefined } } })
    else change(h.pageId, { ...p, cells: { ...p.cells, [h.id]: { ...p.cells[h.id], hide: undefined } } })
  }

  /* ---------------- the preview ---------------- */

  const host = useRef<HTMLDivElement>(null)
  const engine = useRef<PrintEngine | null>(null)
  const editor = useRef<PreviewEditor | null>(null)
  const [progress, setProgress] = useState<Progress>({ sheets: 0, done: 0, total: 0, busy: true })
  const [starts, setStarts] = useState<Record<string, number>>({})
  const rendering = useRef<Promise<void>>(Promise.resolve())

  const [mode, setMode] = useState<ZoomMode>('fit')
  const [box, setBox] = useState({ w: 900, h: 700 })
  const px = paperPx(o.paper, o.runningTitle)
  const zoom =
    typeof mode === 'number' ? mode : mode === 'fit' ? Math.min(1.15, (box.w - 64) / px.w) : mode === 'sheet' ? Math.min((box.h - 46) / px.h, (box.w - 64) / px.w) : Math.max(0.16, Math.min(0.4, (box.w - 60 - 22 * 4) / (4 * px.w)))
  const zoomRef = useRef(zoom)
  const [current, setCurrent] = useState(1)

  const zoomBy = useCallback((f: number) => setMode(Math.min(3, Math.max(0.15, zoomRef.current * f))), [])
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})

  useEffect(() => {
    const e = new PrintEngine(host.current!, EDIT_CSS)
    engine.current = e
    ;(window as any).__printEngine = e
    const ed = new PreviewEditor(e, {
      change: (pageId, next) => change(pageId, next),
      undo,
      redo,
      zoomBy,
      key: (ev) => keyRef.current(ev),
    })
    editor.current = ed
    e.onProgress = setProgress
    e.onSheets = () => {
      ed.draw()
      const st: Record<string, number> = {}
      for (const it of e.items) {
        const n = e.sheetOf(it.page.id)
        if (n >= 0) st[it.page.id] = n + 1
      }
      setStarts(st)
    }
    let raf = 0
    const spot = () => {
      raf = 0
      const win = e.frame.contentWindow
      if (!win) return
      const mid = win.scrollY + win.innerHeight * 0.4
      let n = 1
      e.view?.querySelectorAll<HTMLElement>('.sw').forEach((s, i) => {
        if (s.offsetTop <= mid) n = i + 1
      })
      setCurrent(n)
    }
    void e.started.then(() => e.frame.contentWindow?.addEventListener('scroll', () => (raf ||= requestAnimationFrame(spot)), { passive: true }))
    const ro = new ResizeObserver(() => host.current && setBox({ w: host.current.clientWidth, h: host.current.clientHeight }))
    ro.observe(host.current!)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(raf)
      e.destroy()
      engine.current = null
      delete (window as any).__printEngine
    }
  }, [])

  // Zooming keeps the place you look at.
  useEffect(() => {
    const e = engine.current
    if (!e) return
    const win = e.frame.contentWindow
    const was = zoomRef.current
    zoomRef.current = zoom
    if (!e.options || !win) return
    const y = (win.scrollY + win.innerHeight / 2) / was
    e.setZoom(zoom)
    if (was !== zoom) win.scrollTo(0, y * zoom - win.innerHeight / 2)
    editor.current?.draw()
  }, [zoom])

  useEffect(() => {
    const e = engine.current
    if (!e || !items) return
    e.plans = plans
    ;(e as any).zoom = zoomRef.current
    rendering.current = e.render(items, o).catch((err) => setDone({ msg: `Could not lay out the pages: ${String(err?.message || err)}`, error: true }))
  }, [items, o, plans])

  const goSheet = (n: number) => engine.current?.sheetEls[n - 1]?.parentElement?.scrollIntoView({ block: 'start', behavior: 'smooth' })

  /* ---------------- saving ---------------- */

  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<{ msg: string; path?: string; error?: boolean } | null>(null)
  const [range, setRange] = useState('')
  const only = parseRange(range, progress.sheets)
  const badRange = Boolean(range.trim()) && !only
  const count = only ? only.size : progress.sheets

  const run = async (label: string, fn: () => Promise<{ msg: string; path?: string } | null>) => {
    if (!items?.length || busy || badRange) return
    setBusy(label)
    setDone(null)
    try {
      const r = await fn()
      if (r) setDone(r)
    } catch (e: any) {
      setDone({ msg: `Failed: ${String(e?.message || e)}`, error: true })
    } finally {
      setBusy(null)
    }
  }

  /** The sheets as shown, once they are all there. */
  const file = async (extra: { pages?: Set<string>; title?: string; standalone?: boolean } = {}) => {
    await rendering.current
    return engine.current!.fileHtml({
      title: extra.title || combinedName,
      pages: extra.pages,
      only: extra.pages ? undefined : only || undefined,
      inline: extra.standalone && exporter ? (u) => exporter!.inline(u) : undefined,
    })
  }
  const ready = async () => {
    // Options just changed: let their layout start first.
    await new Promise((r) => setTimeout(r, 30))
    await rendering.current
  }

  const savePdf = () =>
    run('Making PDF', async () => {
      if (!exporter) {
        await ready()
        await printInPage(await file())
        return { msg: 'Choose "Save as PDF" in the print dialog' }
      }
      if (multi && o.files === 'separate') {
        const dir = await exporter.pickFolder()
        if (!dir) return null
        await ready()
        for (const it of items!) {
          const html = o.pageBreaks ? await file({ pages: new Set([it.page.id]), title: it.page.title }) : await buildHtml([it], o, { title: it.page.title })
          const r = await exporter.pdf(html, o.paper, joinPath(dir, `${fileNameFor(it, items!)}.pdf`))
          if (!r.ok) throw new Error(r.error)
        }
        return { msg: `Saved ${items!.length} PDFs`, path: dir }
      }
      const out = await exporter.saveDialog(`${safeFileName(combinedName)}.pdf`, 'pdf', 'PDF document')
      if (!out) return null
      await ready()
      const r = await exporter.pdf(await file(), o.paper, out)
      if (!r.ok) throw new Error(r.error)
      return { msg: `PDF saved, ${count} sheet${count === 1 ? '' : 's'}`, path: out }
    })

  const [printOpen, setPrintOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [tipSeen, setTipSeen] = useState(() => Boolean(localStorage.getItem('notes:print-tip')))
  // A click anywhere else closes the small panels (also inside the preview, which is a page of its own).
  const foot = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!printOpen && !moreOpen) return
    const shut = (e: Event) => {
      if (e.target instanceof Node && foot.current?.contains(e.target)) return
      setPrintOpen(false)
      setMoreOpen(false)
    }
    const inner = engine.current?.doc
    window.addEventListener('pointerdown', shut, true)
    inner?.addEventListener('pointerdown', shut, true)
    return () => {
      window.removeEventListener('pointerdown', shut, true)
      inner?.removeEventListener('pointerdown', shut, true)
    }
  }, [printOpen, moreOpen])
  const [printers, setPrinters] = useState<PrinterInfo[] | null>(null)
  const [how, setHow] = useState<PrintHow>(savedHow)
  const putHow = (p: Partial<PrintHow>) =>
    setHow((h) => {
      const n = { ...h, ...p }
      localStorage.setItem(HOW_KEY, JSON.stringify(n))
      return n
    })
  const openPrint = () => {
    if (!exporter) return void print()
    setMoreOpen(false)
    setPrintOpen((v) => !v)
    exporter.printers().then(setPrinters, () => setPrinters([]))
  }
  const printer = printers?.find((p) => p.name === how.printer) || printers?.find((p) => p.isDefault) || printers?.[0]
  const print = (system = false) =>
    run(system ? 'Opening the print dialog' : 'Printing', async () => {
      setPrintOpen(false)
      await ready()
      const html = await file()
      if (!exporter) {
        await printInPage(html)
        return null
      }
      const r = await exporter.print(html, o.paper, system ? undefined : { ...how, printer: printer?.name })
      if (!r.ok && r.error) throw new Error(r.error)
      return r.ok ? { msg: `Sent to ${system ? 'the printer' : printer?.label || 'the printer'}` } : null
    })

  const saveMd = () =>
    run('Writing Markdown', async () => {
      const bundle = buildMarkdown(items!, o, combinedName)
      if (!exporter) {
        for (const f of bundle.files) await storage.exportFile(f.name, f.text)
        return { msg: 'Markdown downloaded (pictures stay as links)' }
      }
      let dir: string
      let first: string
      if (bundle.files.length === 1) {
        const out = await exporter.saveDialog(bundle.files[0].name, 'md', 'Markdown')
        if (!out) return null
        dir = dirOf(out)
        first = out
        await exporter.writeText(out, bundle.files[0].text)
      } else {
        const folder = await exporter.pickFolder()
        if (!folder) return null
        dir = folder
        first = joinPath(dir, bundle.files[0].name)
        for (const f of bundle.files) await exporter.writeText(joinPath(dir, f.name), f.text)
      }
      const assetDir = joinPath(dir, 'assets')
      if (bundle.assets.length) await exporter.copyAssets(bundle.assets, assetDir)
      for (const d of bundle.drawings) await exporter.writeText(joinPath(assetDir, d.name), d.text)
      const extra = bundle.assets.length + bundle.drawings.length
      return {
        msg: `${bundle.files.length === 1 ? 'Markdown saved' : `Saved ${bundle.files.length} Markdown files`}${extra ? `, ${extra} picture${extra === 1 ? '' : 's'} in assets` : ''}`,
        path: bundle.files.length === 1 ? first : dir,
      }
    })

  const saveHtml = () =>
    run('Writing HTML', async () => {
      if (!exporter) {
        await ready()
        await storage.exportFile(`${safeFileName(combinedName)}.html`, await file())
        return { msg: 'HTML downloaded' }
      }
      const out = await exporter.saveDialog(`${safeFileName(combinedName)}.html`, 'html', 'Web page')
      if (!out) return null
      await ready()
      await exporter.writeText(out, await file({ standalone: true }))
      return { msg: 'HTML saved, pictures included', path: out }
    })

  const [copied, setCopied] = useState(false)
  const copyMd = async () => {
    if (!items?.length) return
    const b = buildMarkdown(items, { ...o, files: 'combined' }, combinedName)
    await navigator.clipboard.writeText(b.files.map((f) => f.text).join('\n\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 1400)
  }

  /* ---------------- keys ---------------- */

  keyRef.current = (e) => {
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    const t = e.target as HTMLElement
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || '') && (t as HTMLInputElement).type !== 'checkbox' && (t as HTMLInputElement).type !== 'range'
    if (e.key === 'Escape') printOpen || moreOpen ? (setPrintOpen(false), setMoreOpen(false)) : close()
    else if (mod && !e.shiftKey && k === 'p') openPrint()
    else if (mod && !e.shiftKey && k === 's') void savePdf()
    else if (mod && k === 'z' && !typing) e.shiftKey ? redo() : undo()
    else if (mod && k === 'y' && !typing) redo()
    else if (mod && (k === '=' || k === '+')) zoomBy(1.15)
    else if (mod && k === '-') zoomBy(1 / 1.15)
    else if (mod && k === '0') setMode('fit')
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  /* ---------------- dragging pages in the list ---------------- */

  const [dragPage, setDragPage] = useState<string | null>(null)
  const [overPage, setOverPage] = useState<string | null>(null)
  const dropPage = (onto: string) => {
    if (dragPage && dragPage !== onto)
      setOrder((cur) => {
        const rest = cur.filter((x) => x !== dragPage)
        const at = rest.indexOf(onto) + (cur.indexOf(dragPage) < cur.indexOf(onto) ? 1 : 0)
        rest.splice(at, 0, dragPage)
        return rest
      })
    setDragPage(null)
    setOverPage(null)
  }

  const cellsTotal = items?.reduce((n, i) => n + i.cells.length, 0) ?? 0
  const pageInk = o.layout === 'document' && items?.some((i) => !i.partial && i.page.strokes?.length)
  const source = req.cellIds?.length
    ? `${wholePage ? 'Whole page' : `${req.cellIds.length} selected cell${req.cellIds.length === 1 ? '' : 's'}`} of "${findNode(tree, req.pageIds[0])?.title || 'page'}"`
    : `${ids.length} of ${req.pageIds.length} page${req.pageIds.length === 1 ? '' : 's'}`
  const off = !items?.length || Boolean(busy) || badRange

  return (
    <div className="overlay ex-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal ex-modal">
        <div className="modal-head">
          <span className="ex-mark">
            <PrinterI size={17} />
          </span>
          <h2>Export or print</h2>
          <span className="ex-sub">{source}</span>
          <div className="spacer" />
          <button className="tb-btn" title="Undo (Ctrl+Z)" disabled={!past.current.length} onClick={undo}>
            <Undo size={15} />
          </button>
          <button className="tb-btn" title="Redo (Ctrl+Y)" disabled={!future.current.length} onClick={redo}>
            <Redo size={15} />
          </button>
          <span className="ex-bar-sep" />
          <button className="tb-btn" title="Close (Esc)" onClick={close}>
            <X size={15} />
          </button>
        </div>

        <div className="ex-main">
          <div className="ex-side">
            {req.cellIds?.length ? (
              <section>
                <Seg
                  value={wholePage}
                  onChange={(v) => setWholePage(Boolean(v))}
                  options={[
                    { v: false, label: `Selected cells (${req.cellIds.length})` },
                    { v: true, label: 'Whole page' },
                  ]}
                />
              </section>
            ) : req.pageIds.length > 1 ? (
              <section>
                <h3>
                  Pages
                  <span className="ex-count">
                    {ids.length} of {req.pageIds.length}
                  </span>
                  <button className="ex-link" onClick={() => setPicked(picked.length === req.pageIds.length ? [] : req.pageIds)}>
                    {picked.length === req.pageIds.length ? 'None' : 'All'}
                  </button>
                </h3>
                <div className="ex-pages">
                  {order.map((id) => {
                    const n = findNode(tree, id)
                    const where = pathTo(tree, id).slice(0, -1).map((x) => x.title).join(' › ')
                    const on = picked.includes(id)
                    const here = on && starts[id] && current >= starts[id] && !ids.some((x) => starts[x] > starts[id] && starts[x] <= current)
                    return (
                      <div
                        key={id}
                        className={`ex-page-row ${here ? 'here' : ''} ${overPage === id && dragPage !== id ? (order.indexOf(dragPage || '') < order.indexOf(id) ? 'drop-after' : 'drop-before') : ''} ${dragPage === id ? 'lifted' : ''}`}
                        title={`${where}\nClick to go there, drag to reorder`}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move'
                          setDragPage(id)
                        }}
                        onDragOver={(e) => {
                          if (!dragPage) return
                          e.preventDefault()
                          setOverPage(id)
                        }}
                        onDrop={(e) => {
                          e.preventDefault()
                          dropPage(id)
                        }}
                        onDragEnd={() => {
                          setDragPage(null)
                          setOverPage(null)
                        }}
                        onClick={() => (on ? editor.current?.scrollTo(id) : setPicked([...picked, id]))}
                      >
                        <button
                          className={`xc-check ${on ? 'on' : ''}`}
                          role="checkbox"
                          aria-checked={on}
                          title={on ? 'Leave this page out' : 'Put it back'}
                          onClick={(e) => {
                            e.stopPropagation()
                            setPicked(on ? picked.filter((x) => x !== id) : [...picked, id])
                          }}
                        >
                          <Check size={11} />
                        </button>
                        <span className={`ex-page-name ${on ? '' : 'off'}`}>{n?.title || 'Untitled page'}</span>
                        {on && starts[id] ? <span className="ex-page-no">{starts[id]}</span> : null}
                        <span className="ex-grip">
                          <Grip size={12} />
                        </span>
                      </div>
                    )
                  })}
                </div>
              </section>
            ) : null}

            <section>
              <h3>Layout</h3>
              <LayoutCards value={o.layout} onChange={(layout) => set({ layout })} />
              {o.layout === 'canvas' ? (
                <Chips items={[{ id: 'fit', label: 'Each page on one sheet', on: o.fitSheet, icon: ChipIcon.fit, set: (fitSheet) => set({ fitSheet }) }]} />
              ) : (
                !tipSeen && (
                  <div className="xc-tip">
                    <span>
                      <b>Arrange it right on the sheets.</b> Drag a cell to move it, its edge for the width, a diagram's corner to resize it. Your notes stay as they are.
                    </span>
                    <button
                      title="Got it"
                      onClick={() => {
                        localStorage.setItem('notes:print-tip', '1')
                        setTipSeen(true)
                      }}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )
              )}
              {pageInk && (
                <button className="xc-warn" title="Switch to that layout" onClick={() => set({ layout: 'canvas' })}>
                  Ink drawn across a page shows only in "As on page"
                </button>
              )}
              {arranged.length > 0 && (
                <div className="xc-state">
                  <i />
                  <span>Arranged by hand{arranged.length > 1 ? ` on ${arranged.length} pages` : ''}</span>
                  <button className="ex-link" onClick={resetPlans}>
                    Reset
                  </button>
                </div>
              )}
              {hidden.length > 0 && (
                <div className="ex-hidden">
                  {hidden.map((h) => (
                    <button key={h.pageId + h.id} title="Left out: click to bring it back" onClick={() => bringBack(h)}>
                      <Eye size={13} /> <span>{h.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {o.layout === 'document' && (
              <section>
                <h3>Between cells</h3>
                <CellPick value={o.cells} onChange={(cells) => set({ cells })} />
              </section>
            )}

            <section>
              <h3>Size</h3>
              <Presets o={o} onPick={(p) => setO((cur) => ({ ...cur, scale: p.scale, figureScale: p.figureScale, paper: { ...cur.paper, margin: p.margin } }))} />
              <Slide label="Text" min={0.5} max={1.5} value={o.scale} reset={0.9} onChange={(scale) => set({ scale })} />
              {o.layout === 'document' && <Slide label="Diagrams and pictures" min={0.4} max={1.6} value={o.figureScale} reset={1} onChange={(figureScale) => set({ figureScale })} />}
            </section>

            <section>
              <h3>Paper</h3>
              <PaperPick o={o} setPaper={setPaper} />
            </section>

            <section>
              <h3>Colors</h3>
              <ThemePick value={o.theme} onChange={(theme) => set({ theme })} />
            </section>

            <section>
              <h3>
                Show
                <button className="ex-link" title="Everything here back to how it came" onClick={() => setO((cur) => ({ ...DEFAULT_EXPORT, files: cur.files }))}>
                  Defaults
                </button>
              </h3>
              <Chips
                items={[
                  { id: 'title', label: 'Page titles', on: o.pageTitles, icon: ChipIcon.title, set: (pageTitles) => set({ pageTitles }) },
                  { id: 'info', label: 'Place and date', on: o.pageInfo, icon: ChipIcon.info, set: (pageInfo) => set({ pageInfo }) },
                  { id: 'cells', label: 'Cell titles', on: o.cellTitles, icon: ChipIcon.cell, set: (cellTitles) => set({ cellTitles }) },
                  { id: 'ink', label: 'Ink', on: o.ink, icon: ChipIcon.ink, hint: 'Ink and drawings', set: (ink) => set({ ink }) },
                  { id: 'numbers', label: 'Page numbers', on: o.paper.pageNumbers, icon: ChipIcon.number, set: (pageNumbers) => setPaper({ pageNumbers }) },
                  { id: 'running', label: 'Title on every sheet', on: o.runningTitle, icon: ChipIcon.running, set: (runningTitle) => set({ runningTitle }) },
                  o.layout === 'document' && { id: 'lines', label: 'Lines under cells', on: o.dividers, icon: ChipIcon.line, hint: 'A thin line between cells on top of each other', set: (dividers) => set({ dividers }) },
                  o.layout === 'document' && { id: 'keep', label: 'Short cells whole', on: o.keepCells, icon: ChipIcon.keep, hint: 'A short cell moves to the next sheet instead of being split over two', set: (keepCells) => set({ keepCells }) },
                  multi && { id: 'toc', label: 'Contents', on: o.toc, icon: ChipIcon.toc, hint: 'A contents list first', set: (toc) => set({ toc }) },
                  multi && { id: 'break', label: 'Pages on new sheets', on: o.pageBreaks, icon: ChipIcon.sheet, set: (pageBreaks) => set({ pageBreaks }) },
                ]}
              />
              <input className="ex-input xc-header" placeholder="Header: text at the top of each sheet" value={o.paper.header || ''} onChange={(e) => setPaper({ header: e.target.value })} />
            </section>
          </div>

          <div className="ex-preview" ref={host}>
            {!progress.sheets && <div className="ex-wait">{items && !items.length ? 'No pages picked' : 'Preparing the sheets...'}</div>}
            {progress.busy && progress.sheets > 0 && (
              <div className="ex-building">
                <i style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 0}%` }} />
                <span>
                  Laying out {Math.min(progress.total, progress.done + 1)} of {progress.total}
                </span>
              </div>
            )}
            {progress.sheets > 0 && (
              <div className="ex-pill">
                <button disabled={current <= 1} title="Previous sheet" onClick={() => goSheet(current - 1)}>
                  <span className="xc-flip"><Chevron size={14} /></span>
                </button>
                <span className="ex-pill-no">
                  {current} <em>/ {progress.sheets}</em>
                </span>
                <button disabled={current >= progress.sheets} title="Next sheet" onClick={() => goSheet(current + 1)}>
                  <Chevron size={14} />
                </button>
                <i />
                <button title="Zoom out (Ctrl+-)" onClick={() => zoomBy(1 / 1.2)}>
                  <ZoomOut size={15} />
                </button>
                <span className="ex-pill-zoom">{Math.round(zoom * 100)}%</span>
                <button title="Zoom in (Ctrl++)" onClick={() => zoomBy(1.2)}>
                  <ZoomIn size={15} />
                </button>
                <i />
                {(
                  [
                    ['fit', 'Width', 'Fit the width (Ctrl+0)'],
                    ['sheet', 'Sheet', 'One whole sheet'],
                    ['all', 'Overview', 'Many sheets side by side'],
                  ] as [ZoomMode, string, string][]
                ).map(([m, label, title]) => (
                  <button key={label} className={`txt ${mode === m ? 'on' : ''}`} title={title} onClick={() => setMode(m)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="ex-foot" ref={foot}>
          <div className={`ex-status ${done?.error ? 'error' : ''}`}>
            {busy ? (
              <span className="shimmer">{busy}...</span>
            ) : done ? (
              <>
                <span>{done.msg}</span>
                {done.path && exporter && (
                  <>
                    <button className="ex-link" onClick={() => exporter!.open(done.path!)}>
                      Open
                    </button>
                    <button className="ex-link" onClick={() => exporter!.reveal(done.path!)}>
                      Show in folder
                    </button>
                  </>
                )}
              </>
            ) : items ? (
              <span className="ex-dim">
                {progress.sheets} {o.paper.pageSize} sheet{progress.sheets === 1 ? '' : 's'}, {items.length} page{items.length === 1 ? '' : 's'}, {cellsTotal} cell{cellsTotal === 1 ? '' : 's'}
              </span>
            ) : (
              <span className="ex-dim">Loading...</span>
            )}
          </div>
          <label className={`ex-range ${badRange ? 'bad' : ''}`} title="Which sheets to save or print, like 1-3, 5, 8-">
            <span>Sheets</span>
            <input placeholder="All" value={range} onChange={(e) => setRange(e.target.value)} />
          </label>
          <div className="ex-print-wrap">
            <button className={`btn ${moreOpen ? 'active' : ''}`} title="HTML, Markdown, copy" disabled={!items?.length || Boolean(busy)} onClick={() => {
                setPrintOpen(false)
                setMoreOpen((v) => !v)
              }}>
              Other formats <span className="xc-flip up"><Chevron size={12} /></span>
            </button>
            {moreOpen && (
              <div className="ex-menu" onClick={() => setMoreOpen(false)}>
                <button disabled={off} onClick={saveHtml}>
                  <FileIcon size={16} />
                  <span>
                    <b>Web page</b>
                    <small>One HTML file, pictures included</small>
                  </span>
                </button>
                <button onClick={saveMd}>
                  <CodeI size={16} />
                  <span>
                    <b>Markdown</b>
                    <small>Text files, pictures in an assets folder</small>
                  </span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    void copyMd()
                  }}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  <span>
                    <b>{copied ? 'Copied' : 'Copy as Markdown'}</b>
                    <small>Everything, to the clipboard</small>
                  </span>
                </button>
                <div className="ex-menu-opts" onClick={(e) => e.stopPropagation()}>
                  {multi && (
                    <Seg
                      value={o.files}
                      onChange={(files) => set({ files })}
                      options={[
                        { v: 'combined', label: 'One file' },
                        { v: 'separate', label: 'A file per page', title: 'For PDF and Markdown' },
                      ]}
                    />
                  )}
                  <Chips items={[{ id: 'fm', label: 'Front matter in Markdown', on: o.frontMatter, icon: ChipIcon.toc, hint: 'A YAML block with title, place and dates, read by Obsidian and static site tools', set: (frontMatter) => set({ frontMatter }) }]} />
                </div>
              </div>
            )}
          </div>
          <div className="ex-print-wrap">
            <button className={`btn ${printOpen ? 'active' : ''}`} title="Print (Ctrl+P)" disabled={off} onClick={openPrint}>
              <PrinterI size={14} /> Print
            </button>
            {printOpen && (
              <div className="ex-print">
                <div className="ex-line">
                  <span className="ex-label">Printer</span>
                  {printers && !printers.length ? (
                    <span className="ex-dim">No printer found</span>
                  ) : (
                    <select value={printer?.name || ''} onChange={(e) => putHow({ printer: e.target.value })}>
                      {!printers && <option>Looking...</option>}
                      {printers?.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.label}
                          {p.isDefault ? ' (default)' : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="ex-line">
                  <span className="ex-label">Copies</span>
                  <input className="ex-input ex-num" type="number" min={1} max={99} value={how.copies || 1} onChange={(e) => putHow({ copies: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })} />
                  <Seg
                    value={how.color !== false}
                    onChange={(color) => putHow({ color: Boolean(color) })}
                    options={[
                      { v: true, label: 'Color' },
                      { v: false, label: 'Black & white' },
                    ]}
                  />
                </div>
                <div className="ex-line">
                  <span className="ex-label">Sides</span>
                  <select value={how.duplex || 'simplex'} onChange={(e) => putHow({ duplex: e.target.value as PrintHow['duplex'] })}>
                    <option value="simplex">One side</option>
                    <option value="longEdge">Both sides, turn on the long edge</option>
                    <option value="shortEdge">Both sides, turn on the short edge</option>
                  </select>
                </div>
                <div className="ex-line">
                  <span className="ex-label">Per paper</span>
                  <Seg
                    value={how.perPage || 1}
                    onChange={(perPage) => putHow({ perPage: Number(perPage) })}
                    options={[
                      { v: 1, label: '1' },
                      { v: 2, label: '2' },
                      { v: 4, label: '4' },
                    ]}
                  />
                </div>
                <div className="ex-line ex-print-go">
                  <button className="ex-link" onClick={() => print(true)}>
                    System dialog...
                  </button>
                  <div className="spacer" />
                  <button className="btn primary" disabled={!printer} onClick={() => print()}>
                    <PrinterI size={14} /> Print {count} sheet{count === 1 ? '' : 's'}
                  </button>
                </div>
              </div>
            )}
          </div>
          <button className="btn primary" title="Save as PDF (Ctrl+S)" disabled={off} onClick={savePdf}>
            <Download size={14} /> {multi && o.files === 'separate' ? `Save ${items!.length} PDFs` : 'Save PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Browser version (no desktop app): the browser's own print dialog. */
async function printInPage(html: string) {
  const f = document.createElement('iframe')
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  const loaded = new Promise<void>((r) => (f.onload = () => r()))
  f.srcdoc = html
  document.body.appendChild(f)
  await loaded
  await f.contentDocument?.fonts.ready
  f.contentWindow?.print()
  setTimeout(() => f.remove(), 60000)
}
