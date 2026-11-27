import { hash, type Put } from './flowers'

/** Sky effects the lyrics can bring on (see imagery.ts). Palette indexes are styled in App.css. */
export const SUN = 38
export const RAIN = 39
export const BIRD = 40
export const MOON = 42
export const LYRIC = 44
export const CLOUD = 47

type Scene = { put: Put; cols: number; rows: number; aspect: number; t: number; groundY: number }

/** A sun with turning rays that rises from behind the ground as `level` goes up. */
export function drawSun(s: Scene, level: number) {
  if (level < 0.03) return
  const r = Math.max(2, s.rows * 0.06)
  const cx = s.cols * 0.8
  const cy = s.groundY - (s.groundY - s.rows * 0.18) * level
  const xr = Math.ceil((r + 3) / s.aspect)
  for (let y = Math.floor(cy - r - 3); y <= cy + r + 3; y++) {
    if (y >= s.groundY) continue // it's behind the ground
    for (let x = Math.floor(cx - xr); x <= cx + xr; x++) {
      const dx = (x - cx) * s.aspect
      const dy = y - cy
      const d = Math.hypot(dx, dy)
      if (d < r) s.put(x, y, d > r - 0.8 ? 'O' : '@', SUN)
      else if (d < r + 2.5 && level > 0.3) {
        // Eight rays, slowly turning, drawn along their direction.
        const a = Math.atan2(dy, dx) - s.t * 0.15
        const k = (((a / (Math.PI / 4)) % 8) + 8) % 8
        if (Math.abs(k - Math.round(k)) < 0.12) {
          const dir = (((Math.round(k) + Math.round((s.t * 0.15) / (Math.PI / 4))) % 4) + 4) % 4
          s.put(x, y, '-\\|/'[dir], SUN)
        }
      }
    }
  }
}

/** A crescent moon high on the left. */
export function drawMoon(s: Scene, level: number) {
  if (level < 0.03) return
  const r = Math.max(2, s.rows * 0.055)
  const cx = s.cols * 0.18
  const cy = s.rows * 0.14 + (1 - level) * s.rows * 0.25
  const xr = Math.ceil(r / s.aspect) + 1
  for (let y = Math.floor(cy - r); y <= cy + r; y++) {
    for (let x = Math.floor(cx - xr); x <= cx + xr; x++) {
      const dx = (x - cx) * s.aspect
      const dy = y - cy
      const inDisk = Math.hypot(dx, dy) < r
      const inShadow = Math.hypot(dx - r * 0.55, dy - r * 0.15) < r * 0.85
      if (inDisk && !inShadow) s.put(x, y, Math.hypot(dx, dy) > r - 0.9 ? '(' : 'C', MOON)
    }
  }
}

/** A few birds crossing the sky, flapping. More of them the stronger `level` is. */
export function drawBirds(s: Scene, level: number) {
  const n = level * 5
  for (let i = 0; i < n; i++) {
    const speed = 5 + 4 * hash(i + 31)
    const span = s.cols + 20
    const x = ((s.t * speed + hash(i + 17) * span) % span) - 10
    const y = s.rows * (0.08 + 0.2 * hash(i + 3)) + Math.sin(s.t * 1.3 + i) * 1.2
    const up = Math.sin(s.t * 7 + i * 2) > 0
    s.put(x - 1, y, up ? '\\' : '-', BIRD)
    s.put(x, y, 'v', BIRD)
    s.put(x + 1, y, up ? '/' : '-', BIRD)
  }
}

const CLOUD_SHAPES = [
  ['   .--.', ' .(    ).', '(___.__)__)'],
  ['  .-~~-.', ' (      )~.', '(__________)'],
  [' .--.', '(____)'],
]

/** A few faint clouds drifting down past us as we rise (`offset` rows so far). */
export function drawClouds(s: Scene, offset: number) {
  const span = s.groundY + 6
  for (let k = 0; k < 6; k++) {
    const shape = CLOUD_SHAPES[k % CLOUD_SHAPES.length]
    const x = Math.round(hash(k * 5.1 + 2) * (s.cols - 12) + Math.sin(s.t * 0.05 + k) * 4)
    // Each cloud passes at its own pace, re-entering from the top when it leaves.
    const y = Math.round(((hash(k * 2.3) * span + offset * (0.7 + 0.3 * hash(k + 9))) % span) - 4)
    shape.forEach((row, j) => {
      const yy = y + j
      if (yy < 0 || yy >= s.groundY - 1) return // they pass behind the ground
      for (let c = 0; c < row.length; c++) if (row[c] !== ' ') s.put(x + c, yy, row[c], CLOUD)
    })
  }
}

/** Slanting rain, heavier the stronger `level` is. */
export function drawRain(s: Scene, level: number) {
  const n = Math.floor(level * s.cols * s.rows * 0.015)
  for (let i = 0; i < n; i++) {
    const speed = 18 + 8 * hash(i + 2)
    const y = (hash(i + 7) * s.groundY + s.t * speed) % s.groundY
    const x = (((hash(i * 1.3) * s.cols - y * 0.3) % s.cols) + s.cols) % s.cols
    s.put(x, y, hash(i + 11) > 0.3 ? '/' : '.', RAIN)
  }
}

/** The line being sung, faintly across the top of the sky. */
export function drawLyric(s: Scene, line: string) {
  const text = line.length > s.cols - 4 ? line.slice(0, s.cols - 5) + '~' : line
  const x0 = Math.round((s.cols - text.length) / 2)
  for (let j = 0; j < text.length; j++) if (text[j] !== ' ') s.put(x0 + j, 1, text[j], LYRIC)
}

/**
 * The sky's colour over a song: dawn → day → golden hour → dusk. Kept dark so
 * the ASCII stays readable. Returns CSS colours for the top of the sky and the
 * horizon at song progress p (0..1).
 */
const SKY_STOPS: { at: number; top: number[]; horizon: number[] }[] = [
  { at: 0, top: [24, 20, 48], horizon: [64, 30, 52] }, // dawn: indigo over rose
  { at: 0.35, top: [16, 30, 52], horizon: [62, 48, 34] }, // day: blue over warm haze
  { at: 0.68, top: [44, 28, 22], horizon: [92, 52, 22] }, // golden hour
  { at: 1, top: [12, 12, 30], horizon: [48, 24, 58] }, // dusk: navy over violet
]
export function skyColors(p: number) {
  p = Math.max(0, Math.min(1, p))
  let i = 0
  while (i < SKY_STOPS.length - 2 && p > SKY_STOPS[i + 1].at) i++
  const a = SKY_STOPS[i]
  const b = SKY_STOPS[i + 1]
  const u = (p - a.at) / (b.at - a.at)
  const mix = (x: number[], y: number[]) =>
    `rgb(${x.map((v, k) => Math.round(v + (y[k] - v) * u)).join(' ')})`
  return { top: mix(a.top, b.top), horizon: mix(a.horizon, b.horizon) }
}
