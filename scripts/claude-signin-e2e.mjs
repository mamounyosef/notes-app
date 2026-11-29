// "Sign in" on the assistant's signed-out error: cancel, failure, success and the
// message sent again. Claude Code is a small stand-in program, so no real login is
// touched and no browser opens. Run after `npm run build`.
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT = path.resolve(HERE, '..')
const require = createRequire(path.join(PROJECT, 'package.json'))
const WebSocket = require('ws')
const T = path.join(os.tmpdir(), 'notes-claude-signin-e2e')
const UD = path.join(T, 'ud')
const VAULT = path.join(T, 'vault')
const OUT = path.join(T, 'out')
fs.rmSync(T, { recursive: true, force: true })
for (const d of [UD, VAULT, OUT]) fs.mkdirSync(d, { recursive: true })
fs.writeFileSync(path.join(UD, 'config.json'), JSON.stringify({ vault: VAULT }))

// The stand-in: `auth login` waits for a file named "go" beside it (its text is the outcome).
const FAKE = path.join(T, 'claude.exe')
const GO = path.join(T, 'go')
const PID = path.join(T, 'pid')
fs.writeFileSync(
  path.join(T, 'fake.cs'),
  `using System; using System.IO; using System.Threading;
class P { static int Main(string[] a) {
  string d = AppDomain.CurrentDomain.BaseDirectory, j = string.Join(" ", a);
  if (j == "--version") { Console.WriteLine("9.9.9 (Claude Code)"); return 0; }
  if (j.StartsWith("auth status")) { bool y = File.Exists(d + "signed"); Console.WriteLine("{\\"loggedIn\\": " + (y ? "true" : "false") + "}"); return y ? 0 : 1; }
  if (j.StartsWith("auth login")) {
    File.WriteAllText(d + "pid", System.Diagnostics.Process.GetCurrentProcess().Id.ToString());
    Console.WriteLine("Opening browser to sign in"); Console.WriteLine("https://example.test/x"); Console.Write("Paste code here if prompted > "); Console.Out.Flush();
    while (!File.Exists(d + "go")) Thread.Sleep(50);
    string r = File.ReadAllText(d + "go"); File.Delete(d + "go");
    if (r == "ok") { File.WriteAllText(d + "signed", ""); return 0; }
    Console.Error.WriteLine(); Console.Error.WriteLine("Login failed: denied"); return 1;
  }
  return 1; } }`,
)
execFileSync('C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe', ['/nologo', `/out:${FAKE}`, path.join(T, 'fake.cs')])

const PORT = 9347
const app = spawn(path.join(PROJECT, 'node_modules/electron/dist/electron.exe'), ['.', `--user-data-dir=${UD}`, `--remote-debugging-port=${PORT}`], {
  cwd: PROJECT,
  env: { ...process.env, NOTES_TEST_OFFSCREEN: '1', NOTES_CLAUDE_PATH: FAKE },
  stdio: 'ignore',
})
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let ws
let id = 0
const pending = new Map()
const cdp = (method, params = {}) =>
  new Promise((res) => {
    const i = ++id
    pending.set(i, res)
    ws.send(JSON.stringify({ id: i, method, params }))
  })
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 800))
  return r.result?.value
}
async function shot(name) {
  const r = await cdp('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'))
  console.log('shot', path.join(OUT, `${name}.png`))
}
const fails = []
const check = (ok, what) => {
  console.log(ok ? 'PASS' : 'FAIL', what)
  if (!ok) fails.push(what)
}
async function until(fn, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await fn()) return true
  return false
}
const text = () => ev(`document.querySelector('.ag-error')?.textContent || ''`)
const click = (label) => ev(`[...document.querySelectorAll('.ag-error button')].find((b) => b.textContent.trim() === '${label}').click()`)
const has = (label) => ev(`[...document.querySelectorAll('.ag-error button')].some((b) => b.textContent.trim() === '${label}')`)
const alive = (pid) => {
  try {
    return Boolean(process.kill(pid, 0))
  } catch {
    return false
  }
}

try {
  let target
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(500)
    try {
      target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page' && !t.url.startsWith('devtools'))
    } catch {}
  }
  ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false })
  await new Promise((r) => ws.on('open', r))
  ws.on('message', (m) => {
    const d = JSON.parse(m)
    if (d.id && pending.has(d.id)) {
      pending.get(d.id)(d.result || d)
      pending.delete(d.id)
    }
  })
  await cdp('Runtime.enable')
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false })
  await until(() => ev('Boolean(window.__notesDebug && __notesDebug.useStore.getState().ready)'), 30000)
  const A = '__notesDebug.useAgent'
  const signedOut = 'Claude Code is not signed in, or its login has expired. Sign in to continue, or run "claude auth login" in a terminal. (Failed to authenticate: this login reached its time limit and cannot be renewed.)'
  await ev(`(() => {
    const A = ${A}, now = Date.now()
    window.__retries = 0
    A.getState().setPrefs({ open: true, mode: 'pane', width: 540 })
    A.setState({ hasKey: true, error: 'Claude is overloaded right now.', retry: async () => { window.__retries++; A.setState({ error: null }) },
      chat: { id: 'test', title: 'Test', titleAt: now, createdAt: now, updatedAt: now, messages: [{ id: 'u1', at: now, parent: null, role: 'user', content: 'Hello' }] } })
  })()`)
  await until(() => has('Retry'))
  check((await has('Retry')) && !(await has('Sign in')), 'other errors offer only Retry')
  await ev(`${A}.setState({ error: ${JSON.stringify(signedOut)} })`)
  check(await until(() => has('Sign in')), 'signed-out error offers Sign in')
  await shot('signed-out')

  await click('Sign in')
  check(await until(async () => fs.existsSync(PID) && (await has('Cancel'))), 'sign-in runs and shows Cancel')
  await shot('waiting')
  const pid = Number(fs.readFileSync(PID, 'utf8'))
  await click('Cancel')
  check(await until(() => has('Sign in')), 'cancel brings Sign in back')
  check(await until(() => !alive(pid), 3000), 'cancel ends the sign-in program')
  check(!/not finish|denied|exit/.test(await text()), 'cancel shows no failure')

  fs.writeFileSync(GO, 'no')
  await click('Sign in')
  check(await until(async () => (await text()).includes('Login failed: denied')), 'a failed sign-in says why')
  await shot('failed')
  check((await ev('window.__retries')) === 0, 'nothing sent before signing in')

  fs.rmSync(PID)
  await click('Sign in')
  await until(() => fs.existsSync(PID))
  fs.writeFileSync(GO, 'ok')
  check(await until(async () => (await ev('window.__retries')) === 1), 'success sends the message again')
  check((await text()) === '', 'the error is gone')

  // Another chat opened while signing in: nothing is sent there.
  await ev(`${A}.setState({ error: ${JSON.stringify(signedOut)} })`)
  await until(() => has('Sign in'))
  fs.rmSync(PID)
  await click('Sign in')
  await until(() => fs.existsSync(PID))
  await ev(`${A}.setState({ chat: { ...${A}.getState().chat, id: 'other' } })`)
  fs.writeFileSync(GO, 'ok')
  await until(() => has('Sign in'))
  await sleep(500)
  check((await ev('window.__retries')) === 1, 'a different chat is not retried')
} catch (e) {
  console.error(e)
  fails.push(String(e))
} finally {
  try {
    ws?.close()
  } catch {}
  app.kill()
  console.log(fails.length ? `\n${fails.length} FAILED` : '\nALL PASSED')
  process.exit(fails.length ? 1 : 0)
}
