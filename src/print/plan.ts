/**
 * How a page is arranged on paper: the order of its cells, their widths, sizes
 * of diagrams, what is left out. Kept per page on this computer. The notes
 * themselves are never touched by it.
 */
import type { Cell } from '../types'
import { readingRows } from './options'

export interface PlanRow {
  cells: string[]
  /** Share of the sheet's width for each cell; may add up to less than 1. */
  w: number[]
}

export interface CellPlan {
  hide?: boolean
  /** Starts on a new sheet. */
  brk?: boolean
  /** true: never split over two sheets; false: may be split; unset: short cells are kept whole. */
  keep?: boolean
  /** Size of everything in the cell, 1 = normal. */
  zoom?: number
  noTitle?: boolean
}

export interface FigPlan {
  /** Width in app pixels. */
  w?: number
  align?: 'left' | 'center' | 'right'
  hide?: boolean
  /** Dark and light swapped, for a figure drawn on black. */
  invert?: boolean
}

export interface PagePlan {
  rows?: PlanRow[]
  cells: Record<string, CellPlan>
  figs: Record<string, FigPlan>
}

export const emptyPlan = (): PagePlan => ({ cells: {}, figs: {} })

const key = (pageId: string) => `notes:print-plan:${pageId}`

export function loadPlan(pageId: string): PagePlan {
  try {
    const v = JSON.parse(localStorage.getItem(key(pageId)) || 'null')
    if (v && typeof v === 'object') return { rows: Array.isArray(v.rows) ? v.rows : undefined, cells: v.cells || {}, figs: v.figs || {} }
  } catch {
    /* as if never arranged */
  }
  return emptyPlan()
}

export function savePlan(pageId: string, p: PagePlan) {
  try {
    if (isEmptyPlan(p)) localStorage.removeItem(key(pageId))
    else localStorage.setItem(key(pageId), JSON.stringify(p))
  } catch {
    /* storage full: the arrangement lasts as long as the dialog */
  }
}

const bare = (o: object) => Object.values(o).every((v) => v === undefined || v === false || v === null)

export function isEmptyPlan(p: PagePlan) {
  return !p.rows && Object.values(p.cells).every((c) => bare(c) && c.keep === undefined) && Object.values(p.figs).every(bare)
}

/** Cells side by side narrower than this (app pixels) are hard to read: the row wraps instead. */
const MIN_COL = 300

/** Rows as the cells lie on the page; a row too crowded for the paper becomes several. */
export function autoRows(cells: Cell[], innerW: number): PlanRow[] {
  const out: PlanRow[] = []
  for (const row of readingRows(cells)) {
    let cur: Cell[] = []
    const fits = (list: Cell[]) => {
      const total = list.reduce((n, c) => n + c.w, 0)
      // A cell with ink over its text keeps its shape, so beside others it would only get tiny.
      return list.every((c) => (c.w / total) * innerW >= (c.strokes?.length && c.html ? c.w * 0.8 : Math.min(c.w * 0.85, MIN_COL)))
    }
    for (const c of row) {
      if (cur.length && !fits([...cur, c])) {
        out.push(evenRow(cur))
        cur = []
      }
      cur.push(c)
    }
    if (cur.length) out.push(evenRow(cur))
  }
  return out
}

function evenRow(cells: Cell[]): PlanRow {
  const total = cells.reduce((n, c) => n + Math.max(1, c.w), 0)
  return { cells: cells.map((c) => c.id), w: cells.map((c) => Math.max(1, c.w) / total) }
}

/** Drops gaps left by removed cells: the others take the room over. */
export function tidyRow(r: PlanRow): PlanRow {
  const sum = r.w.reduce((a, b) => a + b, 0)
  if (sum <= 1.0001) return r
  return { cells: r.cells, w: r.w.map((x) => x / sum) }
}

/** Every cell's place: the arrangement made by hand, with cells added to the page since slotted in. */
export function rowsFor(cells: Cell[], plan: PagePlan, innerW: number): PlanRow[] {
  const auto = autoRows(cells, innerW)
  if (!plan.rows) return auto
  const have = new Set(cells.map((c) => c.id))
  const rows: PlanRow[] = []
  for (const r of plan.rows) {
    const keep = r.cells.map((id, i) => ({ id, w: r.w[i] || 0.5 })).filter((x) => have.has(x.id))
    if (!keep.length) continue
    // A row that lost a cell spreads out again.
    const lost = keep.length < r.cells.length
    const sum = keep.reduce((n, x) => n + x.w, 0) || 1
    rows.push(tidyRow({ cells: keep.map((x) => x.id), w: keep.map((x) => (lost ? x.w / sum : x.w)) }))
  }
  const placed = new Set(rows.flatMap((r) => r.cells))
  const order = auto.flatMap((r) => r.cells)
  order.forEach((id, i) => {
    if (placed.has(id)) return
    let at = 0
    for (let k = i - 1; k >= 0; k--) {
      const j = rows.findIndex((r) => r.cells.includes(order[k]))
      if (j >= 0) {
        at = j + 1
        break
      }
    }
    rows.splice(at, 0, { cells: [id], w: [1] })
    placed.add(id)
  })
  return rows
}

/** Rows left to print once hidden cells are out. */
export function shownRows(rows: PlanRow[], plan: PagePlan): PlanRow[] {
  return rows
    .map((r) => {
      const keep = r.cells.map((id, i) => ({ id, w: r.w[i] })).filter((x) => !plan.cells[x.id]?.hide)
      if (keep.length === r.cells.length) return r
      const sum = keep.reduce((n, x) => n + x.w, 0) || 1
      return { cells: keep.map((x) => x.id), w: keep.map((x) => x.w / sum) }
    })
    .filter((r) => r.cells.length)
}

/* ------------------------------------------------------------------ moves */

const without = (rows: PlanRow[], id: string): PlanRow[] =>
  rows
    .map((r) => {
      const k = r.cells.indexOf(id)
      if (k < 0) return r
      const cells = r.cells.filter((x) => x !== id)
      const w = r.w.filter((_, i) => i !== k)
      const sum = w.reduce((a, b) => a + b, 0) || 1
      return { cells, w: w.map((x) => x / sum) }
    })
    .filter((r) => r.cells.length)

/** Puts a cell in a row of its own, before or after the row of `target`. */
export function moveToRow(rows: PlanRow[], id: string, target: string, side: 'before' | 'after'): PlanRow[] {
  const from = rows.find((r) => r.cells.includes(id))
  if (!from || (target === id && from.cells.length < 2)) return rows
  const out: PlanRow[] = []
  for (const r of rows) {
    const here = r.cells.includes(target)
    if (here && side === 'before') out.push({ cells: [id], w: [1] })
    out.push(r)
    if (here && side === 'after') out.push({ cells: [id], w: [1] })
  }
  // Take it out of its old place (the fresh single row stays).
  return out.map((r) => (r === from ? without([r], id)[0] : r)).filter((r): r is PlanRow => Boolean(r))
}

/** Puts a cell beside `target`, sharing its row evenly. */
export function moveBeside(rows: PlanRow[], id: string, target: string, side: 'left' | 'right'): PlanRow[] {
  if (id === target) return rows
  const base = without(rows, id)
  return base.map((r) => {
    const k = r.cells.indexOf(target)
    if (k < 0) return r
    const cells = [...r.cells]
    cells.splice(side === 'left' ? k : k + 1, 0, id)
    const n = cells.length
    const w = [...r.w.map((x) => (x * (n - 1)) / n)]
    w.splice(side === 'left' ? k : k + 1, 0, 1 / n)
    return tidyRow({ cells, w })
  })
}

/** One step up or down: past the neighbour row, or out of a shared row. */
export function nudge(rows: PlanRow[], id: string, dir: -1 | 1): PlanRow[] {
  const i = rows.findIndex((r) => r.cells.includes(id))
  if (i < 0) return rows
  if (rows[i].cells.length > 1) {
    const other = rows[i].cells.find((x) => x !== id)!
    return moveToRow(rows, id, other, dir < 0 ? 'before' : 'after')
  }
  const j = i + dir
  if (j < 0 || j >= rows.length) return rows
  return moveToRow(rows, id, rows[j].cells[0], dir < 0 ? 'before' : 'after')
}

export const setWidths = (rows: PlanRow[], id: string, w: number[]): PlanRow[] => rows.map((r) => (r.cells.includes(id) ? { cells: r.cells, w } : r))
