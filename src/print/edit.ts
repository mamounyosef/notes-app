/**
 * Arranging in the preview: drag cells to new places or side by side, drag
 * their edge to change the width, drag a diagram's corner to resize it, and a
 * small bar for the rest. All of it changes the print arrangement only.
 */
import type { PrintEngine } from './engine'
import { GAP } from './options'
import { moveBeside, moveToRow, nudge, rowsFor, setWidths, type CellPlan, type FigPlan, type PagePlan, type PlanRow } from './plan'

export interface EditHooks {
  /** A change to a page's arrangement (one undo step). */
  change(pageId: string, next: PagePlan, what: string): void
  undo(): void
  redo(): void
  zoomBy(f: number, at: { x: number; y: number }): void
  /** A key the preview does not use itself. */
  key(e: KeyboardEvent): void
}

export const EDIT_CSS = `
body{position:relative;user-select:none;-webkit-user-select:none}
.ui{position:absolute;left:0;top:0;width:0;height:0;z-index:50;font:12px/1.2 'Segoe UI',system-ui,sans-serif;color:#e9e9ec;text-rendering:auto}
.ui *{box-sizing:border-box}
.ui .box{position:absolute;pointer-events:none;border-radius:4px;border:1.5px solid rgba(76,120,255,.55);background:rgba(76,120,255,.035)}
.ui .box.sel{border-color:#4c78ff;background:rgba(76,120,255,.05)}
.ui .bar{position:absolute;display:flex;align-items:center;gap:1px;padding:3px;border-radius:9px;background:#202127;border:1px solid #3a3c46;box-shadow:0 6px 22px rgba(0,0,0,.4);white-space:nowrap}
.ui .bar button{all:unset;display:grid;place-items:center;min-width:26px;height:26px;padding:0 4px;border-radius:6px;cursor:pointer;color:#cfd1d8}
.ui .bar button:hover{background:#343640;color:#fff}
.ui .bar button.on{background:#4c78ff;color:#fff}
.ui .bar button:disabled{opacity:.35;pointer-events:none}
.ui .bar .grip{cursor:grab}
.ui .bar .sep{width:1px;height:16px;background:#3a3c46;margin:0 3px}
.ui .bar .lab{padding:0 6px;color:#9a9ca6;min-width:38px;text-align:center;font-variant-numeric:tabular-nums}
.ui svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;display:block}
.ui .edge{position:absolute;width:12px;cursor:col-resize}
.ui .edge::after{content:'';position:absolute;left:4px;top:50%;height:min(46px,60%);width:4px;border-radius:4px;background:#4c78ff;transform:translateY(-50%);opacity:.85}
.ui .edge:hover::after,.ui .edge.on::after{background:#7c9cff;top:0;height:100%;transform:none;opacity:.6}
.ui .fig{position:absolute;pointer-events:none;border:1.5px solid #ff8a3d;border-radius:2px}
.ui .h{position:absolute;width:13px;height:13px;border-radius:50%;background:#fff;border:2.5px solid #ff8a3d;pointer-events:auto;transform:translate(-50%,-50%)}
.ui .h.se,.ui .h.nw{cursor:nwse-resize}.ui .h.sw,.ui .h.ne{cursor:nesw-resize}.ui .h.e,.ui .h.w{cursor:ew-resize;border-radius:5px;width:9px;height:22px}
.ui .tag{position:absolute;left:50%;bottom:-27px;transform:translateX(-50%);background:#202127;border:1px solid #3a3c46;color:#fff;padding:3px 9px;border-radius:7px;font-variant-numeric:tabular-nums;white-space:nowrap}
.ui .drop{position:absolute;background:#4c78ff;border-radius:4px;box-shadow:0 0 0 3px rgba(76,120,255,.22);pointer-events:none}
.ui .ghost{position:absolute;pointer-events:none;background:#202127;border:1px solid #4c78ff;color:#fff;padding:6px 11px;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sheet .pc{cursor:grab}
.dragging,.dragging *{cursor:grabbing !important}
.resizing,.resizing *{cursor:inherit}
.lifted{opacity:.35}
`

const I = {
  grip: '<svg viewBox="0 0 24 24"><g stroke-width="3"><path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/></g></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  sheet: '<svg viewBox="0 0 24 24"><path d="M4 12h16M8 4h8v4H8zM8 16h8v4H8z"/></svg>',
  keep: '<svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="16" rx="2"/><path d="M9 9h6M9 13h6"/></svg>',
  full: '<svg viewBox="0 0 24 24"><path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>',
  hide: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c5.5 0 9 6 9 6a16 16 0 0 1-2.6 3.2M6.5 7.6A15.7 15.7 0 0 0 3 12s3.500 6 9 6a9 9 0 0 0 3.900-.9M9.900 9.900a3 3 0 0 0 4.200 4.200"/></svg>',
  title: '<svg viewBox="0 0 24 24"><path d="M5 6h14M12 6v13"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h9M4 18h12"/></svg>',
  center: '<svg viewBox="0 0 24 24"><path d="M4 6h16M7.500 12h9M6 18h12"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M4 6h16M11 12h9M8 18h12"/></svg>',
  reset: '<svg viewBox="0 0 24 24"><path d="M4 9h10a6 6 0 0 1 0 12H9M4 9l4-4M4 9l4 4"/></svg>',
  invert: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>',
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const SNAPS = [1, 0.75, 2 / 3, 0.5, 1 / 3, 0.25]

export class PreviewEditor {
  private ui!: HTMLElement
  private hover: HTMLElement | null = null
  private cellId: string | null = null
  private cellPage = ''
  private figId: string | null = null
  private pinned = false
  private busy = false
  private last = { x: 0, y: 0 }
  private raf = 0

  constructor(
    private e: PrintEngine,
    private hooks: EditHooks,
  ) {
    void e.started.then(() => this.attach())
  }

  private get doc() {
    return this.e.doc
  }
  private get win() {
    return this.e.frame.contentWindow!
  }

  private attach() {
    const d = this.doc
    this.ui = d.createElement('div')
    this.ui.className = 'ui'
    d.body.append(this.ui)
    d.addEventListener('pointermove', (ev) => this.onMove(ev))
    d.addEventListener('pointerleave', () => !this.pinned && !this.busy && this.clear())
    d.addEventListener('pointerdown', (ev) => this.onDown(ev))
    d.addEventListener('dragstart', (ev) => ev.preventDefault())
    d.addEventListener('click', (ev) => {
      const a = (ev.target as HTMLElement).closest('a')
      if (!a) return
      ev.preventDefault()
      const to = a.dataset.to
      if (to) this.scrollTo(to)
    })
    d.addEventListener('keydown', (ev) => this.onKey(ev))
    d.addEventListener(
      'wheel',
      (ev) => {
        if (!ev.ctrlKey) return
        ev.preventDefault()
        this.hooks.zoomBy(Math.exp(-ev.deltaY * 0.0016), { x: ev.clientX, y: ev.clientY })
      },
      { passive: false },
    )
  }

  scrollTo(pageId: string) {
    const el = this.doc.querySelector(`[id="p-${CSS.escape(pageId)}"]`)?.closest('.sw') || this.doc.querySelector(`.sheet[data-page="${CSS.escape(pageId)}"]`)?.parentElement
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  /* ---------------------------------------------------------------- finding things */

  private frags(id = this.cellId): HTMLElement[] {
    return id ? (Array.from(this.e.view.querySelectorAll(`.pc[data-cell="${CSS.escape(id)}"]`)) as HTMLElement[]) : []
  }

  private figEl(): HTMLElement | null {
    return this.figId ? (this.e.view.querySelector(`.pf[data-fig="${CSS.escape(this.figId)}"]`) as HTMLElement | null) : null
  }

  private pageOf(el: Element): string {
    return (el.closest('.pr') as HTMLElement | null)?.dataset.page || (el.closest('.sheet') as HTMLElement | null)?.dataset.page || ''
  }

  private rows(pageId: string): PlanRow[] {
    const it = this.e.items.find((i) => i.page.id === pageId)
    return it ? rowsFor(it.cells, this.e.plan(pageId), this.e.innerW()) : []
  }

  private titleOf(id: string) {
    for (const it of this.e.items) {
      const c = it.cells.find((x) => x.id === id)
      if (c) return c.title?.trim() || (c.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || (c.kind === 'ink' ? 'Drawing' : 'Cell')
    }
    return 'Cell'
  }

  private get canvasMode() {
    return this.e.options.layout === 'canvas'
  }

  /* ---------------------------------------------------------------- changes */

  private setCell(patch: Partial<CellPlan>, what: string, id = this.cellId!, page = this.cellPage) {
    const p = this.e.plan(page)
    this.hooks.change(page, { ...p, cells: { ...p.cells, [id]: { ...p.cells[id], ...patch } } }, what)
  }

  private setFig(patch: Partial<FigPlan>, what: string) {
    const p = this.e.plan(this.cellPage)
    this.hooks.change(this.cellPage, { ...p, figs: { ...p.figs, [this.figId!]: { ...p.figs[this.figId!], ...patch } } }, what)
  }

  private setRows(rows: PlanRow[], what: string) {
    const p = this.e.plan(this.cellPage)
    this.hooks.change(this.cellPage, { ...p, rows }, what)
  }

  /* ---------------------------------------------------------------- pointer */

  private onMove(ev: PointerEvent) {
    if (this.busy) return
    this.last = { x: ev.clientX, y: ev.clientY }
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      if (this.busy) return
      const t = this.doc.elementFromPoint(this.last.x, this.last.y) as HTMLElement | null
      if (!t || t.closest('.ui')) return
      if (this.pinned) {
        // A pinned cell stays; its diagrams still answer to the pointer.
        const f = t.closest<HTMLElement>('.pf')
        const id = f && f.closest<HTMLElement>('.pc')?.dataset.cell === this.cellId ? f.dataset.fig! : null
        if (id && id !== this.figId) {
          this.figId = id
          this.draw()
        }
        return
      }
      const cell = t.closest<HTMLElement>('.pc')
      const fig = t.closest<HTMLElement>('.pf')
      const cid = cell?.dataset.cell || null
      const fid = fig?.dataset.fig || null
      if (!cid) {
        // Keep what is shown while the pointer travels to its bar just outside the cell.
        if (this.cellId && !this.near(60)) this.clear()
        return
      }
      if (cid === this.cellId && fid === this.figId && cell === this.hover) return
      this.hover = cell
      this.cellId = cid
      this.cellPage = this.pageOf(cell!)
      this.figId = fid
      this.draw()
    })
  }

  private near(d: number) {
    return [...this.frags(), ...(Array.from(this.ui.querySelectorAll('.bar')) as HTMLElement[])].some((f) => {
      const r = f.getBoundingClientRect()
      return this.last.x > r.left - d && this.last.x < r.right + d && this.last.y > r.top - d && this.last.y < r.bottom + d
    })
  }

  private clear() {
    this.hover = null
    this.cellId = null
    this.figId = null
    this.pinned = false
    this.ui?.replaceChildren()
  }

  private onDown(ev: PointerEvent) {
    if (ev.button !== 0) return
    const t = ev.target as HTMLElement
    if (t.closest('.ui')) return
    const cell = t.closest<HTMLElement>('.pc')
    this.win.focus()
    if (!cell) return this.clear()
    if (t.closest('a')) return
    ev.preventDefault()
    const fig = t.closest<HTMLElement>('.pf')
    this.hover = cell
    this.cellId = cell.dataset.cell!
    this.cellPage = this.pageOf(cell)
    this.figId = fig?.dataset.fig || null
    const s = { x: ev.clientX, y: ev.clientY }
    const up = () => {
      this.doc.removeEventListener('pointermove', move)
      this.doc.removeEventListener('pointerup', up)
      // A plain click keeps it picked.
      this.pinned = true
      this.draw()
    }
    const move = (m: PointerEvent) => {
      if (this.canvasMode || Math.hypot(m.clientX - s.x, m.clientY - s.y) < 6) return
      this.doc.removeEventListener('pointermove', move)
      this.doc.removeEventListener('pointerup', up)
      this.drag(m)
    }
    this.doc.addEventListener('pointermove', move)
    this.doc.addEventListener('pointerup', up)
    this.pinned = true
    this.draw()
  }

  private onKey(ev: KeyboardEvent) {
    const mod = ev.ctrlKey || ev.metaKey
    const k = ev.key
    const stop = () => {
      ev.preventDefault()
      ev.stopPropagation()
    }
    if (mod && k.toLowerCase() === 'z') {
      stop()
      return ev.shiftKey ? this.hooks.redo() : this.hooks.undo()
    }
    if (mod && k.toLowerCase() === 'y') {
      stop()
      return this.hooks.redo()
    }
    if (k === 'Escape' && this.cellId) {
      stop()
      return this.clear()
    }
    if (this.cellId && (k === 'Delete' || k === 'Backspace')) {
      stop()
      return this.hideIt()
    }
    if (this.cellId && ev.altKey && (k === 'ArrowUp' || k === 'ArrowDown') && !this.canvasMode) {
      stop()
      return this.setRows(nudge(this.rows(this.cellPage), this.cellId, k === 'ArrowUp' ? -1 : 1), 'move')
    }
    if (this.figId && this.cellId && (k === '+' || k === '=' || k === '-') && !mod) {
      stop()
      return this.scaleFig(k === '-' ? 1 / 1.1 : 1.1)
    }
    this.hooks.key(ev)
  }

  private hideIt() {
    if (this.figId) {
      this.setFig({ hide: true }, 'hide')
      this.figId = null
      this.draw()
    } else {
      this.setCell({ hide: true }, 'hide')
      this.clear()
    }
  }

  private scaleFig(k: number) {
    const f = this.figEl()
    const pic = f?.firstElementChild as HTMLElement | null
    if (!f || !pic) return
    this.setFig({ w: Math.round(clamp(this.picW(pic) * k, 24, f.clientWidth || 4000)) }, 'size')
  }

  private picW(pic: HTMLElement) {
    return pic.offsetWidth || pic.getBoundingClientRect().width / this.k(pic)
  }

  /** Screen pixels per layout pixel of an element. */
  private k(el: HTMLElement) {
    const host = el.closest<HTMLElement>('.pf') || el
    return host.getBoundingClientRect().width / (host.offsetWidth || 1) || 1
  }

  /* ---------------------------------------------------------------- the overlay */

  /** Draws the frame, bars and handles where things are now. */
  draw() {
    if (!this.ui || !this.e.view) return
    const frags = this.frags()
    if (!this.cellId || !frags.length) {
      this.ui.replaceChildren()
      return
    }
    const sx = this.win.scrollX
    const sy = this.win.scrollY
    const out: HTMLElement[] = []
    const add = (cls: string, l: number, t: number, w?: number, h?: number) => {
      const b = this.doc.createElement('div')
      b.className = cls
      b.style.left = `${l + sx}px`
      b.style.top = `${t + sy}px`
      if (w !== undefined) b.style.width = `${w}px`
      if (h !== undefined) b.style.height = `${h}px`
      out.push(b)
      return b
    }
    for (const f of frags) {
      const r = f.getBoundingClientRect()
      add(`box${this.pinned ? ' sel' : ''}`, r.left - 5, r.top - 4, r.width + 10, r.height + 8)
    }
    const on = this.hover && frags.includes(this.hover) ? this.hover : frags.find((f) => f.getBoundingClientRect().bottom > 0) || frags[0]
    const r = on.getBoundingClientRect()

    // Width of the cell, or the share with its neighbour.
    if (!this.canvasMode) {
      const col = on.closest<HTMLElement>('.pcol')
      // (What carried on from the sheet before may have taken other cells' room.)
      if (col && !col.classList.contains('cont')) {
        const c = col.getBoundingClientRect()
        const edge = add('edge', c.right + (col.nextElementSibling ? (GAP / 2) * (c.width / (col.offsetWidth || 1)) : 8) - 6, r.top, 12, Math.max(24, r.height))
        edge.title = col.nextElementSibling ? 'Drag to share the width with the next cell' : 'Drag to change the width (double click: full width)'
        edge.addEventListener('pointerdown', (ev) => this.dragEdge(ev, col, edge))
        edge.addEventListener('dblclick', () => {
          const rows = this.rows(this.cellPage)
          const row = rows.find((x) => x.cells.includes(this.cellId!))
          if (row) this.setRows(setWidths(rows, this.cellId!, row.cells.map(() => 1 / row.cells.length)), 'width')
        })
      }
    }

    const bar = add('bar', 0, 0)
    this.cellBar(bar)
    const fig = this.figEl()
    let figBar: HTMLElement | null = null
    if (fig) {
      const pic = fig.firstElementChild as HTMLElement
      const p = pic.getBoundingClientRect()
      const box = add('fig', p.left - 2, p.top - 2, p.width + 4, p.height + 4)
      for (const h of ['nw', 'ne', 'sw', 'se', 'w', 'e']) {
        const d = this.doc.createElement('div')
        d.className = `h ${h}`
        d.style.left = h.includes('e') ? '100%' : '0'
        d.style.top = h.startsWith('n') ? '0' : h.startsWith('s') ? '100%' : '50%'
        d.addEventListener('pointerdown', (ev) => this.dragFig(ev, fig, pic, box, h))
        box.append(d)
      }
      figBar = add('bar', 0, 0)
      this.figBar(figBar, fig, pic)
    }
    this.ui.replaceChildren(...out)

    // Above the cell, or inside its top when there is no room on screen.
    const vw = this.doc.documentElement.clientWidth
    const bw = bar.offsetWidth
    const place = (b: HTMLElement, left: number, top: number) => {
      b.style.left = `${clamp(left, 6, vw - b.offsetWidth - 6) + sx}px`
      b.style.top = `${top + sy}px`
    }
    let top = r.top - 42
    if (top < 6) top = Math.min(Math.max(6, r.top + 6), r.bottom - 40)
    place(bar, r.right - bw, top)
    if (fig && figBar) {
      const p = (fig.firstElementChild as HTMLElement).getBoundingClientRect()
      const vh = this.win.innerHeight
      let ft = p.bottom + 10
      if (ft > vh - 44) ft = Math.max(6, Math.min(vh - 44, p.bottom - 44))
      place(figBar, p.left + p.width / 2 - figBar.offsetWidth / 2, ft)
    }
  }

  private button(bar: HTMLElement, icon: string, title: string, fn: () => void, o: { on?: boolean; off?: boolean; cls?: string } = {}) {
    const b = this.doc.createElement('button')
    b.innerHTML = icon
    b.title = title
    if (o.on) b.classList.add('on')
    if (o.cls) b.classList.add(o.cls)
    if (o.off) b.disabled = true
    b.addEventListener('click', (ev) => {
      ev.stopPropagation()
      this.pinned = true
      fn()
    })
    bar.append(b)
    return b
  }

  private sep(bar: HTMLElement) {
    const s = this.doc.createElement('span')
    s.className = 'sep'
    bar.append(s)
  }

  private lab(bar: HTMLElement, text: string) {
    const s = this.doc.createElement('span')
    s.className = 'lab'
    s.textContent = text
    bar.append(s)
    return s
  }

  private cellBar(bar: HTMLElement) {
    const id = this.cellId!
    const page = this.cellPage
    const cp = this.e.plan(page).cells[id] || {}
    if (!this.canvasMode) {
      const g = this.button(bar, I.grip, 'Drag to move (or drag the cell itself)', () => {}, { cls: 'grip' })
      g.addEventListener('pointerdown', (ev) => {
        ev.preventDefault()
        ev.stopPropagation()
        this.drag(ev)
      })
      const rows = this.rows(page)
      const at = rows.findIndex((r) => r.cells.includes(id))
      const solo = rows[at]?.cells.length === 1
      this.button(bar, I.up, 'Move up (Alt+Up)', () => this.setRows(nudge(rows, id, -1), 'move'), { off: solo && at === 0 })
      this.button(bar, I.down, 'Move down (Alt+Down)', () => this.setRows(nudge(rows, id, 1), 'move'), { off: solo && at === rows.length - 1 })
      this.sep(bar)
    }
    const z = cp.zoom || 1
    this.button(bar, I.minus, 'Smaller', () => this.setCell({ zoom: +clamp(z - 0.05, 0.4, 2).toFixed(2) }, 'zoom'))
    const l = this.lab(bar, `${Math.round(z * 100)}%`)
    l.title = 'Size of this cell (double click: normal)'
    l.addEventListener('dblclick', () => this.setCell({ zoom: undefined }, 'zoom'))
    this.button(bar, I.plus, 'Bigger', () => this.setCell({ zoom: +clamp(z + 0.05, 0.4, 2).toFixed(2) }, 'zoom'))
    if (!this.canvasMode) {
      this.sep(bar)
      this.button(bar, I.sheet, 'Start on a new sheet', () => this.setCell({ brk: !cp.brk || undefined }, 'break'), { on: cp.brk })
      this.button(bar, I.keep, 'Keep on one sheet (never split it)', () => this.setCell({ keep: cp.keep ? undefined : true }, 'keep'), { on: cp.keep === true })
      const own = this.e.items.find((i) => i.page.id === page)?.cells.find((c) => c.id === id)
      if (own?.title?.trim() && own.showTitle && this.e.options.cellTitles) this.button(bar, I.title, cp.noTitle ? 'Show the title' : 'Leave out the title', () => this.setCell({ noTitle: !cp.noTitle || undefined }, 'title'), { on: cp.noTitle })
    }
    this.sep(bar)
    this.button(bar, I.hide, 'Leave this cell out (Del). It stays in your notes.', () => {
      this.setCell({ hide: true }, 'hide')
      this.clear()
    })
  }

  private figBar(bar: HTMLElement, fig: HTMLElement, pic: HTMLElement) {
    const fp = this.e.plan(this.cellPage).figs[this.figId!] || {}
    const what = fig.dataset.what || 'diagram'
    const room = fig.clientWidth || 1
    const pct = Math.round((this.picW(pic) / room) * 100)
    this.button(bar, I.minus, 'Smaller (-)', () => this.scaleFig(1 / 1.1))
    this.lab(bar, `${Math.min(100, pct)}%`)
    this.button(bar, I.plus, 'Bigger (+)', () => this.scaleFig(1.1), { off: pct >= 100 })
    this.button(bar, I.full, 'As wide as the column', () => this.setFig({ w: Math.round(room) }, 'size'), { on: pct >= 99 })
    this.sep(bar)
    const al = fp.align || fig.dataset.align || 'left'
    for (const a of ['left', 'center', 'right'] as const) this.button(bar, I[a], `Align ${a}`, () => this.setFig({ align: a }, 'align'), { on: al === a })
    this.sep(bar)
    this.button(bar, I.invert, 'Swap dark and light (for a figure drawn on black)', () => this.setFig({ invert: !fp.invert || undefined }, 'invert'), { on: fp.invert })
    this.button(bar, I.reset, 'Back to its own size', () => this.setFig({ w: undefined, align: undefined }, 'size'), { off: fp.w === undefined && !fp.align })
    this.button(bar, I.hide, `Leave this ${what} out`, () => {
      this.setFig({ hide: true }, 'hide')
      this.figId = null
      this.draw()
    })
  }

  /* ---------------------------------------------------------------- dragging */

  /** Follows the pointer until it is let go; Esc drops out. */
  private follow(ev: PointerEvent, move: (m: PointerEvent) => void, end: (ok: boolean) => void) {
    this.busy = true
    const d = this.doc
    const id = ev.pointerId
    try {
      d.documentElement.setPointerCapture(id)
    } catch {
      /* already gone */
    }
    const finish = (ok: boolean) => {
      d.removeEventListener('pointermove', move)
      d.removeEventListener('pointerup', up)
      d.removeEventListener('pointercancel', cancel)
      d.removeEventListener('keydown', key, true)
      try {
        d.documentElement.releasePointerCapture(id)
      } catch {
        /* already released */
      }
      this.busy = false
      end(ok)
    }
    const up = () => finish(true)
    const cancel = () => finish(false)
    const key = (k: KeyboardEvent) => {
      if (k.key !== 'Escape') return
      k.preventDefault()
      k.stopPropagation()
      finish(false)
    }
    d.addEventListener('pointermove', move)
    d.addEventListener('pointerup', up)
    d.addEventListener('pointercancel', cancel)
    d.addEventListener('keydown', key, true)
  }

  private drag(ev: PointerEvent) {
    const id = this.cellId!
    const page = this.cellPage
    const d = this.doc
    const frags = this.frags(id)
    frags.forEach((f) => f.classList.add('lifted'))
    d.body.classList.add('dragging')
    const ghost = d.createElement('div')
    ghost.className = 'ghost'
    ghost.textContent = this.titleOf(id)
    const drop = d.createElement('div')
    drop.className = 'drop'
    drop.hidden = true
    this.ui.replaceChildren(drop, ghost)
    let target: { id: string; side: 'before' | 'after' | 'left' | 'right' } | null = null
    let at = { x: ev.clientX, y: ev.clientY }
    let ticking = true

    const aim = () => {
      const sx = this.win.scrollX
      const sy = this.win.scrollY
      ghost.style.left = `${at.x + sx + 14}px`
      ghost.style.top = `${at.y + sy + 14}px`
      target = null
      drop.hidden = true
      const t = d.elementFromPoint(at.x, at.y) as HTMLElement | null
      const sheet = t?.closest<HTMLElement>('.sheet')
      if (!sheet) return
      // The row under the pointer, or the nearest one on this sheet.
      const rows = (Array.from(sheet.querySelectorAll('.pr')) as HTMLElement[]).filter((r) => r.dataset.page === page)
      if (!rows.length) return
      let row = t!.closest<HTMLElement>('.pr')
      if (!row || row.dataset.page !== page) {
        let best = Infinity
        for (const r of rows) {
          const q = r.getBoundingClientRect()
          const dist = at.y < q.top ? q.top - at.y : at.y > q.bottom ? at.y - q.bottom : 0
          if (dist < best) {
            best = dist
            row = r
          }
        }
      }
      if (!row) return
      const R = row.getBoundingClientRect()
      let cell: HTMLElement | null = null
      for (const c of Array.from(row.querySelectorAll<HTMLElement>('.pcol'))) {
        const q = c.getBoundingClientRect()
        if (at.x >= q.left - 10 && at.x <= q.right + 10) cell = c.querySelector('.pc')
      }
      const first = row.querySelector<HTMLElement>('.pc')!
      const c = cell || first
      const q = c.getBoundingClientRect()
      const inX = (at.x - q.left) / Math.max(1, q.width)
      const show = (l: number, tp: number, w: number, h: number) => {
        drop.hidden = false
        drop.style.left = `${l + sx}px`
        drop.style.top = `${tp + sy}px`
        drop.style.width = `${w}px`
        drop.style.height = `${h}px`
      }
      const cid = c.dataset.cell!
      const beside = cell && at.y > R.top + 4 && at.y < R.bottom - 4 && (inX < 0.22 || inX > 0.78)
      if (beside && cid !== id) {
        const side = inX < 0.5 ? 'left' : 'right'
        target = { id: cid, side }
        show(side === 'left' ? q.left - 9 : q.right + 5, R.top, 4, Math.max(30, R.height))
      } else {
        const side = at.y < R.top + R.height / 2 ? 'before' : 'after'
        // Onto itself: nothing to do.
        if (cid === id && row.querySelectorAll('.pc').length === 1) return
        target = { id: cid === id ? (Array.from(row.querySelectorAll<HTMLElement>('.pc')).find((x) => x.dataset.cell !== id)?.dataset.cell ?? cid) : cid, side }
        show(R.left, side === 'before' ? R.top - 9 : R.bottom + 4, R.width, 4)
      }
    }
    // Near the top or bottom edge the preview scrolls along.
    const tick = () => {
      if (!ticking) return
      const vh = this.win.innerHeight
      const v = at.y < 70 ? -(70 - at.y) / 4 : at.y > vh - 70 ? (at.y - vh + 70) / 4 : 0
      if (v) {
        this.win.scrollBy(0, v)
        aim()
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    aim()
    this.follow(
      ev,
      (m) => {
        at = { x: m.clientX, y: m.clientY }
        aim()
      },
      (ok) => {
        ticking = false
        d.body.classList.remove('dragging')
        frags.forEach((f) => f.classList.remove('lifted'))
        this.ui.replaceChildren()
        this.pinned = true
        const t = target as { id: string; side: 'before' | 'after' | 'left' | 'right' } | null
        if (ok && t) {
          const rows = this.rows(page)
          const next = t.side === 'left' || t.side === 'right' ? moveBeside(rows, id, t.id, t.side) : moveToRow(rows, id, t.id, t.side)
          if (JSON.stringify(next) !== JSON.stringify(rows)) return this.setRows(next, 'move')
        }
        this.draw()
      },
    )
  }

  private dragEdge(ev: PointerEvent, col: HTMLElement, edge: HTMLElement) {
    ev.preventDefault()
    ev.stopPropagation()
    const rowEl = col.closest<HTMLElement>('.pr')!
    const cols = Array.from(rowEl.children) as HTMLElement[]
    const i = cols.indexOf(col)
    const n = cols.length
    const rows = this.rows(this.cellPage)
    const full = rows.find((r) => r.cells.includes(this.cellId!))
    if (!full) return
    // Hidden cells of the row keep their place; only the shown ones are sized here.
    const ids = cols.map((c) => c.querySelector<HTMLElement>('.pc')?.dataset.cell || '')
    const R = rowEl.getBoundingClientRect()
    const gaps = (GAP * (n - 1) * R.width) / (rowEl.offsetWidth || 1)
    const room = Math.max(1, R.width - gaps)
    const w0 = cols.map((c) => c.getBoundingClientRect().width / room)
    const w = [...w0]
    const others = w0.reduce((a, b, k) => (k === i ? a : a + b), 0)
    edge.classList.add('on')
    const tag = this.doc.createElement('div')
    tag.className = 'tag'
    edge.append(tag)
    const apply = (m: PointerEvent) => {
      const dx = (m.clientX - ev.clientX) / room
      let x = w0[i] + dx
      if (i < n - 1) {
        const pair = w0[i] + w0[i + 1]
        x = clamp(x, 0.1, pair - 0.1)
        for (const s of SNAPS) if (Math.abs(x - s * pair) < 0.012) x = s * pair
        x = clamp(x, 0.1, pair - 0.1)
        w[i] = x
        w[i + 1] = pair - x
      } else {
        x = clamp(x, 0.12, 1 - others)
        for (const s of SNAPS) if (s <= 1 - others + 0.001 && Math.abs(x - s) < 0.012) x = Math.min(s, 1 - others)
        w[i] = x
      }
      cols.forEach((c, k) => (c.style.width = `calc((100% - ${GAP * (n - 1)}px) * ${w[k].toFixed(4)})`))
      tag.textContent = `${Math.round(w[i] * 100)}%`
      const c = col.getBoundingClientRect()
      edge.style.left = `${c.right + this.win.scrollX + 2}px`
    }
    apply(ev)
    this.follow(ev, apply, (ok) => {
      this.pinned = true
      if (!ok || w.every((x, k) => Math.abs(x - w0[k]) < 0.004)) {
        cols.forEach((c, k) => (c.style.width = `calc((100% - ${GAP * (n - 1)}px) * ${w0[k].toFixed(4)})`))
        return this.draw()
      }
      const next = full.cells.map((id, k) => {
        const j = ids.indexOf(id)
        return j >= 0 ? w[j] : full.w[k]
      })
      this.setRows(setWidths(rows, this.cellId!, next), 'width')
    })
  }

  private dragFig(ev: PointerEvent, fig: HTMLElement, pic: HTMLElement, box: HTMLElement, h: string) {
    ev.preventDefault()
    ev.stopPropagation()
    const k = this.k(pic)
    const w0 = this.picW(pic)
    const ratio = Number(fig.dataset.r) || 1
    const room = Math.max(60, fig.clientWidth)
    const centered = (getComputedStyle(fig).textAlign || '') === 'center'
    const sign = h.includes('w') ? -1 : 1
    let w = w0
    const tag = this.doc.createElement('div')
    tag.className = 'tag'
    box.append(tag)
    this.ui.querySelectorAll('.bar, .edge').forEach((b) => b.remove())
    const apply = (m: PointerEvent) => {
      const dx = ((m.clientX - ev.clientX) * sign * (centered ? 2 : 1)) / k
      const dy = ((m.clientY - ev.clientY) * (h.startsWith('n') ? -1 : 1) * ratio) / k
      const d = h.length === 1 ? dx : Math.abs(dx) > Math.abs(dy) ? dx : dy
      w = clamp(w0 + d, 24, room)
      for (const s of SNAPS) if (Math.abs(w - s * room) < 7 / k) w = s * room
      fig.style.setProperty('--w', `${Math.round(w)}px`)
      const p = pic.getBoundingClientRect()
      box.style.left = `${p.left - 2 + this.win.scrollX}px`
      box.style.top = `${p.top - 2 + this.win.scrollY}px`
      box.style.width = `${p.width + 4}px`
      box.style.height = `${p.height + 4}px`
      tag.textContent = `${Math.round((w / room) * 100)}% of the width`
    }
    apply(ev)
    this.follow(ev, apply, (ok) => {
      this.pinned = true
      if (ok && Math.abs(w - w0) > 1) return this.setFig({ w: Math.round(w) }, 'size')
      fig.style.setProperty('--w', `${Math.round(w0)}px`)
      this.draw()
    })
  }
}
