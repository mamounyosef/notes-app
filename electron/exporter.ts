/**
 * Export and print: turns a ready made HTML document (built in the page by
 * src/lib/exportDoc.ts) into a PDF or sends it to the printer, and writes
 * Markdown bundles with their pictures.
 */
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import path from 'node:path'
import fsp from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export interface PaperOptions {
  pageSize: 'A4' | 'Letter' | 'Legal' | 'A3' | 'A5'
  landscape: boolean
}

interface PrintHow {
  printer?: string
  copies?: number
  duplex?: 'simplex' | 'longEdge' | 'shortEdge'
  color?: boolean
  perPage?: number
}

/**
 * Loads the document in a hidden window. It is finished sheets of plain
 * content, so it runs no scripts and there is nothing to wait for but its
 * pictures and fonts.
 */
async function loadDoc(html: string) {
  const file = path.join(app.getPath('temp'), `notes-export-${process.pid}-${Date.now()}.html`)
  await fsp.writeFile(file, html, 'utf8')
  const w = new BrowserWindow({
    show: false,
    // Never seen: no need to paint it.
    paintWhenInitiallyHidden: false,
    width: 1100,
    height: 1400,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      spellcheck: false,
      // No preload, no Node: the document cannot reach the app or the computer.
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
    },
  })
  // Nothing in an export may open or go anywhere.
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
  try {
    await w.loadFile(file)
    // Loaded means its pictures are there. Fonts are asked for by name: nothing is painted, so none would load by themselves.
    await w.webContents.executeJavaScript('Promise.race([Promise.all([].map.call(Array.from(document.fonts),function(f){return f.load().catch(function(){})})).then(function(){return document.fonts.ready}).then(function(){return true}),new Promise(function(r){setTimeout(r,8000)})])').catch(() => true)
  } finally {
    fsp.unlink(file).catch(() => {})
  }
  return w
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', woff2: 'font/woff2' }

export function setupExporter(getWin: () => BrowserWindow | null, getVault: () => string) {
  ipcMain.handle('export:saveDialog', async (_e, name: string, ext: string, label: string) => {
    const win = getWin()
    const opts = { defaultPath: name, filters: [{ name: label, extensions: [ext] }] }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    return res.canceled || !res.filePath ? null : res.filePath
  })

  ipcMain.handle('export:pickFolder', async () => {
    const win = getWin()
    const opts: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'], title: 'Choose a folder for the files' }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0]
  })

  /** Writes a PDF of the document to `out`. */
  ipcMain.handle('export:pdf', async (_e, html: string, paper: PaperOptions, out: string) => {
    const w = await loadDoc(html)
    try {
      // The sheets carry their own margins, headers and numbers.
      const data = await w.webContents.printToPDF({
        pageSize: paper.pageSize,
        landscape: paper.landscape,
        preferCSSPageSize: true,
        printBackground: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
        generateDocumentOutline: true,
      })
      await fsp.mkdir(path.dirname(out), { recursive: true })
      await fsp.writeFile(out, data)
      return { ok: true, bytes: data.length }
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err) }
    } finally {
      w.destroy()
    }
  })

  /** Prints the document: straight to a printer, or through the system's dialog. */
  ipcMain.handle('export:print', async (_e, html: string, paper: PaperOptions, how: PrintHow = {}) => {
    const w = await loadDoc(html)
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      w.webContents.print(
        {
          silent: Boolean(how.printer),
          ...(how.printer ? { deviceName: how.printer } : {}),
          copies: Math.max(1, Math.min(99, Math.round(how.copies || 1))),
          ...(how.duplex ? { duplexMode: how.duplex } : {}),
          color: how.color !== false,
          ...(how.perPage && how.perPage > 1 ? { pagesPerSheet: how.perPage } : {}),
          printBackground: true,
          landscape: paper.landscape,
          pageSize: paper.pageSize,
          margins: { marginType: 'none' },
        },
        (ok, reason) => {
          w.destroy()
          // Closing the dialog is not an error.
          resolve(ok || /cancel/i.test(reason || '') ? { ok } : { ok: false, error: reason })
        },
      )
    })
  })

  ipcMain.handle('export:printers', async () => {
    const list = (await getWin()?.webContents.getPrintersAsync()) || []
    return list.map((p) => ({ name: p.name, label: p.displayName || p.name, isDefault: Boolean((p as any).isDefault) }))
  })

  /** Pictures of the notes folder and the app's own fonts as data links. Anything else is left out. */
  ipcMain.handle('export:inline', async (_e, urls: string[]) => {
    const out: Record<string, string> = {}
    const appDir = path.resolve(app.getAppPath())
    await Promise.all(
      (Array.isArray(urls) ? urls : []).map(async (u) => {
        try {
          let file = ''
          if (/^asset:\/\/local\//i.test(u)) file = path.join(getVault(), 'assets', path.basename(decodeURIComponent(new URL(u).pathname)))
          else if (/^file:/i.test(u)) {
            file = path.resolve(fileURLToPath(u))
            if (!file.startsWith(appDir + path.sep) || !/\.woff2$/i.test(file)) return
          }
          const mime = MIME[path.extname(file).slice(1).toLowerCase()]
          if (!file || !mime) return
          out[u] = `data:${mime};base64,${(await fsp.readFile(file)).toString('base64')}`
        } catch {
          /* stays a link */
        }
      }),
    )
    return out
  })

  ipcMain.handle('export:writeText', async (_e, out: string, content: string) => {
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.writeFile(out, content, 'utf8')
    return true
  })

  /** Copies pictures from the notes folder (by asset name) into `dir`. Missing ones are skipped. */
  ipcMain.handle('export:copyAssets', async (_e, names: string[], dir: string) => {
    const from = path.join(getVault(), 'assets')
    await fsp.mkdir(dir, { recursive: true })
    let copied = 0
    for (const n of names) {
      const name = path.basename(n)
      try {
        await fsp.copyFile(path.join(from, name), path.join(dir, name))
        copied++
      } catch {
        /* gone from the notes folder */
      }
    }
    return copied
  })

  /**
   * A place the assistant names, made absolute: "~", %VARS%, and a leading
   * Desktop, Documents, Downloads, Pictures or Home folder name are understood.
   */
  ipcMain.handle('export:resolvePath', (_e, p: string) => {
    let s = String(p || '').trim().replace(/^["']|["']$/g, '')
    s = s.replace(/%([^%]+)%/g, (m, v) => process.env[v] ?? m)
    if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(app.getPath('home'), s.slice(1))
    const known: Record<string, Parameters<typeof app.getPath>[0]> = { desktop: 'desktop', documents: 'documents', downloads: 'downloads', pictures: 'pictures', home: 'home' }
    const first = s.split(/[\\/]/)[0].toLowerCase()
    if (!path.isAbsolute(s) && known[first]) s = path.join(app.getPath(known[first]), s.slice(first.length))
    if (!path.isAbsolute(s)) s = path.join(app.getPath('documents'), s)
    return path.normalize(s)
  })

  ipcMain.handle('export:reveal', (_e, p: string) => shell.showItemInFolder(p))
  ipcMain.handle('export:open', (_e, p: string) => shell.openPath(p))
}
