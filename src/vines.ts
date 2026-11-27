import { clamp } from './ascii'
import type { Phrase } from './beatmap'
import { hash, LIT, SHADOW, type Put } from './flowers'

/**
 * Violin vines: every stretch of violin grows a vine out of the bouquet's base.
 * It reaches out low, rises, and curls into a scroll at its tip, like the head
 * of a violin, growing for exactly as long as the phrase lasts, so a long bowed
 * note makes a long vine. Once a bar a blossom opens wherever the tip has got
 * to, so the busiest violin parts leave vines covered in flowers.
 *
 * Everything is worked out from song time, so seeking just works. Up to eight
 * vines show at once (four each side); a ninth takes the oldest one's place,
 * which withers away as the new one starts.
 */

// Palette indexes (App.css).
export const VINE = 50
export const BLOSSOM = 51
export const BLOSSOM_CENTER = 52
const DIM = 8

const SLOTS = 8
/** how long a replaced vine takes to wither */
const WITHER = 2

export type VineScene = {
  put: Put
  phrases: Phrase[]
  /** song time now, and at the last frame (for spotting blossoms that just opened) */
  t: number
  prevT: number | null
  /** the song's beats (for when blossoms open), seconds; empty to space them evenly */
  beats: number[]
  baseX: number
  baseY: number
  /** rows available above the base */
  height: number
  aspect: number
  /** current beat number, for swaying with the music */
  beat: number
  /** called where a blossom has just opened */
  opened: (x: number, y: number) => void
}

/** Blossom times in a phrase: once a bar (every 4 beats), or every 1.6 s without a beat grid. */
function blossomTimes(p: Phrase, beats: number[]) {
  const out: number[] = []
  if (beats.length > 1) {
    let k = 0
    for (const b of beats) {
      if (b < p.t0 - 0.05) continue
      if (b >= p.t1) break
      if (k++ % 4 === 0) out.push(b)
    }
  } else for (let t = p.t0; t < p.t1; t += 1.6) out.push(t)
  return out
}

/** Points along a vine, in screen cells, from base to tip. */
function vinePath(i: number, len: number, sc: VineScene) {
  const slot = i % SLOTS
  const side = slot % 2 ? -1 : 1
  const tier = slot >> 1
  const h = hash(i * 7.3 + 1)
  // Low and outward to start, turning up, then curling tight at the tip (the scroll).
  let theta = side > 0 ? 0.3 + tier * 0.18 : Math.PI - 0.3 - tier * 0.18
  const sway = 0.25 * Math.sin((Math.PI * 2 * sc.beat) / 8 + slot * 0.9)
  let x = sc.baseX + side * (2 + tier * 2)
  let y = sc.baseY - 1 - tier * 0.8
  const pts: { x: number; y: number; theta: number }[] = []
  const ds = 0.3
  const tipCurl = 0.8 + 0.4 * h
  for (let s = 0; s <= len; s += ds) {
    const u = s / Math.max(1, len)
    pts.push({ x, y, theta })
    const k = side * (0.025 + tipCurl * u ** 5) + side * sway * 0.04
    theta += k * ds
    x += (Math.cos(theta) * ds) / sc.aspect
    y -= Math.sin(theta) * ds
  }
  return { pts, side }
}

function charFor(theta: number, aspect: number) {
  // Direction on screen (columns vs rows), folded into a half turn.
  const dx = Math.cos(theta) / aspect
  const dy = Math.sin(theta)
  const a = Math.atan2(dy, dx)
  const deg = (((a * 180) / Math.PI) % 180 + 180) % 180
  if (deg < 20 || deg > 160) return '~'
  if (deg < 65) return '/'
  if (deg < 115) return '|'
  return '\\'
}

function drawBlossom(put: Put, x: number, y: number, open: number, big: boolean) {
  if (open < 0.25) return put(x, y, '.', BLOSSOM)
  if (open < 0.55) return put(x, y, 'o', BLOSSOM)
  put(x, y, '@', BLOSSOM_CENTER)
  put(x - 1, y, big ? '(' : 'o', BLOSSOM, SHADOW)
  put(x + 1, y, big ? ')' : 'o', BLOSSOM, LIT)
  if (big) {
    put(x - 2, y, 'o', BLOSSOM, SHADOW)
    put(x + 2, y, 'o', BLOSSOM)
    put(x - 1, y - 1, 'o', BLOSSOM)
    put(x + 1, y - 1, 'o', BLOSSOM)
    put(x - 1, y + 1, 'o', BLOSSOM, SHADOW)
    put(x + 1, y + 1, 'o', BLOSSOM, SHADOW)
  } else {
    put(x, y - 1, '.', BLOSSOM)
    put(x, y + 1, "'", BLOSSOM, SHADOW)
  }
}

export function drawVines(sc: VineScene) {
  const { put, phrases, t } = sc
  phrases.forEach((p, i) => {
    if (t < p.t0) return
    // Replaced by a newer vine in the same place? Wither, then go.
    const next = phrases[i + SLOTS]
    const withering = next && t >= next.t0 ? (t - next.t0) / WITHER : 0
    if (withering >= 1) return

    const dur = Math.max(0.8, p.t1 - p.t0)
    const full = clamp(6 + dur * 2, 6, sc.height * 0.6) * (0.8 + 0.4 * hash(i * 3.1))
    const u = clamp((t - p.t0) / dur)
    const grow = 1 - (1 - u) * (1 - u) // starts quickly, eases in
    const len = full * grow
    const { pts, side } = vinePath(i, len, sc)
    if (!pts.length) return
    const col = withering > 0 ? DIM : VINE
    const tone = side > 0 ? LIT : SHADOW

    pts.forEach((q, j) => {
      if (withering > 0 && hash(j * 1.7 + i) < withering) return // falling apart
      put(q.x, q.y, charFor(q.theta, sc.aspect), col, tone)
      // Little leaves, alternating sides.
      if (j % 9 === 4 && j < pts.length - 4) {
        const nx = -Math.sin(q.theta) * (j % 18 < 9 ? 1 : -1)
        const ny = -Math.cos(q.theta) * (j % 18 < 9 ? 1 : -1)
        put(q.x + nx / sc.aspect, q.y + ny, j % 18 < 9 ? "'" : ',', col, tone)
      }
    })
    const tip = pts[pts.length - 1]
    // The scroll at the tip once the phrase is done; a growing point until then.
    put(tip.x, tip.y, u >= 1 ? '@' : '.', col)

    if (withering > 0) return
    // Blossoms open where the tip was on their beat.
    blossomTimes(p, sc.beats).forEach((bt, k) => {
      if (bt > t) return
      const f = clamp((bt - p.t0) / dur)
      if (f < 0.15 && dur > 2) return // keep the base of the vine clear
      const at = Math.floor((full * (1 - (1 - f) * (1 - f))) / 0.3)
      const q = pts[Math.min(pts.length - 1, at)]
      if (!q) return
      const off = k % 2 ? 1 : -1
      const x = q.x + (-Math.sin(q.theta) * off) / sc.aspect
      const y = q.y - Math.cos(q.theta) * off
      drawBlossom(put, x, y, clamp((t - bt) / 0.6), p.s > 0.6 && k % 3 === 2)
      if (sc.prevT !== null && sc.prevT < bt && bt <= t) sc.opened(x, y)
    })
  })
}
