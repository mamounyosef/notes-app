// Starts an off screen Notes on a throwaway notes folder and drives it over the
// DevTools protocol. Used by print-e2e.mjs.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(path.join(PROJECT, 'package.json'))
const WebSocket = require('ws')

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function startNotes({ dir, vault, port = 9351, width = 1920, height = 1035 }) {
  const ud = path.join(dir, 'ud')
  fs.mkdirSync(ud, { recursive: true })
  fs.writeFileSync(path.join(ud, 'config.json'), JSON.stringify({ vault }))
  const exe = process.env.NOTES_E2E_EXE || path.join(PROJECT, 'node_modules/electron/dist/electron.exe')
  const app = spawn(exe, [...(process.env.NOTES_E2E_EXE ? [] : ['.']), `--user-data-dir=${ud}`, `--remote-debugging-port=${port}`], {
    cwd: PROJECT,
    env: { ...process.env, NOTES_TEST_OFFSCREEN: '1' },
    stdio: 'ignore',
  })
  let target
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(400)
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
      target = list.find((t) => t.type === 'page' && !t.url.startsWith('devtools'))
    } catch {
      /* not up yet */
    }
  }
  if (!target) {
    app.kill()
    throw new Error('Notes did not start')
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 1 << 30 })
  await new Promise((r) => ws.on('open', r))
  let id = 0
  const pending = new Map()
  const errors = []
  ws.on('message', (m) => {
    const d = JSON.parse(m)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d.result || d)
      pending.delete(d.id)
    } else if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text)
    else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.push(d.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300))
  })
  const cdp = (method, params = {}) =>
    new Promise((res) => {
      const i = ++id
      pending.set(i, res)
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 900))
    return r.result?.value
  }
  const waitFor = async (expr, ms = 10000) => {
    for (let t = 0; t < ms; t += 50) {
      if (await ev(expr)) return true
      await sleep(50)
    }
    return false
  }
  const shot = async (file) => {
    const r = await cdp('Page.captureScreenshot', { format: 'png' })
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'))
    console.log('shot', file)
  }
  const mouse = (type, x, y, o = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !o.buttons ? 'none' : 'left', buttons: 0, clickCount: type === 'mouseMoved' ? 0 : 1, ...o })
  const move = (x, y) => mouse('mouseMoved', x, y)
  const click = async (x, y) => {
    await move(x, y)
    await mouse('mousePressed', x, y, { buttons: 1 })
    await mouse('mouseReleased', x, y)
    await sleep(60)
  }
  const drag = async (a, b, steps = 14) => {
    await move(a[0], a[1])
    await sleep(60)
    await mouse('mousePressed', a[0], a[1], { buttons: 1 })
    for (let i = 1; i <= steps; i++) {
      await mouse('mouseMoved', a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps, { button: 'left', buttons: 1 })
      await sleep(16)
    }
    await sleep(80)
    await mouse('mouseReleased', b[0], b[1])
    await sleep(120)
  }
  const key = async (k, mods = 0, code = k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, modifiers: mods, windowsVirtualKeyCode: code })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, modifiers: mods, windowsVirtualKeyCode: code })
    await sleep(60)
  }
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await waitFor('Boolean(window.__notesDebug && __notesDebug.useStore.getState().ready)', 40000)
  return {
    ev,
    cdp,
    waitFor,
    shot,
    move,
    click,
    drag,
    key,
    mouse,
    errors,
    stop() {
      try {
        ws.close()
      } catch {
        /* gone */
      }
      app.kill()
    },
  }
}
