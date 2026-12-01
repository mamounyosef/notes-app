/**
 * Diagrams and widgets for paper. Each one is drawn once in a hidden sandboxed
 * frame, then kept as a self contained SVG picture: sharp at any size, never
 * clipped, and as cheap to show as an image. Finished pictures are remembered
 * (here and on disk), so the next export of the same notes starts at once.
 */
import { buildWidgetDoc, sniffKind, type WidgetKind, type WidgetTheme } from '../widgets/widget'

export interface Figure {
  /** The picture as an SVG document. */
  svg: string
  /** Its size in app pixels. */
  w: number
  h: number
  /** Size of its text in app pixels (0: no text): the usual size, and the smallest. */
  text: number
  small: number
  /** A long one: how bad a cut is at each step down it, one base 36 digit per step (0: nothing is cut through). */
  cuts?: string
  /** Blob link for showing it inside the app. */
  url: string
  error?: string
}

/** Bump when the drawing steps change, so old pictures on disk are dropped. */
const VERSION = 8
const AT_ONCE = 6

/* ------------------------------------------------------------------ the store on disk */

interface Stored {
  svg: string
  w: number
  h: number
  text: number
  small: number
  cuts?: string
  t: number
}

let dbp: Promise<IDBDatabase | null> | null = null
function db() {
  dbp ??= new Promise((res) => {
    try {
      const r = indexedDB.open('notes-print', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('figures')
      r.onsuccess = () => res(r.result)
      r.onerror = () => res(null)
    } catch {
      res(null)
    }
  })
  return dbp
}

async function readStored(key: string): Promise<Stored | null> {
  const d = await db()
  if (!d) return null
  return new Promise((res) => {
    const r = d.transaction('figures').objectStore('figures').get(key)
    r.onsuccess = () => res((r.result as Stored) || null)
    r.onerror = () => res(null)
  })
}

async function writeStored(key: string, v: Stored) {
  const d = await db()
  if (!d) return
  try {
    const st = d.transaction('figures', 'readwrite').objectStore('figures')
    st.put(v, key)
    const n = st.count()
    n.onsuccess = () => {
      // Keep the newest few hundred.
      if (n.result <= 500) return
      const all: { key: IDBValidKey; t: number }[] = []
      st.openCursor().onsuccess = (e) => {
        const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result
        if (c) {
          all.push({ key: c.key, t: (c.value as Stored).t })
          c.continue()
        } else all.sort((a, b) => a.t - b.t).slice(0, 150).forEach((x) => st.delete(x.key))
      }
    }
  } catch {
    /* only a cache */
  }
}

/** A short key for a long text. */
export function hash(s: string): string {
  let a = 0x811c9dc5
  let b = 0x1b873593
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995)
    b ^= b >>> 13
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36)
}

/* ------------------------------------------------------------------ the frame's side */

/** Runs in the frame when asked: the page as it looks now, as XHTML with nothing live in it. */
const SNAP = String.raw`<script>(function(){
// Buttons do nothing on paper (a widget made of many buttons keeps them: there they are the content).
var bs=document.querySelectorAll('button');
if(bs.length<=4)[].forEach.call(bs,function(b){b.style.setProperty('display','none','important')});
// How big its text really shows: labels in the drawing, or the text around it.
function textSizes(){
  var v=[],all=[];
  function add(el,n,list){if(!n)return;var r=el.getBoundingClientRect();if(r.width<1||r.height<1)return;var fs=parseFloat(getComputedStyle(el).fontSize)||0;list.push(fs)}
  [].slice.call(document.querySelectorAll('svg text')).slice(0,300).forEach(function(t){
    if(!(t.textContent||'').trim())return;
    var m=t.getScreenCTM(),fs=parseFloat(getComputedStyle(t).fontSize)||0;
    // Fonts can be set on the pieces inside.
    var s=t.querySelector('tspan');if(s)fs=parseFloat(getComputedStyle(s).fontSize)||fs;
    var px=fs*(m?Math.hypot(m.a,m.b):1);if(px>0){v.push(px);all.push(px)}
  });
  var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),n,c=0,h=[];
  while((n=w.nextNode())&&c<300){
    var p=n.parentElement;if(!p||!n.data.trim()||p.closest('svg text,script,style,button'))continue;c++;
    var m2=p.closest('foreignObject');var k=1;if(m2&&m2.getScreenCTM){var q=m2.getScreenCTM();k=q?Math.hypot(q.a,q.b):1}
    var l=[];add(p,1,l);if(l.length){h.push(l[0]*k);all.push(l[0]*k);if(m2)v.push(l[0]*k)}
  }
  var use=v.length?v:h;use.sort(function(a,b){return a-b});all.sort(function(a,b){return a-b});
  return{text:use.length?use[Math.floor(use.length/2)]:0,small:all.length?all[Math.floor(all.length*.1)]:0};
}
// Where a long page can be cut: what lies across each row of it (a line of text counts most).
function cuts(){
  var H=document.documentElement.clientHeight;if(H<900)return'';
  var full=new Uint16Array(H+2);
  function mark(r,w){if(r.height<1||r.width<1||r.height>260)return;for(var y=Math.max(0,Math.floor(r.top)-1);y<=Math.min(H,Math.ceil(r.bottom)+1);y++)full[y]+=w||1}
  var w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),n,rg=document.createRange();
  while((n=w.nextNode())){if(!n.data.trim())continue;rg.selectNodeContents(n);[].slice.call(rg.getClientRects()).forEach(function(r){mark(r,6)})}
  [].slice.call(document.body.querySelectorAll('*'),0,9000).forEach(function(el){
    if(el.ownerSVGElement){if(/^(path|rect|circle|ellipse|polygon|text|image|use)$/i.test(el.nodeName)&&!el.closest('defs,marker'))mark(el.getBoundingClientRect());return}
    if(/^(svg|script|style)$/i.test(el.nodeName))return;
    if(/^(img|canvas|tr|input|button|math)$/i.test(el.nodeName)){mark(el.getBoundingClientRect());return}
    var cs=getComputedStyle(el);
    if(cs.backgroundColor!=='rgba(0, 0, 0, 0)'||parseFloat(cs.borderTopWidth)>0||parseFloat(cs.borderBottomWidth)>0||cs.backgroundImage!=='none')mark(el.getBoundingClientRect());
  });
  var out='',step=Math.max(4,Math.ceil(H/4000));
  for(var y=0;y<H;y+=step)out+=Math.min(35,full[Math.min(H,y+(step>>1))]).toString(36);
  return out;
}
addEventListener('message',function(e){
  if(!e.data||!e.data.__snap)return;
  var id=window.name;
  try{
    var b=document.body,cv=[].slice.call(b.querySelectorAll('canvas')),shots=cv.map(function(c){try{return c.toDataURL('image/png')}catch(x){return''}});
    var sizes=cv.map(function(c){return[c.clientWidth||c.width,c.clientHeight||c.height]});
    var ins=[].slice.call(b.querySelectorAll('input,textarea,select,option'));
    ins.forEach(function(i){
      if(i.type==='checkbox'||i.type==='radio'){if(i.checked)i.setAttribute('checked','');else i.removeAttribute('checked')}
      else if(i.nodeName==='TEXTAREA')i.textContent=i.value;
      else if(i.nodeName==='OPTION'){if(i.selected)i.setAttribute('selected','');else i.removeAttribute('selected')}
      else if(i.nodeName==='INPUT')i.setAttribute('value',i.value);
    });
    var css='';
    [].slice.call(document.styleSheets).forEach(function(s){try{[].slice.call(s.cssRules).forEach(function(r){css+=r.cssText+'\n'})}catch(x){}});
    var copy=b.cloneNode(true);
    [].slice.call(copy.querySelectorAll('canvas')).forEach(function(c,i){
      var im=document.createElement('img');im.src=shots[i];im.style.cssText=c.style.cssText;im.className=c.className;
      im.style.width=sizes[i][0]+'px';im.style.height=sizes[i][1]+'px';im.style.display=im.style.display||'block';c.replaceWith(im);
    });
    [].slice.call(copy.querySelectorAll('script,style,link,meta,iframe,object,embed,audio,video,template,noscript')).forEach(function(n){
      // A style inside an svg is part of the drawing, and is in css already.
      n.remove()
    });
    (function clean(n){
      if(n.nodeType===8){n.remove();return}
      if(n.nodeType===1){
        [].slice.call(n.attributes).forEach(function(a){
          if(!/^[A-Za-z_][\w.:-]*$/.test(a.name)||/^on/i.test(a.name))n.removeAttribute(a.name);
          else if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(a.value))n.setAttribute(a.name,a.value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,''));
        });
      }else if(n.nodeType===3&&/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(n.data))n.data=n.data.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');
      [].slice.call(n.childNodes).forEach(clean);
    })(copy);
    var de=document.documentElement,hs=getComputedStyle(de);
    var xml=new XMLSerializer().serializeToString(copy);
    parent.postMessage({__widget:id,type:'snap',ts:textSizes(),cuts:cuts(),xml:xml,css:css,htmlClass:de.getAttribute('class')||'',htmlStyle:de.getAttribute('style')||'',fontSize:hs.fontSize,scheme:hs.colorScheme},'*');
  }catch(err){parent.postMessage({__widget:id,type:'snap',error:String(err&&err.message||err)},'*')}
});
})();</script>`

const escXml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

interface Snap {
  xml: string
  css: string
  htmlClass: string
  htmlStyle: string
  fontSize: string
  scheme: string
  ts: { text: number; small: number }
  cuts?: string
  error?: string
}

/** The snapshot as one SVG picture of exactly that size. */
function toSvg(s: Snap, w: number, h: number): string {
  // ":root" is the html element here, not the svg around it.
  const css = s.css.replace(/:root\b/g, 'html').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-size="${escXml(s.fontSize || '16px')}">` +
    `<foreignObject x="0" y="0" width="${w}" height="${h}"><html xmlns="http://www.w3.org/1999/xhtml" class="${escXml(s.htmlClass)}" style="${escXml(s.htmlStyle)}">` +
    `<head><style>${escXml(css)}\nhtml{display:block;min-height:100%}html,body{overflow:visible !important}*,*::before,*::after{animation:none !important;transition:none !important}</style></head>${s.xml}</html></foreignObject></svg>`
  )
}

/* ------------------------------------------------------------------ drawing one */

let stageEl: HTMLDivElement | null = null
/** Frames must count as on screen (browsers pause the ones that are not), but nobody should see them. */
function stage() {
  if (!stageEl || !stageEl.isConnected) {
    stageEl = document.createElement('div')
    stageEl.setAttribute('aria-hidden', 'true')
    stageEl.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:visible;opacity:0;pointer-events:none;z-index:-1;contain:layout size style'
    document.body.appendChild(stageEl)
  }
  return stageEl
}

const MAX_W = 1600
const MAX_H = 30000
let seq = 0

const frame2 = () => new Promise<void>((r) => setTimeout(r, 22))

async function draw(kind: WidgetKind, src: string, theme: WidgetTheme, room: number): Promise<Stored> {
  let html = await buildWidgetDoc(kind, src, theme, { opaque: true })
  html = /<\/body>(?![\s\S]*<\/body>)/i.test(html) ? html.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${SNAP}</body>`) : html + SNAP
  const name = `pf${Date.now().toString(36)}${++seq}`
  const f = document.createElement('iframe')
  f.name = name
  f.setAttribute('sandbox', 'allow-scripts')
  f.setAttribute('scrolling', 'no')
  let w = Math.round(Math.min(MAX_W, Math.max(120, room)))
  let h = 420
  f.style.cssText = `position:absolute;left:0;top:0;border:0;width:${w}px;height:${h}px`
  let size: { w: number; h: number; cw: number; vw: number } | null = null
  let sizeAt = 0
  let done = false
  let snap: Snap | null = null
  const onMsg = (e: MessageEvent) => {
    const d = e.data
    if (!d || d.__widget !== name || e.source !== f.contentWindow) return
    if (d.type === 'size' && typeof d.h === 'number') {
      size = { w: d.w || 0, h: d.h, cw: d.cw || 0, vw: d.vw || w }
      sizeAt++
    } else if (d.type === 'done') done = true
    else if (d.type === 'snap') snap = d
  }
  window.addEventListener('message', onMsg)
  const until = async (ok: () => boolean, ms: number) => {
    const end = performance.now() + ms
    while (!ok() && performance.now() < end) await new Promise((r) => setTimeout(r, 4))
    return ok()
  }
  try {
    f.srcdoc = html
    stage().appendChild(f)
    await until(() => done && size != null, 9000)
    // Pages with scripts of their own may still be setting themselves up.
    if (kind === 'html' && /<script/i.test(src) && /setTimeout|setInterval|requestAnimationFrame|fetch\s*\(|addEventListener|onload|Promise|async/.test(src)) await new Promise((r) => setTimeout(r, 180))
    // Settle on the content's own size: wide enough, no wider, and all of its height.
    for (let pass = 0; pass < 5 && size; pass++) {
      const s: { w: number; h: number; cw: number; vw: number } = size
      let nw = w
      if (s.w > s.vw + 2) nw = Math.min(MAX_W, Math.ceil(s.w))
      else if (s.cw > 0 && s.cw < s.vw - 8) nw = Math.max(24, Math.ceil(s.cw) + 1)
      const nh = Math.max(16, Math.min(MAX_H, Math.ceil(s.h)))
      if (nw === w && Math.abs(nh - h) < 2) break
      w = nw
      h = nh
      f.style.width = `${w}px`
      f.style.height = `${h}px`
      await frame2()
      // Only a measure taken at the new size counts: the frame may still be catching up.
      for (let k = 0; k < 12; k++) {
        const at: number = sizeAt
        f.contentWindow?.postMessage({ __measure: true }, '*')
        await until(() => sizeAt > at, 400)
        if (size && Math.abs((size as { vw: number }).vw - w) <= 2) break
        await frame2()
      }
    }
    await frame2()
    f.contentWindow?.postMessage({ __snap: true }, '*')
    if (!(await until(() => snap != null, 4000))) throw new Error('This block took too long to draw')
    const s = snap as unknown as Snap
    if (s.error) throw new Error(s.error)
    return { svg: toSvg(s, w, h), w, h, text: s.ts?.text || 0, small: s.ts?.small || 0, cuts: s.cuts || undefined, t: Date.now() }
  } finally {
    window.removeEventListener('message', onMsg)
    f.remove()
  }
}

/* ------------------------------------------------------------------ the line */

const ready = new Map<string, Promise<Figure>>()
let running = 0
const waiting: (() => void)[] = []
const slot = async <T,>(fn: () => Promise<T>): Promise<T> => {
  if (running >= AT_ONCE) await new Promise<void>((r) => waiting.push(r))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

const withUrl = (s: Omit<Figure, 'url'>): Figure => ({
  ...s,
  url: URL.createObjectURL(new Blob([s.svg], { type: 'image/svg+xml' })),
})

const BLANK = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'

/** The picture of a block, drawn now or remembered. Never throws: a failure comes back as `error`. */
export function figure(kind0: WidgetKind, src: string, theme: WidgetTheme, room0: number): Promise<Figure> {
  const kind = sniffKind(kind0, src)
  // Widths in steps, so a small change does not draw everything again.
  const room = Math.max(160, Math.round(room0 / 20) * 20)
  const key = `${VERSION}:${hash(`${kind}|${room}|${JSON.stringify(theme)}|${src}`)}`
  let p = ready.get(key)
  if (p) {
    ready.delete(key)
    ready.set(key, p)
    return p
  }
  p = (async () => {
    const old = await readStored(key).catch(() => null)
    if (old) return withUrl(old)
    const s = await slot(() => draw(kind, src, theme, room))
    void writeStored(key, s)
    return withUrl(s)
  })().catch((e) => {
    ready.delete(key)
    return { ...withUrl({ svg: BLANK, w: 10, h: 10, text: 0, small: 0 }), error: String((e as Error)?.message || e) }
  })
  ready.set(key, p)
  return p
}

/** The SVG behind a blob link made here (for files that must stand alone). */
export async function figureByUrl(): Promise<Map<string, Figure>> {
  const out = new Map<string, Figure>()
  for (const p of ready.values()) {
    const f = await p
    out.set(f.url, f)
  }
  return out
}

/* ------------------------------------------------------------------ picture sizes */

const sizes = new Map<string, Promise<{ w: number; h: number } | null>>()

/** A picture's own size, read once. Layout can then run before it is shown. */
export function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  let p = sizes.get(src)
  if (!p) {
    p = new Promise((res) => {
      const im = new Image()
      const t = setTimeout(() => res(null), 5000)
      im.onload = () => {
        clearTimeout(t)
        res(im.naturalWidth ? { w: im.naturalWidth, h: im.naturalHeight } : null)
      }
      im.onerror = () => {
        clearTimeout(t)
        res(null)
      }
      im.src = src
    })
    sizes.set(src, p)
  }
  return p
}
