/**
 * Real sheets. Content is laid out on a sheet of the exact paper size; what
 * does not fit is cut off at a good place (between blocks, list items, table
 * rows or lines of text, never through a diagram, a formula or a line) and
 * carries on at the top of the next sheet.
 */

import { GAP } from './options'

const HEAD = /^H[1-6]$/
const BLOCKS = 'p,div,ul,ol,li,blockquote,table,pre,h1,h2,h3,h4,h5,h6,figure,section,hr,details'
const ATOMS = '.pf,.pf-error,.katex-display,.ex-math-block,.hasink,.phead,.pt,img,svg,hr'

type Split = HTMLElement | 'done' | null

const rectOf = (el: Element) => el.getBoundingClientRect()

type Kind = 'atom' | 'table' | 'text' | 'side' | 'box'

function kindOf(el: HTMLElement): Kind {
  if (el.matches(ATOMS) || HEAD.test(el.tagName)) return 'atom'
  if (el.tagName === 'TABLE') return 'table'
  if (el.tagName === 'PRE') return 'text'
  const kids = el.children.length
  if (kids > 1 && /flex|grid/.test(getComputedStyle(el).display)) return 'side'
  if (kids && Array.from(el.children).some((k) => k.matches(BLOCKS) || k.matches(ATOMS))) return 'box'
  return 'text'
}

/** An empty copy of a block, for what carries on over the page: frames stay open at the cut. */
function carry(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(false) as HTMLElement
  c.removeAttribute('id')
  c.classList.add('cont')
  el.classList.add('more')
  return c
}

/** A heading, or a short label like "Circuit:", belongs with what follows it. */
function leadsIn(el: Element): boolean {
  if (HEAD.test(el.tagName) || el.matches('.pt,.phead')) return true
  if (el.tagName !== 'P') return false
  const t = (el.textContent || '').trim()
  if (!t) return false
  if (t.length < 80 && /:$/.test(t)) return true
  // A short line all in bold reads as a heading.
  const b = el.firstElementChild
  return t.length < 60 && Boolean(b) && /^(STRONG|B)$/.test(b!.tagName) && b!.textContent!.trim() === t
}

/**
 * Cuts `el` so that what stays ends at or above `lim` (screen y). Returns what
 * carries on, null when nothing of it may stay, 'done' when it fits after all.
 * `force`: it already has a sheet to itself, so something must stay.
 */
function split(el: HTMLElement, lim: number, force: boolean, full: number): Split {
  switch (kindOf(el)) {
    case 'atom':
      return force ? squeeze(el, lim, full) : null
    case 'table':
      return splitTable(el as HTMLTableElement, lim, force, full)
    case 'text':
      return splitText(el, lim - under(el), force)
    case 'side':
      return splitSide(el, lim, force, full)
    default:
      return splitBox(el, el.style.paddingBottom ? lim : lim - under(el), force, full)
  }
}

/** Room a frame (of a code block, a boxed cell) needs under its content. */
function under(el: HTMLElement): number {
  if (!el.matches('pre,blockquote,.boxed')) return 0
  const cs = getComputedStyle(el)
  return ((parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) * ((el as any).currentCSSZoom || 1)
}

/** Something that cannot be cut, alone on a sheet and still too tall. */
function squeeze(el: HTMLElement, lim: number, full: number): Split {
  const r = rectOf(el)
  const avail = lim - r.top
  if (avail < 30) return 'done'
  if (el.matches('.pf')) {
    const pic = el.firstElementChild as HTMLElement | null
    if (!pic) return 'done'
    const p = rectOf(pic)
    if (el.classList.contains('slice') || p.height > full * 1.9) return slice(el, pic, avail)
    const k = (avail - 2) / Math.max(1, r.height)
    el.style.setProperty('--w', `${Math.floor(pic.offsetWidth * k)}px`)
    return 'done'
  }
  const k = avail / Math.max(1, r.height)
  if (k < 1) el.style.zoom = String(Math.max(0.3, k * 0.995 * (parseFloat(el.style.zoom) || 1)))
  return 'done'
}

/** A very tall picture goes on over the next sheet instead of shrinking to nothing. */
function slice(el: HTMLElement, pic: HTMLElement, avail: number): Split {
  const z = rectOf(pic).width / (pic.offsetWidth || 1) || 1
  const total = pic.offsetHeight
  const from = -(parseFloat(pic.style.marginTop) || 0)
  let here = Math.floor(avail / z)
  // Between its lines and boxes, or else where the least is cut through.
  const cuts = el.dataset.cuts || ''
  if (cuts && total - from > here + 1) {
    const step = total / cuts.length
    let best = Infinity
    let at = here
    for (let i = Math.floor((from + here) / step) - 1; i * step > from + here * 0.5; i--) {
      const y = (i + 0.5) * step - from
      const cost = parseInt(cuts[i] || '0', 36) + (2.5 * (here - y)) / here
      if (cost < best) {
        best = cost
        at = y
      }
    }
    here = Math.round(at)
  }
  if (total - from <= here + 1) return 'done'
  const next = el.cloneNode(true) as HTMLElement
  el.classList.add('slice')
  pic.style.width = `${pic.offsetWidth}px`
  el.style.height = `${here}px`
  next.classList.add('slice', 'cont')
  const np = next.firstElementChild as HTMLElement
  np.style.width = pic.style.width
  np.style.marginTop = `${-(from + here)}px`
  next.style.height = `${total - from - here}px`
  return next
}

function splitBox(el: HTMLElement, lim: number, force: boolean, full: number): Split {
  const fits = new Set<HTMLElement>()
  for (let pass = 0; pass < 400; pass++) {
    const kids = Array.from(el.children) as HTMLElement[]
    const i = kids.findIndex((k) => {
      if (fits.has(k) || k.classList.contains('ex-ink')) return false
      const r = rectOf(k)
      return r.height > 0 && r.bottom > lim
    })
    if (i < 0) return 'done'
    let r = split(kids[i], lim, force && i === 0, full)
    let at = i
    if (r === null) {
      while (at > 0 && leadsIn(kids[at - 1])) at--
      if (at === 0 || kids.slice(0, at).every((k) => k.classList.contains('ex-ink') || rectOf(k).height === 0)) {
        if (!force) return null
        r = split(kids[i], lim, true, full)
        if (r === null) r = 'done'
        at = i
      }
      // Not one lone item of a list left behind.
      if (r === null && at === 1 && !force && /^[OU]L$/.test(el.tagName) && kids.length > 3) return null
    }
    if (r === 'done') {
      // As good as it gets (a hair of padding past the end, or made to fit): look at what follows.
      fits.add(kids[i])
      continue
    }
    const tail = carry(el)
    el.style.paddingBottom = ''
    if (el.tagName === 'OL') (tail as HTMLOListElement).start = ((el as HTMLOListElement).start || 1) + at
    if (r) {
      tail.append(r, ...kids.slice(i + 1))
    } else tail.append(...kids.slice(at))
    return tail
  }
  return 'done'
}

function splitSide(el: HTMLElement, lim: number, force: boolean, full: number): Split {
  const r = rectOf(el)
  // Things side by side belong together while they reasonably can.
  if (!force && r.height <= full * 0.55) return null
  const kids = Array.from(el.children) as HTMLElement[]
  // (Columns are stretched to the tallest: what counts is where their content ends.)
  const over = kids.filter((k) => deepBottom(k) > lim - under(k))
  const parts = new Map<HTMLElement, Split>()
  for (const k of over) parts.set(k, split(k, lim, force, full))
  const blocked = over.filter((k) => parts.get(k) === null)
  if (blocked.length === kids.length || (blocked.length && blocked.length === over.length && !force && r.height <= full)) return null
  if (![...parts.values()].some((p) => p !== 'done')) return 'done'
  const tail = carry(el)
  for (const k of kids) {
    const p = parts.get(k)
    if (p && p !== 'done') tail.append(p)
    else {
      // Ended here, or all of it goes on: nothing is cut, so nothing stays open.
      const fresh = !k.classList.contains('cont')
      const c = carry(k)
      k.classList.remove('more')
      if (p === null) {
        c.append(...Array.from(k.childNodes))
        if (fresh) c.classList.remove('cont')
        k.classList.add('void')
      }
      tail.append(c)
    }
  }
  // One cell ended here: the others take its room on the next sheet.
  if (el.classList.contains('pr')) {
    const left = (Array.from(tail.children) as HTMLElement[]).filter((c) => (c.textContent || '').trim() || c.querySelector('img,svg,hr'))
    if (left.length && left.length < tail.children.length) {
      const share = left.map((c) => Number(c.dataset.share) || 1 / left.length)
      const sum = share.reduce((a, b) => a + b, 0)
      left.forEach((c, i) => {
        c.dataset.share = String(share[i] / sum)
        c.style.width = `calc((100% - ${GAP * (left.length - 1)}px) * ${(share[i] / sum).toFixed(4)})`
      })
      tail.replaceChildren(...left)
    }
  }
  return tail
}

/** Where the content of a stretched column really ends. */
function deepBottom(el: HTMLElement): number {
  let b = -Infinity
  for (const k of Array.from(el.children)) b = Math.max(b, rectOf(k).bottom)
  return b === -Infinity ? rectOf(el).bottom : b
}

function splitTable(t: HTMLTableElement, lim: number, force: boolean, full: number): Split {
  const rows = Array.from(t.rows)
  let i = rows.findIndex((r) => rectOf(r).bottom > lim)
  if (i < 0) return 'done'
  let heads = 0
  while (heads < rows.length && rows[heads].cells.length && Array.from(rows[heads].cells).every((c) => c.tagName === 'TH')) heads++
  if (heads > 2 || heads === rows.length) heads = 0
  // Never through a cell that spans rows.
  for (let moved = true; moved; ) {
    moved = false
    for (let j = 0; j < i; j++)
      if (Array.from(rows[j].cells).some((c) => j + c.rowSpan > i)) {
        i = j
        moved = true
        break
      }
  }
  if (i <= heads) {
    if (!force) return null
    if (rows.length <= heads + 1) return squeezeTable(t, lim)
    const tall = rectOf(rows[i]).height > full * 0.9
    if (tall) return squeezeTable(t, lim)
    i = heads + 1
  }
  // Same column widths on both sheets.
  const z = (t as any).currentCSSZoom || 1
  const widths = Array.from(rows[0].cells).map((c) => Math.ceil(rectOf(c).width / z) + 1)
  const hold = (r: HTMLTableRowElement | undefined) => r && r.cells.length === widths.length && Array.from(r.cells).forEach((c, k) => (c.style.minWidth = c.style.width = `${widths[k]}px`))
  const tail = carry(t) as HTMLTableElement
  const cg = t.querySelector(':scope > colgroup')
  if (cg) tail.append(cg.cloneNode(true))
  const body = document.createElement('tbody')
  for (let k = 0; k < heads; k++) body.append(rows[k].cloneNode(true))
  body.append(...rows.slice(i))
  tail.append(body)
  hold(body.rows[0])
  hold(rows[0])
  return tail
}

function squeezeTable(t: HTMLElement, lim: number): Split {
  const r = rectOf(t)
  const k = (lim - r.top) / Math.max(1, r.height)
  if (k < 1) t.style.zoom = String(Math.max(0.35, k * 0.99))
  return 'done'
}

/* ------------------------------------------------------------------ lines of text */

interface Line {
  top: number
  bottom: number
  node: Node
  /** Text: which of the node's lines this one starts with. */
  ri: number
}

function linesOf(el: HTMLElement): Line[] {
  const doc = el.ownerDocument
  const range = doc.createRange()
  const lines: Line[] = []
  let cur: Line | null = null
  const add = (top: number, bottom: number, node: Node, ri: number) => {
    if (bottom - top < 1) return
    if (!cur || top >= cur.bottom - 3) {
      cur = { top, bottom, node, ri }
      lines.push(cur)
    } else {
      cur.bottom = Math.max(cur.bottom, bottom)
      cur.top = Math.min(cur.top, top)
    }
  }
  const w = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      if (n.nodeType === 1) {
        const e = n as HTMLElement
        if (e.matches('.ex-math,.katex,img,svg,input')) {
          const inner = e.querySelectorAll('.base')
          let top = Infinity
          let bottom = -Infinity
          for (const b of Array.from(inner.length ? inner : [e])) {
            const r = rectOf(b)
            top = Math.min(top, r.top)
            bottom = Math.max(bottom, r.bottom)
          }
          add(top, bottom, e, 0)
          return NodeFilter.FILTER_REJECT
        }
        return NodeFilter.FILTER_SKIP
      }
      return NodeFilter.FILTER_ACCEPT
    },
  })
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (!(n as Text).data) continue
    range.selectNodeContents(n)
    const rs = range.getClientRects()
    for (let i = 0; i < rs.length; i++) if (rs[i].width > 0 || rs.length === 1) add(rs[i].top, rs[i].bottom, n, i)
  }
  return lines
}

/** The first character of `t` at or below screen y. */
function charAt(t: Text, y: number): number {
  const range = t.ownerDocument.createRange()
  const topOf = (i: number): number => {
    for (let k = i; k < Math.min(t.length, i + 12); k++) {
      range.setStart(t, k)
      range.setEnd(t, k + 1)
      const rs = range.getClientRects()
      if (rs.length) return rs[rs.length - 1].top
    }
    return Infinity
  }
  let lo = 0
  let hi = t.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (topOf(mid) >= y - 2) hi = mid
    else lo = mid + 1
  }
  return lo
}

function splitText(el: HTMLElement, lim: number, force: boolean): Split {
  const lines = linesOf(el)
  const n = lines.length
  // An empty line that falls over the end of the sheet is not needed on paper.
  if (!n && el.tagName === 'P') {
    el.style.display = 'none'
    return 'done'
  }
  let L = lines.findIndex((l) => l.bottom > lim)
  if (L < 0) return 'done'
  if (!force) {
    // No single line left behind or sent ahead.
    if (n < 4) return null
    if (n - L < 2) L = n - 2
    if (L < 2) return null
  } else if (L === 0) {
    if (n < 2) return 'done'
    L = 1
  }
  const at = lines[L]
  const range = el.ownerDocument.createRange()
  if (at.node.nodeType === 3) range.setStart(at.node, charAt(at.node as Text, at.top))
  else range.setStartBefore(at.node)
  range.setEnd(el, el.childNodes.length)
  const rest = range.extractContents()
  if (!rest.textContent?.trim() && !(rest as DocumentFragment).querySelector?.('img,.katex')) return 'done'
  const tail = carry(el)
  tail.append(rest)
  return tail
}

/* ------------------------------------------------------------------ sheets */

export interface SheetParts {
  sheet: HTMLElement
  body: HTMLElement
}

export class Flow {
  sheets: HTMLElement[] = []
  private body: HTMLElement | null = null

  constructor(
    private make: () => SheetParts,
    private work: HTMLElement,
    /** Height to fill on each sheet, in screen pixels. */
    private full: number,
    private keepSmall: boolean,
  ) {}

  /** Starts a sheet. */
  open() {
    const p = this.make()
    this.work.replaceChildren(p.sheet)
    this.sheets.push(p.sheet)
    this.body = p.body
  }

  get empty() {
    return !this.body || !this.body.childElementCount
  }

  /** How much of the last sheet is used, 0 to 1. */
  fill() {
    if (!this.body) return 1
    const top = rectOf(this.body).top
    let m = top
    for (const k of Array.from(this.body.children)) m = Math.max(m, rectOf(k).bottom)
    return (m - top) / this.full
  }

  private limit() {
    return rectOf(this.body!).top + this.full + 0.5
  }

  place(el: HTMLElement, o: { brk?: boolean; keep?: boolean } = {}) {
    if (!this.body || (o.brk && !this.empty)) this.open()
    this.body!.append(el)
    fitWide(el)
    for (let guard = 0; guard < 600; guard++) {
      const lim = this.limit()
      const r = rectOf(el)
      if (Math.min(r.bottom, r.top + r.height) <= lim) return
      const before = Array.from(this.body!.children).filter((k) => k !== el)
      const alone = before.every((k) => k.classList.contains('phead'))
      const whole = o.keep === true ? r.height <= this.full : o.keep !== false && this.keepSmall && r.height <= this.full * 0.3
      if (!alone && whole) {
        this.toNext(el)
        continue
      }
      const tail: Split = !alone && lim - r.top < 44 ? null : split(el, lim, alone, this.full)
      if (tail === 'done') return
      if (tail) {
        // What goes on reaches the end of the sheet, so its frame visibly runs over.
        if (el.matches('.pr')) el.style.minHeight = `${Math.max(0, Math.floor((lim - 1 - rectOf(el).top) / ((el as any).currentCSSZoom || 1)))}px`
        tail.style.minHeight = ''
        this.open()
        this.body!.append(tail)
        el = tail
        continue
      }
      if (alone) return
      this.toNext(el)
    }
  }

  /** Moves the last block to a fresh sheet, with the heading over it. */
  private toNext(el: HTMLElement) {
    const prev = el.previousElementSibling
    const head = prev && prev.classList.contains('phead') ? prev : null
    el.remove()
    head?.remove()
    this.open()
    if (head) this.body!.append(head)
    this.body!.append(el)
  }
}

/** Formulas, tables and inked cells wider than their column shrink to fit it. */
export function fitWide(root: HTMLElement) {
  const math: [HTMLElement, number][] = []
  const zoom: [HTMLElement, number][] = []
  root.querySelectorAll<HTMLElement>('.ex-math-block').forEach((m) => {
    const room = m.clientWidth
    let need = m.scrollWidth
    if (need <= room + 1) {
      // Centered formulas run out on both sides: measure the formula itself.
      const bases = m.querySelectorAll('.base')
      if (bases.length) {
        const z = rectOf(m).width / (m.offsetWidth || 1) || 1
        let l = Infinity
        let r = -Infinity
        bases.forEach((b) => {
          const q = rectOf(b)
          l = Math.min(l, q.left)
          r = Math.max(r, q.right)
        })
        need = (r - l) / z
      }
    }
    if (room > 20 && need > room + 1) math.push([m, Math.max(0.4, (room / need) * 0.985)])
  })
  root.querySelectorAll<HTMLElement>('table').forEach((t) => {
    if (t.parentElement?.closest('table')) return
    const host = t.parentElement!
    const room = host.clientWidth
    const need = Math.max(t.offsetWidth, t.scrollWidth)
    if (room > 20 && need > room + 1) zoom.push([t, Math.max(0.4, (room / need) * 0.99)])
  })
  root.querySelectorAll<HTMLElement>('.inked').forEach((c) => {
    if (c.dataset.ready) return
    c.dataset.ready = '1'
    const host = getComputedStyle(c.parentElement!)
    const room = c.parentElement!.clientWidth - parseFloat(host.paddingLeft) - parseFloat(host.paddingRight)
    const need = settleInk(c)
    if (room > 20 && need > room) zoom.push([c, room / need])
  })
  for (const [m, k] of math) m.style.fontSize = `${(k * 100).toFixed(1)}%`
  for (const [t, k] of zoom) t.style.zoom = String(+(k * (parseFloat(t.style.zoom) || 1)).toFixed(3))
}

/**
 * Ink drawn over a text cell: the cell keeps the width it was drawn at, and
 * each stroke joins the block it lies on, so the cell can go on over sheets
 * with its ink in place. Returns the width it needs.
 */
function settleInk(c: HTMLElement): number {
  const all = c.querySelector<SVGElement>(':scope > svg.whole')
  const body = c.querySelector<HTMLElement>(':scope > .ProseMirror')
  const full = Number(c.dataset.w) || c.offsetWidth
  if (!all || !body) return full
  const z = rectOf(c).width / (c.offsetWidth || 1) || 1
  const C = rectOf(c)
  // Room on the right that holds nothing need not be printed.
  const range = c.ownerDocument.createRange()
  range.selectNodeContents(body)
  let right = 0
  for (const r of Array.from(range.getClientRects())) right = Math.max(right, (r.right - C.left) / z)
  const strokes = Array.from(all.children) as SVGGraphicsElement[]
  const boxes = strokes.map((s) => s.getBBox())
  for (const b of boxes) right = Math.max(right, b.x + b.width)
  const kids = (Array.from(body.children) as HTMLElement[]).filter((k) => k.tagName !== 'HR')
  const spots = kids.map((k) => {
    const r = rectOf(k)
    return { k, top: (r.top - C.top) / z, bottom: (r.bottom - C.top) / z, left: (r.left - C.left) / z }
  })
  if (!spots.length) return full
  const groups = new Map<HTMLElement, { at: (typeof spots)[number]; list: Element[] }>()
  strokes.forEach((s, i) => {
    const y = boxes[i].y + boxes[i].height / 2
    let best = spots[0]
    let d = Infinity
    for (const p of spots) {
      const q = y < p.top ? p.top - y : y > p.bottom ? y - p.bottom : 0
      if (q < d) {
        d = q
        best = p
      }
    }
    const g = groups.get(best.k) || { at: best, list: [] }
    g.list.push(s)
    groups.set(best.k, g)
  })
  for (const { at, list } of groups.values()) {
    const svg = all.cloneNode(false) as SVGElement
    svg.setAttribute('class', 'ex-ink')
    svg.setAttribute('style', `left:${-at.left}px;top:${-at.top}px`)
    svg.append(...list)
    at.k.classList.add('hasink')
    at.k.append(svg)
  }
  all.remove()
  // Ink under the last line keeps its room.
  const deepest = Math.max(...boxes.map((b) => b.y + b.height))
  const last = (rectOf(body).bottom - C.top) / z
  if (deepest > last) body.style.paddingBottom = `${Math.ceil(deepest - last + 6)}px`
  // Placed: the room around it in the app is not needed on paper.
  const inset = parseFloat(getComputedStyle(c).paddingLeft) || 0
  c.style.width = `${full - 2 * inset}px`
  c.style.padding = '0'
  const need = right > 40 && right < full * 0.94 ? Math.ceil(right - inset) + 4 : full - 2 * inset
  return need
}

/* ------------------------------------------------------------------ "as on page": cuts without moving anything */

/** The last y at or above `lim` where nothing of `el` is cut through. */
export function cutAt(el: HTMLElement, lim: number, full: number): number {
  const r = rectOf(el)
  if (r.bottom <= lim || r.top >= lim || r.height < 1) return lim
  const kind = kindOf(el)
  const free = (y: number) => (lim - y > full * 0.7 ? lim : y)
  if (kind === 'atom') return free(r.top)
  if (kind === 'text') {
    const l = linesOf(el).find((x) => x.bottom > lim)
    return !l || l.top >= lim ? lim : free(l.top)
  }
  let y = lim
  const parts = kind === 'table' ? Array.from((el as HTMLTableElement).rows) : (Array.from(el.children) as HTMLElement[])
  for (const k of parts) {
    if (k.classList.contains('ex-ink')) continue
    const q = rectOf(k)
    if (q.bottom <= lim || q.top >= lim) continue
    y = Math.min(y, kind === 'table' ? free(q.top) : cutAt(k as HTMLElement, lim, full))
  }
  return y
}
