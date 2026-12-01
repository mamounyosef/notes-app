/**
 * Export and print: the pages to export, Markdown, and the bridge to the
 * desktop app. The sheets themselves (PDF, printer, HTML, preview) are laid
 * out by the print engine in src/print.
 */
import { storage } from './storage'
import { pathTo, useStore } from '../store'
import type { Cell, Page, TreeNode } from '../types'
import { fromBase64, kindOf, type WidgetKind } from '../widgets/widget'
import { htmlToMarkdown } from '../editor/markdown'
import { printHtml } from '../print/engine'
import { autoRows, loadPlan, rowsFor, shownRows, type PagePlan } from '../print/plan'
import { fmtDate, safeFileName, strokesSvg, type ExportItem, type ExportOptions, type Paper } from '../print/options'

export * from '../print/options'

/** Pages at and below a node, top to bottom, leaving out archived ones. */
export function pagesUnder(n: TreeNode): string[] {
  if (n.archived) return []
  const own = n.kind === 'page' ? [n.id] : []
  return [...own, ...n.children.flatMap(pagesUnder)]
}

/* ------------------------------------------------------------------ what to export */

/** The pages (fresh from disk, or as open with unsaved typing), in the order given. */
export async function loadItems(pageIds: string[], cellIds?: string[]): Promise<ExportItem[]> {
  const st = useStore.getState()
  const out: ExportItem[] = []
  for (const id of pageIds) {
    let page: Page | null = st.activePageId === id && st.page ? st.page : null
    if (!page) {
      try {
        page = (await storage.readPage(id)).data
      } catch {
        page = null
      }
    }
    if (!page) continue
    const keep = cellIds?.length ? new Set(cellIds) : null
    const cells = page.cells.filter((c) => (keep ? keep.has(c.id) : !c.conflict || c.conflict.reason !== 'deleted-elsewhere'))
    const where = pathTo(st.workspace.tree, id).slice(0, -1).map((n) => n.title)
    out.push({ page, cells, where, partial: Boolean(keep) })
  }
  return out
}

/** The arrangement made by hand for each page, if any. */
export const plansFor = (items: ExportItem[]): Map<string, PagePlan> => new Map(items.map((i) => [i.page.id, loadPlan(i.page.id)]))

/** Cells in the order they print in, without the ones left out. */
function printOrder(it: ExportItem): Cell[] {
  const plan = loadPlan(it.page.id)
  const rows = plan.rows ? rowsFor(it.cells, plan, 750) : autoRows(it.cells, 1e6)
  const byId = new Map(it.cells.map((c) => [c.id, c]))
  return shownRows(rows, plan).flatMap((r) => r.cells.map((id) => byId.get(id)!))
}

/** One printable HTML document for all the items: finished sheets, nothing left to run. */
export function buildHtml(items: ExportItem[], o: ExportOptions, opts: { title?: string; standalone?: boolean } = {}): Promise<string> {
  const title = opts.title || (items.length === 1 ? items[0].page.title : `${items.length} pages`) || 'Notes'
  return printHtml(items, o, { title, inline: opts.standalone && exporter ? (urls) => exporter!.inline(urls) : undefined }, plansFor(items))
}

/* ------------------------------------------------------------------ Markdown */

export interface MdFile {
  name: string
  text: string
}

export interface MdBundle {
  files: MdFile[]
  /** Pictures from the notes folder to copy into assets/. */
  assets: string[]
  /** Drawings made here, written into assets/. */
  drawings: MdFile[]
}

const FENCE: Record<WidgetKind, string> = { html: 'html', mermaid: 'mermaid', wavedrom: 'wavedrom', chart: 'chart', kmap: 'kmap', graphviz: 'dot', tikz: 'tikz' }

function cellMarkdown(c: Cell, o: ExportOptions, assets: Set<string>, drawings: MdFile[], assetDir: string): string {
  const title = o.cellTitles && c.title?.trim() ? `## ${c.title.trim()}\n\n` : ''
  let md = ''
  if (c.html) {
    const doc = new DOMParser().parseFromString(`<div id="r">${c.html}</div>`, 'text/html')
    const root = doc.getElementById('r')!
    root.querySelectorAll<HTMLElement>('div[data-html-embed]').forEach((el) => {
      const kind = kindOf(el.getAttribute('data-kind'))
      let src = ''
      try {
        src = fromBase64(el.getAttribute('data-html-src') || '')
      } catch {
        /* empty block */
      }
      const pre = doc.createElement('pre')
      const code = doc.createElement('code')
      code.className = `language-${FENCE[kind]}`
      code.textContent = src.replace(/\n+$/, '')
      pre.appendChild(code)
      el.replaceWith(pre)
    })
    root.querySelectorAll('img').forEach((img) => {
      const src = img.getAttribute('src') || ''
      const m = src.match(/^asset:\/\/local\/(.+)$/)
      if (m) {
        const name = decodeURIComponent(m[1]).split(/[\\/]/).pop()!
        assets.add(name)
        img.setAttribute('src', `${assetDir}/${encodeURI(name)}`)
      }
      if (!img.getAttribute('alt')) img.setAttribute('alt', 'image')
    })
    md = htmlToMarkdown(root.innerHTML)
  }
  if (o.ink && c.strokes?.length) {
    const svg = strokesSvg(c.strokes)
    if (svg) {
      const name = `drawing-${c.id}.svg`
      drawings.push({ name, text: svg })
      md += `${md ? '\n\n' : ''}![Drawing](${assetDir}/${name})`
    }
  }
  return (title + md).trim()
}

function pageMd(it: ExportItem, o: ExportOptions, assets: Set<string>, drawings: MdFile[], level = 1, assetDir = 'assets'): string {
  const { page } = it
  const lines: string[] = []
  if (o.frontMatter && level === 1) {
    const q = (s: string) => JSON.stringify(s)
    lines.push('---', `title: ${q(page.title || 'Untitled page')}`)
    if (it.where.length) lines.push(`location: ${q(it.where.join(' / '))}`)
    if (page.createdAt) lines.push(`created: ${new Date(page.createdAt).toISOString()}`)
    if (page.updatedAt) lines.push(`updated: ${new Date(page.updatedAt).toISOString()}`)
    lines.push('---', '')
  }
  const h = '#'.repeat(level)
  if (o.pageTitles) lines.push(`${h} ${page.title || 'Untitled page'}`, '')
  if (o.pageInfo && (it.where.length || page.updatedAt)) lines.push(`*${[it.where.join(' › '), fmtDate(page.updatedAt)].filter(Boolean).join(' · ')}*`, '')
  const blocks = printOrder(it)
    .map((c) => {
      let md = cellMarkdown(c, o, assets, drawings, assetDir)
      // Cell titles sit one level under the page title.
      if (level > 1) md = md.replace(/^(#{1,5}) /gm, (_m, hs) => `${'#'.repeat(Math.min(6, hs.length + level - 1))} `)
      return md
    })
    .filter(Boolean)
  lines.push(blocks.join('\n\n'))
  if (o.ink && !it.partial && page.strokes?.length) {
    const svg = strokesSvg(page.strokes)
    if (svg) {
      const name = `page-drawing-${page.id}.svg`
      drawings.push({ name, text: svg })
      lines.push('', `![Drawing on the page](${assetDir}/${name})`)
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

const slug = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-')

/** Markdown files for the items: one combined file, or one per page. */
export function buildMarkdown(items: ExportItem[], o: ExportOptions, combinedName: string): MdBundle {
  const assets = new Set<string>()
  const drawings: MdFile[] = []
  const files: MdFile[] = []
  if (o.files === 'separate' || items.length === 1) {
    const used = new Set<string>()
    for (const it of items) {
      let base = safeFileName(it.page.title || 'Untitled page')
      for (let n = 2; used.has(base.toLowerCase()); n++) base = `${safeFileName(it.page.title)} (${n})`
      used.add(base.toLowerCase())
      files.push({ name: `${base}.md`, text: pageMd(it, o, assets, drawings) })
    }
  } else {
    const parts: string[] = [`# ${combinedName}`, '']
    if (o.toc) {
      parts.push('## Contents', '', ...items.map((it, i) => `${i + 1}. [${it.page.title || 'Untitled page'}](#${slug(it.page.title || 'Untitled page')})`), '')
    }
    for (const it of items) parts.push('---', '', pageMd(it, { ...o, frontMatter: false, pageTitles: true }, assets, drawings, 2))
    files.push({ name: `${safeFileName(combinedName)}.md`, text: parts.join('\n').replace(/\n{3,}/g, '\n\n') })
  }
  return { files, assets: [...assets], drawings }
}

/* ------------------------------------------------------------------ desktop bridge */

export interface PrinterInfo {
  name: string
  label: string
  isDefault: boolean
}

export interface PrintHow {
  /** Straight to this printer; without it the system's own dialog opens. */
  printer?: string
  copies?: number
  /** Both sides of the paper: turned on the long or the short edge. */
  duplex?: 'simplex' | 'longEdge' | 'shortEdge'
  color?: boolean
  /** Sheets on one paper page. */
  perPage?: number
}

export interface Exporter {
  saveDialog(name: string, ext: string, label: string): Promise<string | null>
  pickFolder(): Promise<string | null>
  pdf(html: string, paper: Paper, out: string): Promise<{ ok: boolean; error?: string }>
  print(html: string, paper: Paper, how?: PrintHow): Promise<{ ok: boolean; error?: string }>
  /** Printers on this computer. */
  printers(): Promise<PrinterInfo[]>
  /** Pictures and fonts as data links, for a file that stands alone. */
  inline(urls: string[]): Promise<Record<string, string>>
  writeText(out: string, content: string): Promise<boolean>
  copyAssets(names: string[], dir: string): Promise<number>
  reveal(p: string): Promise<void>
  open(p: string): Promise<string>
  resolvePath(p: string): Promise<string>
}

/** A file name per page, numbered when two pages share a title. */
export function fileNameFor(it: ExportItem, all: ExportItem[]) {
  const base = safeFileName(it.page.title || 'Untitled page')
  const same = all.filter((x) => safeFileName(x.page.title || 'Untitled page').toLowerCase() === base.toLowerCase())
  return same.length > 1 ? `${base} (${same.indexOf(it) + 1})` : base
}

/**
 * Writes the items straight to a place (no dialogs): `target` is a file, or a
 * folder the files go into. Returns the files written.
 */
export async function exportToPath(items: ExportItem[], o: ExportOptions, format: 'pdf' | 'md' | 'html', target: string, name: string): Promise<string[]> {
  const ex = exporter
  if (!ex) throw new Error('Saving files works only in the desktop app.')
  const ext = format === 'md' ? 'md' : format
  const isFile = /\.(pdf|md|markdown|html?)$/i.test(target)
  const separate = o.files === 'separate' && items.length > 1
  const dir = isFile ? dirOf(target) : target
  const written: string[] = []
  if (format === 'md') {
    const bundle = buildMarkdown(items, o, name)
    for (const f of bundle.files) {
      const out = isFile && bundle.files.length === 1 ? target : joinPath(dir, f.name)
      await ex.writeText(out, f.text)
      written.push(out)
    }
    const assetDir = joinPath(dir, 'assets')
    if (bundle.assets.length) await ex.copyAssets(bundle.assets, assetDir)
    for (const d of bundle.drawings) await ex.writeText(joinPath(assetDir, d.name), d.text)
    return written
  }
  const groups = separate ? items.map((it) => ({ list: [it], file: joinPath(dir, `${fileNameFor(it, items)}.${ext}`) })) : [{ list: items, file: isFile ? target : joinPath(dir, `${safeFileName(name)}.${ext}`) }]
  for (const g of groups) {
    const html = await buildHtml(g.list, o, { title: g.list.length === 1 ? g.list[0].page.title : name, standalone: format === 'html' })
    if (format === 'html') await ex.writeText(g.file, html)
    else {
      const r = await ex.pdf(html, o.paper, g.file)
      if (!r.ok) throw new Error(r.error || 'PDF failed')
    }
    written.push(g.file)
  }
  return written
}

/** The name for a set of pages: the page title, the section they share, or a count. */
export function exportName(items: ExportItem[]) {
  if (!items.length) return 'Notes'
  if (items.length === 1) return items[0].page.title || 'Untitled page'
  const places = new Set(items.map((i) => i.where.join(' › ')))
  if (places.size === 1 && items[0].where.length) return items[0].where[items[0].where.length - 1]
  return `Notes (${items.length} pages)`
}

export const exporter: Exporter | null = (window as any).notes?.exporter || null

export const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}${dir.includes('\\') ? '\\' : '/'}${name}`
export const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '')
