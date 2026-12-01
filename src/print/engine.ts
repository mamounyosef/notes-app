/**
 * The print engine: lays pages out on real sheets in a frame of its own. What
 * the preview shows is what goes to the PDF or the printer, sheet for sheet;
 * the file is a copy of the same elements, so nothing is worked out twice.
 */
import { cellHtml, fileCss, sheetCss, widgetTheme } from './content'
import { figureByUrl } from './figures'
import { Flow, cutAt, type SheetParts } from './paginate'
import { GAP, esc, fmtDate, paperPx, polylines, strokeBox, type ExportItem, type ExportOptions } from './options'
import { emptyPlan, rowsFor, shownRows, type PagePlan } from './plan'
import type { Cell } from '../types'

export interface Progress {
  sheets: number
  /** Pages laid out, of all. */
  done: number
  total: number
  busy: boolean
}

interface Group {
  key: string
  el: HTMLElement
  sig: string
}

export interface FileOptions {
  title: string
  /** Sheet numbers to include (from 1); all when left out. */
  only?: Set<number>
  /** Only the sheets of these pages. */
  pages?: Set<string>
  /** Put pictures and fonts inside the file, so it stands alone anywhere. */
  inline?: (urls: string[]) => Promise<Record<string, string>>
}

const ids = new WeakMap<object, number>()
let nextId = 1
const idOf = (o: object) => {
  let n = ids.get(o)
  if (!n) ids.set(o, (n = nextId++))
  return n
}

/** Lets the app breathe between pieces of work. */
const breathe = () =>
  new Promise<void>((r) => {
    const c = new MessageChannel()
    c.port1.onmessage = () => {
      c.port1.close()
      r()
    }
    c.port2.postMessage(0)
  })

export class PrintEngine {
  frame: HTMLIFrameElement
  doc!: Document
  /** Scrolls; holds one group of sheets per page. */
  view!: HTMLElement
  onProgress: (p: Progress) => void = () => {}
  /** After new sheets are in place. */
  onSheets: () => void = () => {}
  options!: ExportOptions
  items: ExportItem[] = []
  plans = new Map<string, PagePlan>()

  /** Laying out right now. */
  busy = true
  private work!: HTMLElement
  private style!: HTMLStyleElement
  private css = ''
  private groups = new Map<string, Group>()
  private run = 0
  private zoom = 1
  /** The frame is loaded and can be drawn in. */
  started: Promise<void>

  constructor(host: HTMLElement, extraCss = '') {
    this.frame = document.createElement('iframe')
    this.frame.title = 'Preview'
    // Nothing in the notes may run here; the app drives it from outside.
    this.frame.setAttribute('sandbox', 'allow-same-origin')
    this.frame.className = 'ex-preview-frame'
    this.started = new Promise((res) => {
      this.frame.addEventListener('load', () => {
        const d = this.frame.contentDocument!
        this.doc = d
        this.style = d.getElementById('look') as HTMLStyleElement
        this.view = d.getElementById('view')!
        this.work = d.getElementById('work')!
        res()
      }, { once: true })
    })
    this.frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><style id="look"></style><style>
html{background:#55575c;overflow:auto;scrollbar-gutter:stable}
::-webkit-scrollbar{width:11px;height:11px}::-webkit-scrollbar-thumb{background:#8b8e95;border:3px solid #55575c;border-radius:9px}::-webkit-scrollbar-thumb:hover{background:#a9acb3}::-webkit-scrollbar-corner{background:transparent}
body{min-height:100vh}
#work{position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict}
#view{display:flex;flex-wrap:wrap;justify-content:center;gap:22px;padding:22px 22px 86px;min-width:min-content;--z:1}
.grp{display:contents}
.sw{flex:none;position:relative;content-visibility:auto;background:#fff;box-shadow:0 3px 16px rgba(0,0,0,.38)}
.sw>.sheet{transform:scale(var(--z));transform-origin:0 0}
${extraCss}
</style></head><body><div id="work"></div><div id="view"></div></body></html>`
    host.appendChild(this.frame)
  }

  destroy() {
    this.run++
    this.frame.remove()
  }

  get sheetEls(): HTMLElement[] {
    return this.view ? (Array.from(this.view.querySelectorAll('.sheet')) as HTMLElement[]) : []
  }

  /* ---------------------------------------------------------------- zoom of the preview */

  setZoom(z: number) {
    this.zoom = z
    if (!this.view) return
    this.view.style.setProperty('--z', String(z))
    const px = paperPx(this.options.paper, this.options.runningTitle)
    for (const w of Array.from(this.view.querySelectorAll<HTMLElement>('.sw'))) this.sizeWrap(w, px)
  }

  private sizeWrap(w: HTMLElement, px: ReturnType<typeof paperPx>) {
    w.style.width = `${px.w * this.zoom}px`
    w.style.height = `${px.h * this.zoom}px`
    w.style.setProperty('contain-intrinsic-size', `${px.w * this.zoom}px ${px.h * this.zoom}px`)
  }

  /* ---------------------------------------------------------------- laying out */

  plan(pageId: string): PagePlan {
    return this.plans.get(pageId) || emptyPlan()
  }

  /** Width of the written area in app pixels. */
  innerW() {
    const px = paperPx(this.options.paper, this.options.runningTitle)
    return px.innerW / this.options.scale
  }

  async render(items: ExportItem[], o: ExportOptions): Promise<void> {
    const run = ++this.run
    this.busy = true
    const live = () => run === this.run
    await this.started
    if (!live()) return
    this.items = items
    this.options = o

    const css = sheetCss(o)
    if (css !== this.css) {
      this.css = css
      this.style.textContent = css
      this.doc.documentElement.dataset.theme = o.theme === 'light' ? 'light' : document.documentElement.getAttribute('data-theme') || ''
      this.doc.documentElement.style.colorScheme = o.theme === 'light' ? 'light' : ''
      await this.fonts()
      if (!live()) return
      this.setZoom(this.zoom)
    }

    // Everything the pages need is asked for now, so diagrams are drawn side by side.
    const wt = widgetTheme(o)
    const cells = new Map<string, Promise<string>>()
    const cellOf = (it: ExportItem, c: Cell) => {
      const k = `${it.page.id}/${c.id}`
      let p = cells.get(k)
      if (!p) cells.set(k, (p = cellHtml(c, o, wt, { noTitle: this.plan(it.page.id).cells[c.id]?.noTitle, abs: o.layout === 'canvas' })))
      return p
    }

    const together = !o.pageBreaks
    const toc = o.toc && items.length > 1
    const list: { key: string; items: ExportItem[]; sig: string }[] = []
    const sigOf = (its: ExportItem[]) => its.map((i) => `${idOf(i)}:${JSON.stringify(this.plans.get(i.page.id) || null)}`).join('|')
    if (toc) list.push({ key: 'toc', items: [], sig: `toc|${css}|${items.map((i) => i.page.id + i.page.title).join('|')}` })
    const look = JSON.stringify({ ...o, files: 0, frontMatter: 0, toc: 0 }) + hashCss(css)
    if (together) list.push({ key: 'all', items, sig: `${look}|${sigOf(items)}` })
    else for (const it of items) list.push({ key: it.page.id, items: [it], sig: `${look}|${sigOf([it])}` })

    // Groups in order; those no longer wanted go.
    const keep = new Set(list.map((l) => l.key))
    for (const [k, g] of this.groups)
      if (!keep.has(k)) {
        g.el.remove()
        this.groups.delete(k)
      }
    let prev: Element | null = null
    for (const l of list) {
      let g = this.groups.get(l.key)
      if (!g) {
        g = { key: l.key, el: this.doc.createElement('div'), sig: '' }
        g.el.className = 'grp'
        this.groups.set(l.key, g)
      }
      if (prev ? prev.nextElementSibling !== g.el : this.view.firstElementChild !== g.el) {
        if (prev) prev.after(g.el)
        else this.view.prepend(g.el)
      }
      prev = g.el
    }

    const todo = list.filter((l) => this.groups.get(l.key)!.sig !== l.sig)
    for (const l of todo) for (const it of l.items) for (const c of it.cells) if (!this.plan(it.page.id).cells[c.id]?.hide) void cellOf(it, c).catch(() => {})
    let done = list.length - todo.length
    const tell = (busy: boolean) => {
      this.busy = busy
      this.onProgress({ sheets: this.view.querySelectorAll('.sheet').length, done, total: list.length, busy })
    }
    tell(todo.length > 0)
    for (const l of todo) {
      const sheets = l.key === 'toc' ? this.tocSheets(items) : o.layout === 'canvas' ? await this.canvasGroup(l.items, cellOf, live) : await this.docGroup(l.items, cellOf, live)
      if (!live()) return
      const g = this.groups.get(l.key)!
      this.put(g, sheets)
      g.sig = l.sig
      done++
      this.renumber()
      tell(done < list.length)
      this.onSheets()
      await breathe()
      if (!live()) return
    }
    this.renumber()
    tell(false)
    this.onSheets()
  }

  private put(g: Group, sheets: HTMLElement[]) {
    const px = paperPx(this.options.paper, this.options.runningTitle)
    const wraps = sheets.map((s) => {
      const w = this.doc.createElement('div')
      w.className = 'sw'
      this.sizeWrap(w, px)
      w.append(s)
      return w
    })
    g.el.replaceChildren(...wraps)
  }

  private async fonts() {
    const faces = Array.from(this.doc.fonts)
    await Promise.race([Promise.all(faces.map((f) => f.load().catch(() => null))), new Promise((r) => setTimeout(r, 3000))])
  }

  private makeSheet(page: ExportItem | null): SheetParts {
    const o = this.options
    const sheet = this.doc.createElement('section')
    sheet.className = 'sheet'
    if (page) sheet.dataset.page = page.page.id
    let html = ''
    if (o.paper.header || o.runningTitle)
      html += `<div class="hd"><span>${o.runningTitle && page ? esc(page.page.title || 'Untitled page') : ''}</span><span>${esc(o.paper.header || '')}</span></div>`
    html += '<div class="sb"></div>'
    if (o.paper.pageNumbers) html += '<div class="ft"></div>'
    sheet.innerHTML = html
    return { sheet, body: sheet.querySelector('.sb') as HTMLElement }
  }

  private head(it: ExportItem, first: boolean): HTMLElement | null {
    const o = this.options
    if (!o.pageTitles && !o.pageInfo) return null
    const h = this.doc.createElement('header')
    h.className = `phead${first ? '' : ' more'}`
    h.id = `p-${it.page.id}`
    const info = [it.where.join(' › '), fmtDate(it.page.updatedAt), it.partial ? `${it.cells.length} selected cell${it.cells.length === 1 ? '' : 's'}` : ''].filter(Boolean).join('  ·  ')
    h.innerHTML = `${o.pageTitles ? `<h1>${esc(it.page.title || 'Untitled page')}</h1>` : ''}${o.pageInfo ? `<div class="info">${esc(info)}</div>` : ''}`
    return h
  }

  private note(text: string) {
    const p = this.doc.createElement('p')
    p.className = 'empty'
    p.textContent = text
    return p
  }

  /** A last sheet with next to nothing on it is saved by setting the page a touch smaller. */
  private async docGroup(items: ExportItem[], cellOf: (it: ExportItem, c: Cell) => Promise<string>, live: () => boolean): Promise<HTMLElement[]> {
    const { sheets, fill } = await this.docPass(items, cellOf, live, 1)
    if (!live() || sheets.length < 2 || fill > 0.14) return sheets
    for (const k of [0.97, 0.94]) {
      const t = await this.docPass(items, cellOf, live, k)
      if (!live()) return sheets
      if (t.sheets.length < sheets.length) return t.sheets
    }
    return sheets
  }

  private async docPass(items: ExportItem[], cellOf: (it: ExportItem, c: Cell) => Promise<string>, live: () => boolean, tight: number): Promise<{ sheets: HTMLElement[]; fill: number }> {
    const none = { sheets: [], fill: 1 }
    const o = this.options
    const px = paperPx(o.paper, o.runningTitle)
    let current: ExportItem | null = items[0] || null
    const flow = new Flow(() => this.makeSheet(current), this.work, px.innerH, o.keepCells)
    let t0 = performance.now()
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      current = it
      const plan = this.plan(it.page.id)
      const rows = shownRows(rowsFor(it.cells, plan, this.innerW()), plan)
      const byId = new Map(it.cells.map((c) => [c.id, c]))
      const htmls = new Map<string, string>()
      await Promise.all(rows.flatMap((r) => r.cells).map(async (id) => htmls.set(id, await cellOf(it, byId.get(id)!))))
      if (!live()) return none
      const head = this.head(it, flow.empty || i === 0)
      if (head) flow.place(head)
      if (!rows.length) flow.place(this.note(it.cells.length ? 'Every cell of this page is hidden.' : 'This page is empty.'))
      for (const r of rows) {
        const el = this.rowEl(it, r.cells, r.w, htmls, plan)
        if (tight < 1) el.style.zoom = String(tight)
        const of = (k: 'brk' | 'keep') => r.cells.map((id) => plan.cells[id]?.[k]).find((v) => v !== undefined)
        flow.place(el, { brk: of('brk'), keep: of('keep') })
        if (performance.now() - t0 > 14) {
          await breathe()
          if (!live()) return none
          t0 = performance.now()
        }
      }
    }
    const fill = flow.fill()
    this.work.replaceChildren()
    return { sheets: flow.sheets, fill }
  }

  private rowEl(it: ExportItem, ids: string[], w: number[], htmls: Map<string, string>, plan: PagePlan): HTMLElement {
    const row = this.doc.createElement('div')
    row.className = 'pr'
    row.dataset.page = it.page.id
    const n = ids.length
    row.innerHTML = ids.map((id, i) => `<div class="pcol${this.options.cells === 'box' ? ' boxed' : ''}" data-share="${w[i].toFixed(4)}" style="width:calc((100% - ${GAP * (n - 1)}px) * ${w[i].toFixed(4)})">${htmls.get(id) || ''}</div>`).join('')
    this.applyPlan(row, plan)
    return row
  }

  private applyPlan(root: HTMLElement, plan: PagePlan) {
    const o = this.options
    const px = paperPx(o.paper, o.runningTitle)
    const maxH = o.layout === 'canvas' ? Infinity : px.innerH / o.scale - 64
    root.querySelectorAll<HTMLElement>('.pc').forEach((pc) => {
      const z = plan.cells[pc.dataset.cell!]?.zoom
      if (z && Math.abs(z - 1) > 0.01) pc.style.zoom = String(z)
    })
    root.querySelectorAll<HTMLElement>('.pf').forEach((f) => {
      const fp = plan.figs[f.dataset.fig!]
      if (fp?.hide) return f.remove()
      if (fp?.invert) f.classList.add('inv')
      const ratio = Number(f.dataset.r) || 1
      let w = fp?.w ?? Number(f.dataset.w) * o.figureScale
      const cellZ = plan.cells[f.closest<HTMLElement>('.pc')?.dataset.cell || '']?.zoom || 1
      // Whole on one sheet, unless it is so tall that it reads better cut over several.
      if (w / ratio <= (maxH / cellZ) * 1.9) w = Math.min(w, (maxH / cellZ) * ratio)
      f.style.setProperty('--w', `${Math.max(12, Math.round(w))}px`)
      f.style.setProperty('--r', String(ratio))
      const a = fp?.align || f.dataset.align || 'left'
      if (a !== 'left') f.style.textAlign = a
    })
  }

  /* ---------------------------------------------------------------- "as on page" */

  private async canvasGroup(items: ExportItem[], cellOf: (it: ExportItem, c: Cell) => Promise<string>, live: () => boolean): Promise<HTMLElement[]> {
    const o = this.options
    const px = paperPx(o.paper, o.runningTitle)
    const out: HTMLElement[] = []
    for (const it of items) {
      const plan = this.plan(it.page.id)
      const cells = it.cells.filter((c) => !plan.cells[c.id]?.hide)
      const strokes = o.ink && !it.partial ? it.page.strokes || [] : []
      const sb = strokeBox(strokes)
      const htmls = await Promise.all(cells.map((c) => cellOf(it, c)))
      if (!live()) return []

      const first = this.makeSheet(it)
      const head = this.head(it, true)
      this.work.replaceChildren(first.sheet)
      if (head) first.body.append(head)
      const headH = head ? head.getBoundingClientRect().height + 14 * o.scale : 0
      if (!cells.length && !sb) {
        first.body.append(this.note('This page is empty.'))
        out.push(first.sheet)
        continue
      }
      const x0 = Math.min(...cells.map((c) => c.x), sb ? sb.x0 : Infinity)
      const y0 = Math.min(...cells.map((c) => c.y), sb ? sb.y0 : Infinity)
      const W = Math.ceil(Math.max(...cells.map((c) => c.x + c.w), sb ? sb.x1 : -Infinity) - x0)

      const stage = this.doc.createElement('div')
      stage.className = 'stage sheet'
      stage.style.cssText = `width:${W}px;height:auto;overflow:visible;contain:none;background:none`
      stage.innerHTML = htmls.join('')
      this.applyPlan(stage, plan)
      const els = Array.from(stage.children) as HTMLElement[]
      els.forEach((el, i) => {
        el.style.left = `${cells[i].x - x0}px`
        el.style.top = `${cells[i].y - y0}px`
        el.style.zIndex = ''
      })
      const holder = this.doc.createElement('div')
      holder.append(stage)
      this.work.replaceChildren(holder)
      // Cells that came out taller than on the page push down what lies under them.
      // Measured at the size it prints at: line heights are not quite the same at every size.
      const settle = (k: number) => {
        stage.style.zoom = String(k)
        const tall = new Map(els.map((el) => [el, el.getBoundingClientRect().height / k]))
        const info = els.map((el, i) => ({ el, x: cells[i].x - x0, y: cells[i].y - y0, w: cells[i].w, h: cells[i].h, grow: Math.max(0, tall.get(el)! - cells[i].h), shift: 0 })).sort((a, b) => a.y - b.y)
        info.forEach((c, i) => {
          for (let j = 0; j < i; j++) {
            const p = info[j]
            if (p.y + p.h <= c.y + 1 && c.x < p.x + p.w && p.x < c.x + c.w) c.shift = Math.max(c.shift, p.shift + p.grow)
          }
        })
        info.forEach((c) => (c.el.style.top = `${c.y + c.shift}px`))
        const boxes = info.map((c) => ({ el: c.el, top: c.y + c.shift, bottom: c.y + c.shift + tall.get(c.el)!, from: c.y + c.shift }))
        return { boxes, H: Math.max(...boxes.map((b) => b.bottom), sb ? sb.y1 - y0 : 0) }
      }
      let z = Math.min(o.scale, px.innerW / W)
      let { boxes, H } = settle(z)
      for (let k = 0; o.fitSheet && k < 12 && H * z > px.innerH - headH; k++) {
        z = ((px.innerH - headH) / H) * 0.99
        ;({ boxes, H } = settle(z))
      }

      const inkSvg = sb
        ? `<svg class="pgink" width="${W}" height="${Math.ceil(H)}" viewBox="${x0} ${y0} ${W} ${Math.ceil(H)}">${polylines(strokes, o.theme === 'light')}</svg>`
        : ''
      const top0 = stage.getBoundingClientRect().top
      let top = 0
      for (let k = 0; k < 200; k++) {
        const parts = k === 0 ? first : this.makeSheet(it)
        const room = (px.innerH - (k === 0 ? headH : 0)) / z
        const lim = Math.min(top + room, H + 1)
        const last = H <= top + room + 1
        let next = lim
        const win = this.doc.createElement('div')
        win.className = 'win'
        win.style.cssText = `top:${(k === 0 ? headH : 0) / o.scale}px;width:100%;height:${(Math.min(room, H - top + 2) * z) / o.scale}px`
        const st = this.doc.createElement('div')
        st.className = 'stage'
        st.style.cssText = `zoom:${z / o.scale};top:${-top}px;width:${W}px;height:${H}px`
        for (const b of boxes) {
          if (b.from >= b.bottom - 0.5 || b.from >= lim) continue
          let to = b.bottom
          if (!last && b.bottom > lim) {
            to = (cutAt(b.el, top0 + lim * z, room * z) - top0) / z
            if (to <= b.from + 1) {
              // Nothing more of it fits here; a cell that cannot be cut at all is cut anyway.
              if (b.from > top + room * 0.25) {
                next = Math.min(next, b.from)
                continue
              }
              to = lim
            }
            next = Math.min(next, to)
          }
          const c = b.el.cloneNode(true) as HTMLElement
          if (b.from > b.top + 0.5 || to < b.bottom - 0.5) c.style.clipPath = `inset(${Math.max(0, b.from - b.top)}px -40px ${Math.max(0, b.bottom - to)}px -40px)`
          st.append(c)
          b.from = to
        }
        if (inkSvg) st.insertAdjacentHTML('beforeend', inkSvg)
        win.append(st)
        parts.body.append(win)
        out.push(parts.sheet)
        if (last) break
        const left = boxes.filter((b) => b.from < b.bottom - 0.5)
        next = left.length ? Math.min(...left.map((b) => b.from), Math.max(next, top + room * 0.2)) : sb && sb.y1 - y0 > next ? next : Infinity
        if (next === Infinity) break
        top = next <= top + 1 ? lim : next
      }
      this.work.replaceChildren()
      await breathe()
      if (!live()) return []
    }
    return out
  }

  /* ---------------------------------------------------------------- contents, numbers */

  private tocSheets(items: ExportItem[]): HTMLElement[] {
    const px = paperPx(this.options.paper, this.options.runningTitle)
    const flow = new Flow(() => this.makeSheet(null), this.work, px.innerH, false)
    const nav = this.doc.createElement('nav')
    nav.className = 'toc'
    const places = new Set(items.map((i) => i.where.join(' › ')))
    nav.innerHTML = `<h2>Contents</h2><ol>${items
      .map(
        (it) =>
          `<li><a href="#p-${esc(it.page.id)}" data-to="${esc(it.page.id)}"><span class="name">${esc(it.page.title || 'Untitled page')}</span>${
            places.size > 1 && it.where.length ? `<span class="where">${esc(it.where.join(' › '))}</span>` : ''
          }<span class="dots"></span><span class="no"></span></a></li>`,
      )
      .join('')}</ol>`
    flow.place(nav)
    this.work.replaceChildren()
    return flow.sheets
  }

  private renumber(sheets = this.sheetEls) {
    number(sheets)
  }

  /** The sheet a page starts on (from 0), or -1. */
  sheetOf(pageId: string) {
    const all = this.sheetEls
    const own = all.findIndex((s) => s.querySelector(`[id="p-${CSS.escape(pageId)}"]`))
    return own >= 0 ? own : all.findIndex((s) => s.dataset.page === pageId)
  }

  /* ---------------------------------------------------------------- the file */

  async fileHtml(f: FileOptions): Promise<string> {
    const all = this.sheetEls
    let picked = all
    if (f.pages) picked = picked.filter((s) => s.dataset.page && f.pages!.has(s.dataset.page))
    if (f.only) picked = picked.filter((s) => f.only!.has(all.indexOf(s) + 1))
    const box = document.implementation.createHTMLDocument('').createElement('div')
    const copies = picked.map((s) => s.cloneNode(true) as HTMLElement)
    box.append(...copies)
    // A page of its own counts its own sheets; a part of the file keeps its numbers.
    if (f.pages) number(copies)
    const seen = new Set<string>()
    for (const s of copies) {
      const id = s.dataset.page
      if (id && !seen.has(id)) {
        seen.add(id)
        if (!copies.some((c) => c.querySelector(`[id="p-${CSS.escape(id)}"]`))) s.id = `p-${id}`
      }
      s.querySelectorAll('.ui').forEach((n) => n.remove())
    }
    const figs = await figureByUrl()
    const b64 = (svg: string) => {
      const bytes = new TextEncoder().encode(svg)
      let bin = ''
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return `data:image/svg+xml;base64,${btoa(bin)}`
    }
    box.querySelectorAll('img').forEach((img) => {
      const fig = figs.get(img.getAttribute('src') || '')
      if (fig) img.setAttribute('src', b64(fig.svg))
      img.setAttribute('loading', 'eager')
      img.setAttribute('decoding', 'sync')
    })
    let css = this.css
    if (f.inline) {
      const urls = new Set<string>()
      box.querySelectorAll('img').forEach((i) => !/^data:/.test(i.src) && urls.add(i.getAttribute('src') || ''))
      const fontRe = /url\("([^"]+\.woff2)"\)/g
      for (const m of css.matchAll(fontRe)) urls.add(m[1])
      const map = await f.inline([...urls].filter(Boolean))
      box.querySelectorAll('img').forEach((i) => map[i.getAttribute('src') || ''] && i.setAttribute('src', map[i.getAttribute('src') || '']))
      css = css.replace(fontRe, (m, u) => (map[u] ? `url("${map[u]}")` : m))
    }
    const o = this.options
    return `<!doctype html><html data-theme="${esc(this.doc.documentElement.dataset.theme || '')}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'"><title>${esc(f.title)}</title><meta name="color-scheme" content="${o.theme === 'light' ? 'light' : 'dark'}"><style>${css}\n${fileCss(o)}</style></head><body>${box.innerHTML}</body></html>`
  }
}

const hashCss = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0
  return String(h)
}

/** Writes "3 / 12" on each sheet and the numbers in the contents list. */
function number(sheets: HTMLElement[]) {
  const start = new Map<string, number>()
  sheets.forEach((s, i) => {
    const ft = s.querySelector('.ft')
    const text = `${i + 1} / ${sheets.length}`
    if (ft && ft.textContent !== text) ft.textContent = text
    const id = s.dataset.page
    if (id && !start.has(id)) start.set(id, i + 1)
    s.querySelectorAll<HTMLElement>('.phead[id^="p-"]').forEach((h) => start.set(h.id.slice(2), i + 1))
  })
  sheets.forEach((s) =>
    s.querySelectorAll<HTMLElement>('.toc a[data-to]').forEach((a) => {
      const no = a.querySelector('.no')
      const n = start.get(a.dataset.to!)
      if (no) no.textContent = n ? String(n) : ''
    }),
  )
}

/** Lays items out off screen and returns the finished file. */
export async function printHtml(items: ExportItem[], o: ExportOptions, f: FileOptions, plans?: Map<string, PagePlan>): Promise<string> {
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:600px;opacity:0;pointer-events:none;z-index:-1'
  document.body.appendChild(host)
  const e = new PrintEngine(host)
  try {
    if (plans) e.plans = plans
    await e.render(items, o)
    return await e.fileHtml(f)
  } finally {
    e.destroy()
    host.remove()
  }
}
