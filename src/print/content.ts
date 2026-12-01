/** Cells made ready for paper: math drawn, code colored, diagrams as pictures, colors readable on white. */
import katex from 'katex'
import { lowlight } from 'lowlight'
import { useStore } from '../store'
import type { Cell } from '../types'
import { currentTheme, fromBase64, kindOf, mix, toHex, type WidgetTheme } from '../widgets/widget'
import { stripMathDelimiters } from '../editor/math'
import { figure, hash, imageSize } from './figures'
import { GAP, esc, lum, paperPx, polylines, strokesSvg, type ExportOptions } from './options'

const LIGHT_PALETTE = ['#3b6fe0', '#c94f5a', '#b07d10', '#3f8f2f', '#2a7fc4', '#9147bb', '#20909e', '#c0692a']

export function widgetTheme(o: ExportOptions): WidgetTheme {
  const t = currentTheme()
  if (o.theme === 'app') return t
  return { ...t, dark: false, bg: '#ffffff', text: '#1e1e1e', dim: '#5c5c5c', faint: '#8a8a8a', line: '#d4d4d4', palette: LIGHT_PALETTE }
}

/* ------------------------------------------------------------------ code and math */

/** lowlight's tree as HTML. */
function hastHtml(node: any): string {
  if (!node) return ''
  if (node.type === 'text') return esc(node.value)
  const inner = (node.children || []).map(hastHtml).join('')
  if (node.type === 'element') {
    const cls = (node.properties?.className || []).join(' ')
    return `<${node.tagName}${cls ? ` class="${esc(cls)}"` : ''}>${inner}</${node.tagName}>`
  }
  return inner
}

function highlight(code: string, lang: string) {
  try {
    if (lang && lowlight.registered(lang)) return hastHtml(lowlight.highlight(lang, code))
  } catch {
    /* plain below */
  }
  return esc(code)
}

const texDone = new Map<string, string>()
function tex(src: string, display: boolean) {
  const k = (display ? 'd' : 'i') + src
  let h = texDone.get(k)
  if (h === undefined) {
    try {
      h = katex.renderToString(src, { displayMode: display, throwOnError: false, output: 'html' })
    } catch {
      h = esc(src)
    }
    texDone.set(k, h)
    if (texDone.size > 4000) texDone.delete(texDone.keys().next().value!)
  }
  return h
}

/* ------------------------------------------------------------------ a cell */

/** A figure with room to spare grows up to this much, as in the app. */
const FIGURE_GROW = 1.4
/** About the width of an A4 sheet at the usual settings, in app pixels. */
const PAPER_ROOM = 760
/** Labels in a figure come out no bigger than this, and shrinking them for it stops at the smaller one. */
const TEXT_MAX = 17
const TEXT_MIN = 10

const figHtml = (id: string, src: string, w: number, ratio: number, align: string, what: string, cuts?: string) =>
  `<div class="pf"${cuts ? ` data-cuts="${cuts}"` : ''} data-fig="${esc(id)}" data-what="${what}" data-w="${Math.round(w)}" data-r="${ratio.toFixed(5)}" data-align="${esc(align)}"><img alt="" src="${esc(src)}"></div>`

const bodyDone = new Map<string, Promise<string>>()

/** The inside of a text cell. Remembered, so changing the layout never draws it again. */
export function cellBody(c: Cell, o: ExportOptions, wt: WidgetTheme): Promise<string> {
  const k = `${c.id}|${hash(c.html || '')}|${c.w}|${o.theme}|${o.theme === 'app' ? wt.bg + wt.text : ''}`
  let p = bodyDone.get(k)
  if (!p) {
    p = makeBody(c, o, wt)
    bodyDone.set(k, p)
    p.catch(() => bodyDone.delete(k))
    if (bodyDone.size > 600) bodyDone.delete(bodyDone.keys().next().value!)
  }
  return p
}

async function makeBody(c: Cell, o: ExportOptions, wt: WidgetTheme): Promise<string> {
  const doc = new DOMParser().parseFromString(`<div id="r">${c.html || ''}</div>`, 'text/html')
  const root = doc.getElementById('r')!
  const room = Math.max(160, c.w - 2 * (useStore.getState().settings.cellPadding || 12))

  root.querySelectorAll('script, style, link, iframe, object, embed, meta, base, form').forEach((n) => n.remove())
  root.querySelectorAll('*').forEach((el) => {
    for (const a of Array.from(el.attributes)) if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name)
  })

  root.querySelectorAll<HTMLElement>('[data-latex]').forEach((el) => {
    const display = el.tagName === 'DIV'
    el.innerHTML = tex(stripMathDelimiters(el.getAttribute('data-latex') || ''), display)
    el.classList.add(display ? 'ex-math-block' : 'ex-math')
  })

  root.querySelectorAll<HTMLElement>('pre').forEach((pre) => {
    const code = pre.querySelector('code')
    const lang = (code?.className.match(/language-([\w+-]+)/) || [])[1] || pre.getAttribute('data-language') || ''
    const text = code ? code.textContent || '' : pre.textContent || ''
    pre.classList.add('code-block')
    pre.innerHTML = `<code class="hljs${lang ? ` language-${esc(lang)}` : ''}">${highlight(text.replace(/\n$/, ''), lang)}</code>`
  })

  // Diagrams and pictures get an id that stays the same while the note around them changes.
  const seen = new Map<string, number>()
  const idOf = (src: string) => {
    const h = hash(src)
    const n = (seen.get(h) || 0) + 1
    seen.set(h, n)
    return `${c.id}:${h}${n > 1 ? `.${n}` : ''}`
  }

  await Promise.all(
    Array.from(root.querySelectorAll<HTMLElement>('div[data-html-embed]')).map(async (el) => {
      const kind = kindOf(el.getAttribute('data-kind'))
      const src = fromBase64(el.getAttribute('data-html-src') || '')
      const id = idOf(src)
      const align = el.getAttribute('data-align') || el.style.textAlign || 'left'
      const stored = Number(el.getAttribute('data-width')) || 0
      // Never wider than paper: what stretches is drawn at the width it prints at, so its text stays readable.
      const f = await figure(kind, src, wt, Math.min(room, PAPER_ROOM))
      const box = doc.createElement('div')
      if (f.error) box.innerHTML = `<div class="pf-error">This block could not be drawn: ${esc(f.error)}</div>`
      else {
        let w = stored || f.w
        if (!stored && kind !== 'html' && kind !== 'chart' && f.w < room) w = Math.min(room, f.w * FIGURE_GROW)
        // Its labels about as big as the text around it: a gate symbol need not fill the sheet.
        if (!stored && f.text > 0) {
          const t = f.text * (w / f.w)
          const s = f.small * (w / f.w)
          if (t > TEXT_MAX) w = Math.max(140, w * Math.max(TEXT_MAX / t, s > 0 ? Math.min(1, TEXT_MIN / s) : 0))
        }
        box.innerHTML = figHtml(id, f.url, w, f.w / f.h, align, 'diagram', f.cuts)
      }
      el.replaceWith(box.firstElementChild!)
    }),
  )

  await Promise.all(
    Array.from(root.querySelectorAll('img'))
      .filter((img) => !img.closest('.pf'))
      .map(async (img) => {
        const src = img.getAttribute('src') || ''
        if (!src) return img.remove()
        const id = idOf(src)
        const s = await imageSize(src)
        const set = parseFloat(img.getAttribute('width') || img.style.width || '') || 0
        const align = img.style.textAlign || 'left'
        const box = doc.createElement('div')
        box.innerHTML = s
          ? figHtml(id, src, set || Math.min(s.w, 800), s.w / s.h, align, 'picture')
          : `<div class="pf-error">A picture is missing here.</div>`
        const host = img.parentElement && img.parentElement !== root && /^(P|SPAN|A)$/.test(img.parentElement.tagName) && !img.parentElement.textContent?.trim() ? img.parentElement : img
        host.replaceWith(box.firstElementChild!)
      }),
  )

  // Light paper: text picked for a dark screen would vanish on white.
  if (o.theme === 'light') {
    root.querySelectorAll<HTMLElement>('[style*="color"]').forEach((el) => {
      const col = el.style.color
      if (col && lum(col) > 0.72) el.style.color = mix(toHex(col), '#000000', 0.55)
    })
  }

  // Text as the editor shows it: blank paragraphs keep their line, line ends in the stored HTML are only spaces.
  const walk = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const loose: Text[] = []
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const p = n.parentElement!
    if (p.closest('pre, .katex')) continue
    if (!n.data.trim() && /\n/.test(n.data) && !/^(P|SPAN|STRONG|EM|A|CODE|H[1-6]|MARK|U|S)$/.test(p.tagName)) loose.push(n)
    else if (n.data.includes('\n')) n.data = n.data.replace(/\s*\n\s*/g, ' ')
  }
  loose.forEach((n) => n.remove())
  root.querySelectorAll('p, h1, h2, h3, h4').forEach((p) => {
    if (!p.childNodes.length) p.appendChild(doc.createElement('br'))
  })
  const blank = (e: Element | null) => Boolean(e && e.tagName === 'P' && !(e.textContent || '').trim() && !e.querySelector('img, .katex, .pf'))
  while (blank(root.lastElementChild)) root.lastElementChild!.remove()
  while (blank(root.firstElementChild)) root.firstElementChild!.remove()
  // A run of blank lines is one gap on paper.
  let el = root.firstElementChild
  while (el) {
    const next = el.nextElementSibling
    if (blank(el) && blank(next)) el.remove()
    el = next
  }
  // Boxes in a list that is ticked show ticked.
  root.querySelectorAll<HTMLElement>('li[data-checked="true"] input').forEach((i) => i.setAttribute('checked', ''))
  return root.innerHTML
}

/** Room the app keeps at the top of a cell for its handle: ink is placed from the cell's corner. */
const CHROME = 20

/** One cell as a block of the document. `at`: where it sits on the page (the "as on page" layout). */
export async function cellHtml(c: Cell, o: ExportOptions, wt: WidgetTheme, opts: { noTitle?: boolean; abs?: boolean } = {}): Promise<string> {
  const title = o.cellTitles && !opts.noTitle && c.showTitle && c.title?.trim() ? `<h2 class="pt">${esc(c.title)}</h2>` : ''
  const light = o.theme === 'light'
  const inkOnly = c.kind === 'ink' || (!c.html && Boolean(c.strokes?.length))
  let body = ''
  if (inkOnly) {
    const svg = o.ink && c.strokes?.length ? strokesSvg(c.strokes, light) : null
    if (svg && !opts.abs) {
      const w = Number(/width="(\d+)"/.exec(svg)![1])
      const h = Number(/height="(\d+)"/.exec(svg)![1])
      body = `<div class="pf" data-fig="${esc(c.id)}:ink" data-what="drawing" data-w="${w}" data-r="${(w / h).toFixed(5)}" data-align="left">${svg.replace(/ width="\d+" height="\d+"/, ' preserveAspectRatio="xMidYMid meet"')}</div>`
    }
  } else body = `<div class="ProseMirror">${await cellBody(c, o, wt)}</div>`
  const over = o.ink && c.strokes?.length && (opts.abs || !inkOnly)
  const overlay = over ? `<svg class="ex-ink whole" width="${c.w}" height="${c.h}">${polylines(c.strokes!, light)}</svg>` : ''
  const app = o.theme === 'app'
  const pad = useStore.getState().settings.cellPadding
  const style: string[] = []
  if (app && c.bg) style.push(`background:${c.bg}`)
  if (app && c.border) style.push(`--cell-border:${c.border}`)
  const boxed = app && (c.bg || c.border) ? ' boxed' : ''
  if (opts.abs) style.push(`position:absolute`, `left:${c.x}px`, `top:${c.y}px`, `width:${c.w}px`, `min-height:${c.kind === 'ink' ? c.h : 0}px`, `padding:${CHROME}px ${pad}px 0`)
  // Ink lies on certain words, so that cell keeps its shape.
  else if (over) style.push(`width:${c.w}px`, `padding:${CHROME}px ${pad}px 0`)
  return `<div class="pc${boxed}${over && !opts.abs ? ' inked' : ''}" data-cell="${esc(c.id)}" data-x="${c.x}" data-y="${c.y}" data-w="${c.w}" data-h="${c.h}" style="${esc(style.join(';'))}">${overlay}${title}${body}</div>`
}

/* ------------------------------------------------------------------ styles */

let editorCss: string | null = null

/** The app's own rules for note content and math, with their font files resolved. */
function collectEditorCss(): string {
  if (editorCss !== null) return editorCss
  const parts: string[] = []
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    const base = sheet.href || document.baseURI
    const fix = (css: string) =>
      css.replace(/url\((['"]?)([^'")]+)\1\)/g, (m, _q, u) => {
        if (/^(data|blob|https?|file|asset):/i.test(u)) return m
        try {
          return `url("${new URL(u, base).href}")`
        } catch {
          return m
        }
      })
    for (const r of Array.from(rules)) {
      const css = r.cssText
      if (r instanceof CSSFontFaceRule) {
        // (The other formats of the same font are for old browsers.)
        if (/katex/i.test(css)) parts.push(fix(css.replace(/,\s*url\([^)]*\.(?:woff|ttf)[^)]*\)\s*format\([^)]*\)/g, '')))
      } else if (r instanceof CSSStyleRule) {
        if (/\.ProseMirror|\.katex|\.hljs/.test(r.selectorText) && !/\.ProseMirror-(focused|selectednode|gapcursor)|:hover|caret|cursor|column-resize|selectedCell/.test(r.selectorText)) parts.push(fix(css))
      }
    }
  }
  editorCss = parts.join('\n')
  return editorCss
}

function themeVars(o: ExportOptions): string {
  const cs = getComputedStyle(document.documentElement)
  const vars: Record<string, string> = {}
  for (let i = 0; i < cs.length; i++) {
    const n = cs[i]
    if (n.startsWith('--')) vars[n] = cs.getPropertyValue(n).trim()
  }
  if (o.theme === 'light') {
    Object.assign(vars, {
      '--bg-0': '#f6f6f6', '--bg-1': '#f0f0f0', '--bg-2': '#f7f7f7', '--bg-3': '#ececec', '--bg-4': '#dddddd',
      '--canvas': '#ffffff', '--cell-bg': '#ffffff', '--text': '#1e1e1e', '--text-dim': '#5c5c5c', '--text-faint': '#8a8a8a',
      '--line': '#d4d4d4', '--line-soft': '#e6e6e6',
    })
  }
  return `:root{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`
}

/** The look of the sheets, the same on screen and on paper. */
export function sheetCss(o: ExportOptions): string {
  const s = useStore.getState().settings
  const light = o.theme === 'light'
  const px = paperPx(o.paper, o.runningTitle)
  const titleColor = light && lum(s.titleColor) > 0.5 ? mix(toHex(s.titleColor), '#000000', 0.5) : s.titleColor
  const bodyColor = light ? '#1e1e1e' : s.bodyColor
  const paperBg = light ? '#ffffff' : 'var(--canvas)'
  return `
${themeVars(o)}
${collectEditorCss()}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{text-rendering:geometricPrecision;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{position:relative;width:${px.w}px;height:${px.h}px;overflow:hidden;background:${paperBg};color:${bodyColor};font-family:var(--font-body,'Segoe UI',system-ui,sans-serif);font-size:${s.bodySize}px;line-height:${s.lineHeight};contain:layout paint style}
.sb{position:absolute;left:${px.margin}px;top:${px.top}px;width:${px.innerW / o.scale}px;height:${px.innerH / o.scale}px;zoom:${o.scale}}
.hd,.ft{position:absolute;left:${px.margin}px;right:${px.margin}px;color:${light ? '#8a8a8a' : 'var(--text-faint)'};font:11px/1.3 'Segoe UI',system-ui,sans-serif;display:flex;justify-content:space-between;gap:20px;white-space:nowrap}
.hd{top:${Math.max(14, px.top / 2 - 8)}px}
.ft{bottom:${Math.max(14, px.bottom / 2 - 8)}px;justify-content:center;font-variant-numeric:tabular-nums}
.hd>span{overflow:hidden;text-overflow:ellipsis;min-width:0}
.ProseMirror{white-space:normal;color:inherit;min-height:0;overflow-wrap:break-word}
.ProseMirror :is(p,h1,h2,h3,h4,h5,h6){white-space:pre-wrap}
.ProseMirror table{max-width:100%}
.ProseMirror pre.code-block{padding-bottom:.85em;white-space:pre-wrap;overflow:hidden;overflow-wrap:anywhere;margin-inline:0}
.ProseMirror pre.code-block code{white-space:inherit}
.ProseMirror hr{cursor:default}
.ProseMirror .column{flex-shrink:1 !important}
.math-block,.ex-math-block{overflow:visible;text-align:center;margin:.6em 0;max-width:100%;cursor:default}
.ex-math{cursor:default}
.katex-display{margin:.2em 0;overflow:visible}
.phead{margin:0 0 14px}
.phead h1{font-family:var(--font-heading,'Segoe UI Semibold',sans-serif);font-size:${s.pageTitleSize}px;line-height:1.2;margin:0;font-weight:600}
.phead .info{color:var(--text-faint);font-size:12px;margin-top:4px}
.phead.more{margin-top:30px;padding-top:22px;border-top:1px solid var(--line)}
.pr{display:flex;gap:${GAP}px;align-items:stretch;margin:0 0 16px}
.pr:last-child{margin-bottom:0}
${o.dividers ? '.pr:not(.cont)~.pr:not(.cont){border-top:1px solid var(--line);padding-top:14px}' : ''}
.pcol{position:relative;min-width:0;flex:none}
.pcol.boxed{border:1.2px solid ${light ? '#cfd3da' : 'var(--line)'};border-radius:10px;padding:11px 14px 12px}
${
  o.cells === 'line'
    ? `.pcol+.pcol::before{content:'';position:absolute;left:${-GAP / 2 - 1}px;top:2px;bottom:2px;width:2px;border-radius:2px;background:${light ? '#c3c8d2' : 'var(--line)'}}
.pr.more>.pcol+.pcol::before{bottom:0}.pr.cont>.pcol+.pcol::before{top:0}`
    : ''
}
.pcol.more:has(>.pc.boxed.more){display:flex;flex-direction:column}
.pcol.more>.pc.boxed.more{flex:1 0 auto}
.pc{position:relative;min-width:0}
.pt{font-family:var(--font-heading,'Segoe UI Semibold',sans-serif);font-size:${s.titleSize}px;color:${titleColor};font-weight:600;margin:0 0 4px;line-height:1.3}
.pc.inked>.pt,.stage .pt{margin-bottom:12px}
.pc.boxed{border:1px solid var(--cell-border,var(--line));border-radius:${s.cellRadius}px;padding:${Math.round(s.cellPadding * 0.8)}px}
.ex-ink{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:2}
.pf{line-height:0;margin:.5em 0;max-width:100%}
.pf>img,.pf>svg{display:inline-block;width:var(--w,100%);max-width:100%;height:auto;aspect-ratio:var(--r);border-radius:0}
.pf.slice{overflow:hidden}
.pf.slice>img{max-width:none}
.pf.inv>img,.pf.inv>svg{filter:invert(1) hue-rotate(180deg)}
.hasink{position:relative}
.pf-error{border:1px solid #e06c75;border-radius:8px;padding:8px 12px;margin:6px 0;color:#c0444e;font-size:13px}
.cont{margin-top:0 !important}
.ProseMirror>.cont:first-child,.cont>:first-child{margin-top:0}
li.cont{list-style-type:none}
/* A frame that goes on over the next sheet is open at the cut. */
.pcol.boxed.more,.pc.boxed.more,.ProseMirror pre.more,.ProseMirror blockquote.more{border-bottom-style:none;border-bottom-left-radius:0;border-bottom-right-radius:0;padding-bottom:0}
.pcol.boxed.cont,.pc.boxed.cont,.ProseMirror pre.cont,.ProseMirror blockquote.cont{border-top-style:none;border-top-left-radius:0;border-top-right-radius:0}
.pcol.boxed.cont,.pc.boxed.cont{padding-top:4px}
.pcol.void{border-color:transparent;background:none}
.stage{position:absolute;left:0;top:0}
.stage>.pgink{position:absolute;left:0;top:0;overflow:visible;pointer-events:none;z-index:3}
.win{position:absolute;left:0;overflow:hidden}
.toc h2{font-family:var(--font-heading,sans-serif);font-size:24px;margin:0 0 14px}
.toc ol{margin:0;padding:0;list-style:none;counter-reset:t}
.toc li{counter-increment:t;margin:7px 0}
.toc a{display:flex;align-items:baseline;gap:8px;color:inherit;text-decoration:none}
.toc a::before{content:counter(t) '.';min-width:1.7em;color:var(--text-faint);font-variant-numeric:tabular-nums}
.toc .name{font-weight:600}
.toc .where{color:var(--text-faint);font-size:.8em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.toc .dots{flex:1;border-bottom:1px dotted var(--text-faint);min-width:24px;transform:translateY(-3px);opacity:.7}
.toc .no{font-variant-numeric:tabular-nums}
.empty{color:var(--text-faint);font-style:italic}
`
}

/** Only for the finished file: one sheet per paper page. */
export function fileCss(o: ExportOptions): string {
  const px = paperPx(o.paper, o.runningTitle)
  return `
@page{size:${px.mmW}mm ${px.mmH}mm;margin:0}
@media print{html,body{background:none !important}.sheet{break-after:page;break-inside:avoid;height:${(px.h - 0.6).toFixed(2)}px}.sheet:last-child{break-after:auto}}
@media screen{body{background:#6b6b6b;padding:24px 0}.sheet{content-visibility:auto;margin:0 auto 24px;box-shadow:0 4px 18px rgba(0,0,0,.35)}}
`
}
