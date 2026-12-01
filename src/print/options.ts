/** What an export looks like, and small helpers the print code shares. */
import { toHex } from '../widgets/widget'
import type { Cell, Page, Stroke } from '../types'

export type PaperSize = 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5'

export interface Paper {
  pageSize: PaperSize
  landscape: boolean
  /** Inches on every side. */
  margin: number
  pageNumbers: boolean
  header?: string
}

export interface ExportOptions {
  layout: 'document' | 'canvas'
  theme: 'light' | 'app'
  paper: Paper
  pageTitles: boolean
  /** Notebook > section and the date under each page title. */
  pageInfo: boolean
  cellTitles: boolean
  /** A contents list first, when there is more than one page. */
  toc: boolean
  /** Each page starts on a new sheet. */
  pageBreaks: boolean
  /** Freehand ink drawn on the page (canvas layout) and drawings in cells. */
  ink: boolean
  /** Canvas layout: each page shrunk to fit on one sheet. */
  fitSheet: boolean
  /** Text size, 1 = as in the app. */
  scale: number
  /** The page's title at the top of every sheet. */
  runningTitle: boolean
  /** Short cells move to the next sheet whole instead of being split. */
  keepCells: boolean
  /** How cells are told apart: a line between cells side by side, a box around each, or only space. */
  cells: 'line' | 'box' | 'plain'
  /** A thin line between cells on top of each other. */
  dividers: boolean
  /** Diagrams and pictures relative to the text, 1 = as in the app. */
  figureScale: number
  /** Several pages: one file, or one file per page. */
  files: 'combined' | 'separate'
  /** Markdown: YAML front matter with the title, place and dates. */
  frontMatter: boolean
}

export const DEFAULT_EXPORT: ExportOptions = {
  layout: 'document',
  theme: 'light',
  paper: { pageSize: 'A4', landscape: false, margin: 0.6, pageNumbers: true },
  pageTitles: true,
  pageInfo: true,
  cellTitles: true,
  toc: true,
  pageBreaks: true,
  ink: true,
  fitSheet: false,
  scale: 0.9,
  runningTitle: false,
  keepCells: true,
  cells: 'line',
  dividers: false,
  figureScale: 1,
  files: 'combined',
  frontMatter: false,
}

/** Millimeters, portrait. */
export const PAPER_MM: Record<PaperSize, [number, number]> = {
  A4: [210, 297],
  Letter: [215.9, 279.4],
  Legal: [215.9, 355.6],
  A3: [297, 420],
  A5: [148, 210],
}

/** Space between cells side by side, in app pixels. */
export const GAP = 30

const PX = 96 / 25.4

/** The sheet and the area that is written on, in CSS pixels. */
export function paperPx(p: Paper, running = false) {
  const [a, b] = PAPER_MM[p.pageSize]
  const [mmW, mmH] = p.landscape ? [b, a] : [a, b]
  const m = p.margin * 96
  // Room for the header line and the page number, however small the margins are.
  const top = Math.max(m, p.header || running ? 42 : 0)
  const bottom = Math.max(m, p.pageNumbers ? 42 : 0)
  const w = mmW * PX
  const h = mmH * PX
  return { mmW, mmH, w, h, margin: m, top, bottom, innerW: w - 2 * m, innerH: h - top - bottom }
}

const PREFS_KEY = 'notes:export-options'

/** What was last chosen in the export dialog (the assistant exports the same way). */
export function savedExportOptions(): ExportOptions {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null')
    if (v && typeof v === 'object') return { ...DEFAULT_EXPORT, ...v, paper: { ...DEFAULT_EXPORT.paper, ...(v.paper || {}) } }
  } catch {
    /* fresh start */
  }
  return DEFAULT_EXPORT
}

export function saveExportOptions(o: ExportOptions) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(o))
  } catch {
    /* private window */
  }
}

export interface ExportItem {
  page: Page
  cells: Cell[]
  /** Notebook and sections above the page. */
  where: string[]
  /** Only some cells of the page. */
  partial: boolean
}

/* ------------------------------------------------------------------ helpers */

export const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export const safeFileName = (s: string) =>
  (s || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled'

export const fmtDate = (t: number) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '')

export const lum = (hex: string) => {
  const h = toHex(hex).slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Cells grouped into rows: cells whose heights overlap sit side by side,
 * the rest follow top to bottom. Rows read top to bottom, cells left to right.
 */
export function readingRows(cells: Cell[]): Cell[][] {
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x)
  const rows: { bottom: number; cells: Cell[] }[] = []
  for (const c of sorted) {
    const row = rows[rows.length - 1]
    // Joins the row when it starts well before the row ends (not just touching it).
    if (row && c.y < row.bottom - Math.min(40, c.h * 0.3) && !row.cells.some((o) => c.x < o.x + o.w - 8 && o.x < c.x + c.w - 8)) {
      row.cells.push(c)
      row.bottom = Math.max(row.bottom, c.y + c.h)
    } else rows.push({ bottom: c.y + c.h, cells: [c] })
  }
  return rows.map((r) => r.cells.sort((a, b) => a.x - b.x))
}

/** Bounds of a set of strokes. */
export function strokeBox(strokes: Stroke[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of strokes) {
    if (s.eraser) continue
    for (let i = 0; i < s.points.length; i += 2) {
      const pad = s.size / 2
      x0 = Math.min(x0, s.points[i] - pad)
      y0 = Math.min(y0, s.points[i + 1] - pad)
      x1 = Math.max(x1, s.points[i] + pad)
      y1 = Math.max(y1, s.points[i + 1] + pad)
    }
  }
  return x0 === Infinity ? null : { x0, y0, x1, y1 }
}

export function polylines(strokes: Stroke[], darken: boolean) {
  return strokes
    .filter((s) => !s.eraser && s.points.length >= 2)
    .map((s) => {
      const pts: string[] = []
      for (let i = 0; i < s.points.length; i += 2) pts.push(`${+s.points[i].toFixed(1)},${+s.points[i + 1].toFixed(1)}`)
      if (pts.length === 1) pts.push(pts[0])
      const color = darken && s.size <= 10 && lum(s.color) > 0.8 ? '#333333' : s.color
      return `<polyline points="${pts.join(' ')}" fill="none" stroke="${esc(color)}" stroke-width="${s.size}" stroke-linecap="round" stroke-linejoin="round"${s.size > 10 ? ' opacity="0.38"' : ''}/>`
    })
    .join('')
}

/** A drawing cropped to its strokes, as a standalone SVG. */
export function strokesSvg(strokes: Stroke[], darken = false): string | null {
  const b = strokeBox(strokes)
  if (!b) return null
  const pad = 4
  const w = Math.ceil(b.x1 - b.x0 + pad * 2)
  const h = Math.ceil(b.y1 - b.y0 + pad * 2)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${(b.x0 - pad).toFixed(1)} ${(b.y0 - pad).toFixed(1)} ${w} ${h}">${polylines(strokes, darken)}</svg>`
}
