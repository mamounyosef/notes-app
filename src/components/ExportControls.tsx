/** The small controls of the export dialog: picture cards, chips, sliders, paper shapes. */
import React, { useEffect, useRef, useState } from 'react'
import { PAPER_MM, type ExportOptions, type PaperSize } from '../lib/exportDoc'

export const PrinterI = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d="M6 9V3h12v6" />
    <rect x="3" y="9" width="18" height="8" rx="2" />
    <path d="M6 14h12v7H6z" />
  </svg>
)

/* ---------------------------------------------------------------- picture cards */

const line = (x: number, y: number, w: number, o = 0.45) => <rect x={x} y={y} width={w} height={2.2} rx={1.1} fill="currentColor" opacity={o} />

/** What each layout does to a page, in miniature. */
const ART = {
  document: (
    <svg viewBox="0 0 92 54">
      {[14, 50].map((x, i) => (
        <g key={x}>
          <rect x={x} y={5} width={30} height={44} rx={3} className="paper" />
          {line(x + 4, 10, 14, 0.9)}
          {line(x + 4, 15, 22)}
          {line(x + 4, 19, 19)}
          {i === 0 ? <rect x={x + 4} y={24} width={22} height={11} rx={2} fill="currentColor" opacity={0.22} /> : <>{line(x + 4, 23, 21)}{line(x + 4, 27, 16)}</>}
          {line(x + 4, 39, 22)}
          {line(x + 4, 43, 13)}
        </g>
      ))}
    </svg>
  ),
  canvas: (
    <svg viewBox="0 0 92 54">
      <rect x={18} y={5} width={56} height={44} rx={3} className="paper" />
      <rect x={23} y={10} width={20} height={14} rx={2} fill="currentColor" opacity={0.28} />
      <rect x={48} y={13} width={21} height={20} rx={2} fill="currentColor" opacity={0.42} />
      <rect x={26} y={29} width={16} height={14} rx={2} fill="currentColor" opacity={0.34} />
      <path d="M46 41c6-5 10 4 20-2" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" opacity={0.8} />
    </svg>
  ),
}

export function LayoutCards({ value, onChange }: { value: ExportOptions['layout']; onChange(v: ExportOptions['layout']): void }) {
  const items = [
    { v: 'document' as const, label: 'Document', title: 'Cells in reading order, divided over real sheets' },
    { v: 'canvas' as const, label: 'As on page', title: 'Cells where they sit on the page, scaled to the sheet' },
  ]
  return (
    <div className="xc-cards">
      {items.map((i) => (
        <button key={i.v} className={`xc-card ${value === i.v ? 'on' : ''}`} title={i.title} onClick={() => onChange(i.v)}>
          {ART[i.v]}
          <span>{i.label}</span>
        </button>
      ))}
    </div>
  )
}

/** How cells side by side are told apart. */
export function CellPick({ value, onChange }: { value: ExportOptions['cells']; onChange(v: ExportOptions['cells']): void }) {
  const items = [
    { v: 'line' as const, label: 'Divider', title: 'A line between cells side by side' },
    { v: 'box' as const, label: 'Boxes', title: 'A box around every cell' },
    { v: 'plain' as const, label: 'Space', title: 'Only space between cells' },
  ]
  return (
    <div className="xc-cellpick">
      {items.map((i) => (
        <button key={i.v} className={value === i.v ? 'on' : ''} title={i.title} onClick={() => onChange(i.v)}>
          <svg viewBox="0 0 44 24" aria-hidden>
            {[2, 25].map((x) => (
              <g key={x}>
                {i.v === 'box' && <rect x={x - 0.5} y={1.5} width={18} height={21} rx={3} fill="none" stroke="currentColor" strokeWidth={1.4} opacity={0.85} />}
                {line(x + 3, 6, 11, 0.9)}
                {line(x + 3, 11, 12)}
                {line(x + 3, 16, 8)}
              </g>
            ))}
            {i.v === 'line' && <rect x={20.8} y={2} width={1.8} height={20} rx={0.9} fill="currentColor" />}
          </svg>
          <span>{i.label}</span>
        </button>
      ))}
    </div>
  )
}

/* ---------------------------------------------------------------- presets */

export const PRESETS: { id: string; label: string; title: string; scale: number; margin: number; figureScale: number }[] = [
  { id: 'compact', label: 'Save paper', title: 'Smaller text, narrow margins: far fewer sheets', scale: 0.7, margin: 0.4, figureScale: 0.8 },
  { id: 'normal', label: 'Standard', title: 'Easy to read, normal margins', scale: 0.9, margin: 0.6, figureScale: 1 },
  { id: 'large', label: 'Large', title: 'Bigger text, room in the margins for notes', scale: 1.1, margin: 1, figureScale: 1.1 },
]

export function Presets({ o, onPick }: { o: ExportOptions; onPick(p: (typeof PRESETS)[number]): void }) {
  return (
    <div className="xc-presets">
      {PRESETS.map((p, i) => {
        const on = Math.abs(o.scale - p.scale) < 0.01 && Math.abs(o.paper.margin - p.margin) < 0.01 && Math.abs(o.figureScale - p.figureScale) < 0.01
        return (
          <button key={p.id} className={on ? 'on' : ''} title={p.title} onClick={() => onPick(p)}>
            <b style={{ fontSize: 11 + i * 3 }}>Aa</b>
            <span>{p.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/* ---------------------------------------------------------------- paper */

const SIZES: PaperSize[] = ['A4', 'A5', 'A3', 'Letter', 'Legal']

export function PaperPick({ o, setPaper }: { o: ExportOptions; setPaper(p: Partial<ExportOptions['paper']>): void }) {
  const { pageSize, landscape } = o.paper
  const [mw, mh] = PAPER_MM[pageSize]
  return (
    <>
      <div className="xc-paper">
        <div className="xc-sizes">
          {SIZES.map((s) => (
            <button key={s} className={s === pageSize ? 'on' : ''} title={`${PAPER_MM[s][0]} x ${PAPER_MM[s][1]} mm`} onClick={() => setPaper({ pageSize: s })}>
              {s}
            </button>
          ))}
        </div>
        <div className="xc-turn">
          {[false, true].map((l) => {
            const k = 20 / Math.max(mw, mh)
            const w = (l ? mh : mw) * k
            const h = (l ? mw : mh) * k
            return (
              <button key={String(l)} className={landscape === l ? 'on' : ''} title={l ? 'Landscape' : 'Portrait'} aria-label={l ? 'Landscape' : 'Portrait'} onClick={() => setPaper({ landscape: l })}>
                <i style={{ width: w, height: h }} />
              </button>
            )
          })}
        </div>
      </div>
      <div className="xc-margins">
        {[
          { label: 'None', v: 0, p: 0 },
          { label: 'Narrow', v: 0.4, p: 3 },
          { label: 'Normal', v: 0.6, p: 5 },
          { label: 'Wide', v: 1, p: 8 },
        ].map((m) => (
          <button key={m.label} className={Math.abs(o.paper.margin - m.v) < 0.01 ? 'on' : ''} title={`${m.label} margins${m.v ? ` (${Math.round(m.v * 25.4)} mm)` : ''}`} onClick={() => setPaper({ margin: m.v })}>
            <i style={{ padding: m.p }}>
              <u />
            </i>
            <span>{m.label}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/* ---------------------------------------------------------------- slider */

/** Shows its value at once and applies it when the hand rests; double click or the number resets it. */
export function Slide({ label, value, min, max, reset, onChange }: { label: string; value: number; min: number; max: number; reset: number; onChange(v: number): void }) {
  const [v, setV] = useState(value)
  const t = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => setV(value), [value])
  useEffect(() => () => clearTimeout(t.current), [])
  const put = (n: number, wait = 110) => {
    n = Math.round(Math.min(max, Math.max(min, n)) * 100) / 100
    setV(n)
    clearTimeout(t.current)
    t.current = setTimeout(() => onChange(n), wait)
  }
  return (
    <div className="xc-slide">
      <div className="xc-slide-top">
        <span>{label}</span>
        <button title="Back to the usual size" onClick={() => put(reset, 0)}>
          {Math.round(v * 100)}%
        </button>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={0.05}
        value={v}
        style={{ ['--p' as any]: `${((v - min) / (max - min)) * 100}%` }}
        onChange={(e) => put(Number(e.target.value))}
        onDoubleClick={() => put(reset, 0)}
      />
    </div>
  )
}

/* ---------------------------------------------------------------- chips */

export interface ChipItem {
  id: string
  label: string
  on: boolean
  hint?: string
  icon: React.ReactNode
  set(v: boolean): void
}

const S = (d: string) => (
  <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
)
export const ChipIcon = {
  title: S('M5 6h14M12 6v13'),
  info: S('M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18'),
  cell: S('M4 5h16v14H4zM8 9h8'),
  ink: S('M4 20c4-1 3-6 7-6s2 5 5 4 2-6 4-8M14 4l6 6'),
  number: S('M9 4 7 20M17 4l-2 16M4 9h17M3 15h17'),
  running: S('M4 5h16M4 9h9M4 19h16'),
  line: S('M4 12h16M8 6h8M8 18h8'),
  keep: S('M6 4h12v16H6zM9 9h6M9 13h6'),
  toc: S('M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01'),
  sheet: S('M4 12h16M8 4h8v4H8zM8 16h8v4H8z'),
  fit: S('M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5'),
}

export function Chips({ items }: { items: (ChipItem | null | false | undefined)[] }) {
  return (
    <div className="xc-chips">
      {items.map(
        (c) =>
          c && (
            <button key={c.id} className={`xc-chip ${c.on ? 'on' : ''}`} aria-pressed={c.on} title={c.hint || c.label} onClick={() => c.set(!c.on)}>
              {c.icon}
              <span>{c.label}</span>
            </button>
          ),
      )}
    </div>
  )
}

/* ---------------------------------------------------------------- colors */

export function ThemePick({ value, onChange }: { value: ExportOptions['theme']; onChange(v: ExportOptions['theme']): void }) {
  return (
    <div className="xc-themes">
      <button className={value === 'light' ? 'on' : ''} title="Dark text on white, saves ink. Light text colors are darkened to stay readable." onClick={() => onChange('light')}>
        <i className="light">Aa</i>
        <span>Paper</span>
      </button>
      <button className={value === 'app' ? 'on' : ''} title="The colors you see in the app, cell colors included" onClick={() => onChange('app')}>
        <i className="app">Aa</i>
        <span>App colors</span>
      </button>
    </div>
  )
}

export function Seg<T extends string | boolean | number>({ value, options, onChange }: { value: T; options: { v: T; label: string; title?: string }[]; onChange(v: T): void }) {
  return (
    <div className="ex-seg">
      {options.map((o) => (
        <button key={String(o.v)} className={o.v === value ? 'on' : ''} title={o.title} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}
