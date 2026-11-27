/** Everything the renderer gets each animation frame. All levels are 0..1. */
export type Frame = {
  cols: number
  rows: number
  /** character width / character height, for drawing round shapes */
  aspect: number
  freq: Uint8Array
  binHz: number
  t: number
  /** time that speeds up with loudness */
  phase: number
  bass: number
  mid: number
  treble: number
  energy: number
  /** jumps to 1 on a beat, then decays */
  beat: number
}

/**
 * A multi-colour frame: per cell a character, a palette index (App.css .cN)
 * and a shading tone for 3D lighting (0 lit normally, 1 shadow, 2 highlight,
 * 3 deep shadow; App.css .tN).
 */
export type Canvas = {
  cols: number
  chars: string[]
  colors: Uint8Array
  tones: Uint8Array
}

export const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
/** 0 below a, 1 above b, eased in between. */
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
/** Seconds as m:ss. */
export const fmtTime = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** Map 0..1 to an FFT bin on a log scale (40 Hz – 16 kHz), like we hear pitch. */
export function logBin(x: number, f: Frame): number {
  const lo = 40 / f.binHz
  const hi = Math.min(16000 / f.binHz, f.freq.length - 1)
  return Math.floor(lo * Math.pow(hi / lo, x))
}

/** Fill `out` with spectrum levels, low to high pitch. */
export function bandLevels(f: Frame, out: Float32Array) {
  const n = out.length
  for (let i = 0; i < n; i++) {
    const a = logBin(i / n, f)
    const b = Math.max(a + 1, logBin((i + 1) / n, f))
    let sum = 0
    for (let k = a; k < b; k++) sum += f.freq[k]
    out[i] = sum / (b - a) / 255
  }
}

const ESC: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;' }

/** Turn a Canvas into HTML, merging neighbouring same-colour cells into one span. */
export function canvasToHtml({ cols, chars, colors, tones }: Canvas): string {
  let html = ''
  let run = ''
  let cur = 0 // colour * 4 + tone
  const flush = () => {
    if (run) {
      const col = cur >> 2
      const tone = cur & 3
      html += col ? `<span class="c${col}${tone ? ` t${tone}` : ''}">${run}</span>` : run
    }
    run = ''
  }
  for (let i = 0; i < chars.length; i++) {
    if (i > 0 && i % cols === 0) {
      flush()
      html += '\n'
    }
    const c = chars[i]
    const col = c === ' ' ? cur : (colors[i] << 2) | tones[i] // spaces join whatever run they're in
    if (col !== cur) {
      flush()
      cur = col
    }
    run += ESC[c] ?? c
  }
  flush()
  return html
}
