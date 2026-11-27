import type { Frame } from './ascii'
import type { DaisyLook } from './species'

/**
 * Flower heads. Each draws around (hx, hy) with radius L (in rows); `bud` and
 * `bloom` (0..1) say how far it has opened. Coordinates inside are in row
 * units: dx = (x - hx) * aspect, dy = y - hy (down is positive).
 */

/** Draw a character in a palette colour, with an optional 3D shading tone (see Canvas). */
export type Put = (x: number, y: number, c: string, col: number, tone?: number) => void

export const LIT = 0
export const SHADOW = 1
export const HIGHLIGHT = 2
export const DEEP = 3

/**
 * Shading for a point on a rounded form of radius R, lit from the upper right
 * (where the sun is): treat it as a dome bulging towards us and see how much
 * it faces the light.
 */
export function domeTone(dx: number, dy: number, R: number): number {
  const u = dx / R
  const v = dy / R
  const z = Math.sqrt(Math.max(0, 1 - u * u - v * v))
  const light = u * 0.55 - v * 0.55 + z * 0.63
  return light > 0.76 ? HIGHLIGHT : light < 0.2 ? DEEP : light < 0.5 ? SHADOW : LIT
}

/** Shading across a cylinder (tulip cup, lavender spike): lit right, shadowed left. u = -1..1. */
export function cylinderTone(u: number): number {
  return u > 0.35 ? HIGHLIGHT : u < -0.65 ? DEEP : u < -0.15 ? SHADOW : LIT
}

export type HeadOpts = {
  put: Put
  hx: number
  hy: number
  L: number
  bud: number
  bloom: number
  /** rotation / swirl phase */
  rot: number
  /** how strongly it moves with the music, 0..1 */
  react: number
  petalCol: number
  innerCol: number
  centerCol: number
  f: Frame
  bands: Float32Array
  /** extra petal rotation from a dance move, radians */
  twist?: number
  /** bluebells: extra bell swing from a dance move, columns */
  swing?: number
}

/** Stable pseudo-random 0..1 per number, so textures don't flicker. */
export const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return s - Math.floor(s)
}

/** Run `cell` over the box around the head: rx columns-worth and ry rows each way (in row units). */
function scan(
  o: HeadOpts,
  rx: number,
  ryUp: number,
  ryDown: number,
  cell: (x: number, y: number, dx: number, dy: number) => void,
) {
  const a = o.f.aspect
  const xr = Math.ceil(rx / a) + 1
  for (let y = Math.floor(o.hy - ryUp - 1); y <= o.hy + ryDown + 1; y++) {
    for (let x = Math.floor(o.hx - xr); x <= o.hx + xr; x++) {
      cell(x, y, (x - o.hx) * a, y - o.hy)
    }
  }
}

/**
 * Radial petals around a centre: the song's own flower, and poppies, cosmos,
 * starflowers, black-eyed Susans, cornflowers and buttercups. The ramp is an
 * outline character then a fill character; shading gives the depth.
 */
export function drawDaisy(o: HeadOpts, look: DaisyLook) {
  const { put, L, bloom, f } = o
  const squish = 0.45 + 0.55 * bloom // buds are tall and narrow
  const inner = Math.max(0, (bloom - 0.45) / 0.55) * look.inner
  const centerR = Math.max(0.6, L * (look.centerSize ?? 0.18))
  const outline = look.ramp[0]
  const fill = look.ramp[look.ramp.length - 1]
  const reach = L * 1.3 + 0.5

  scan(o, reach * squish, reach, reach, (x, y, dx, dy) => {
    dx /= squish
    const r = Math.hypot(dx, dy)
    if (r > reach) return
    const theta = Math.atan2(dy, dx)
    const level = o.bands[Math.min(31, Math.floor((Math.abs(theta) / Math.PI) * 32))] * o.react
    const k = (look.petals / 2) * (theta - o.rot * look.spin - (o.twist ?? 0))
    let shape = look.fullness + (1 - look.fullness) * Math.abs(Math.cos(k)) ** look.sharpness
    if (look.jag > 0) shape *= 1 - look.jag * 0.12 * (0.5 + 0.5 * Math.sin(k * 6))
    const outerEdge = L * shape * (0.85 + 0.3 * level)
    const innerEdge = L * 0.6 * (0.25 + 0.75 * Math.abs(Math.sin(k)) ** look.sharpness) * inner

    const tone = domeTone(dx, dy, reach)
    if (r < centerR) {
      const sparkle = hash(x * 13 + y * 7 + Math.floor(f.t * 6)) < f.treble * look.sparkle * o.react
      put(x, y, sparkle ? '*' : look.center[(x + y) & 1], o.centerCol, domeTone(dx, dy, centerR * 1.3))
    } else if (r < innerEdge) {
      put(x, y, 'o', o.innerCol, tone)
    } else if (r < outerEdge) {
      put(x, y, outerEdge - r < 0.8 ? outline : fill, o.petalCol, tone)
    }
  })
}

/** A closed bud for the flowers that don't open radially. */
function drawBud(o: HeadOpts) {
  const h = 1 + Math.round(o.bud * 2)
  for (let j = 0; j < h; j++) {
    o.put(o.hx - 1, o.hy - j, '(', o.petalCol, SHADOW)
    o.put(o.hx, o.hy - j, 'o', o.innerCol)
    o.put(o.hx + 1, o.hy - j, ')', o.petalCol, HIGHLIGHT)
  }
  o.put(o.hx, o.hy - h, '^', o.petalCol, HIGHLIGHT)
}

/** A tall spike of little florets tapering to the top: lavender ('o') or lupine ('^'). */
export function drawSpike(o: HeadOpts, floret: string) {
  if (o.bloom < 0.15) return drawBud(o)
  const { put, L, f } = o
  const height = L * 1.8 * (0.6 + 0.4 * o.bloom)
  for (let y = Math.floor(o.hy - height); y <= o.hy; y++) {
    const u = (o.hy - y) / height // 0 at the bottom, 1 at the tip
    const half = L * 0.3 * (1 - 0.65 * u) * (0.6 + 0.4 * o.bloom)
    const xr = Math.ceil(half / f.aspect)
    for (let x = Math.floor(o.hx - xr); x <= o.hx + xr; x++) {
      const dx = (x - o.hx) * f.aspect
      if (Math.abs(dx) > half + 0.2 || hash(x * 5.3 + y * 9.1) < 0.12) continue
      put(x, y, floret, o.petalCol, cylinderTone(dx / Math.max(0.5, half)))
    }
  }
}

/** Stem colour (App.css .c1), for the bluebells' arching stalk. */
const STEM = 1

/** A row of little bells hanging from a stalk that arches outward. */
export function drawBluebell(o: HeadOpts) {
  if (o.bloom < 0.15) return drawBud(o)
  const { put, L, f } = o
  const dir = o.hx >= f.cols / 2 ? 1 : -1
  const at = (s: number) => ({
    x: o.hx + (dir * s * L * 1.5) / f.aspect,
    y: o.hy - Math.sin(s * Math.PI) * L * 0.45 + s * L * 0.35,
  })
  for (let s = 0; s <= 1; s += 0.04) {
    const p = at(s)
    put(p.x, p.y, s < 0.45 ? (dir > 0 ? '/' : '\\') : s < 0.6 ? '-' : dir > 0 ? '\\' : '/', STEM)
  }
  const bells = Math.max(1, Math.round(3 * o.bloom))
  for (let b = 0; b < bells; b++) {
    const p = at(0.35 + b * 0.27)
    // Outer bells swing a little further and later, like real ones on a stalk.
    const swing = Math.round(Math.sin(f.t * 1.5 + b) * 0.5 * o.react + (o.swing ?? 0) * (0.7 + 0.3 * b))
    put(p.x + swing, p.y + 1, '|', STEM)
    put(p.x + swing - 1, p.y + 2, '(', o.petalCol, SHADOW)
    put(p.x + swing, p.y + 2, 'o', o.petalCol)
    put(p.x + swing + 1, p.y + 2, ')', o.petalCol, HIGHLIGHT)
  }
}

/** A dandelion clock: a round head of fine spokes with soft tips. */
export function drawDandelion(o: HeadOpts) {
  if (o.bloom < 0.15) return drawBud(o)
  const { put, L } = o
  const R = L * 0.8 * (0.7 + 0.3 * o.bloom)
  const spokes = 12
  scan(o, R * 1.1, R * 1.1, R * 1.1, (x, y, dx, dy) => {
    const r = Math.hypot(dx, dy)
    if (r > R) return
    const tone = domeTone(dx, dy, R)
    if (r < 0.15 * L) return put(x, y, 'o', o.petalCol, tone)
    const k = ((Math.atan2(dy, dx) - (o.twist ?? 0) * 0.5) / (2 * Math.PI)) * spokes
    const off = Math.abs(k - Math.round(k)) * ((2 * Math.PI * r) / spokes) // distance from the spoke, rows
    if (r > R - 0.8) {
      if (off < 0.9) put(x, y, '*', o.petalCol, tone)
    } else if (off < 0.3) put(x, y, '.', o.petalCol, tone)
  })
}

/** Clover: a small round head of tiny florets. */
export function drawClover(o: HeadOpts) {
  if (o.bloom < 0.15) return drawBud(o)
  const { put, L } = o
  const R = L * 0.6 * (0.75 + 0.25 * o.bloom)
  scan(o, R * 1.1, R * 1.2, R, (x, y, dx, dy) => {
    const r = Math.hypot(dx, dy * 0.9)
    if (r > R) return
    put(x, y, r > R - 0.7 ? 'O' : 'o', o.petalCol, domeTone(dx, dy, R))
  })
}

/** Queen Anne's lace: a flat-topped, airy umbel of tiny white florets. */
export function drawLace(o: HeadOpts) {
  if (o.bloom < 0.15) return drawBud(o)
  const { put, L } = o
  const W = L * 1.0 * (0.7 + 0.3 * o.bloom)
  const H = L * 0.45
  scan(o, W * 1.05, H * 1.4, 0.5, (x, y, dx, dy) => {
    const u = dx / W
    const v = (dy + H * 0.3) / H
    if (dy > 0.3 || u * u + v * v > 1) return
    // Florets sit on a dome, so turning it (twist) slides them round like a parasol.
    const around = Math.asin(Math.max(-1, Math.min(1, u))) + (o.twist ?? 0)
    const h = hash(Math.round(around * W * 1.2) * 3.3 + y * 7.7)
    if (h < 0.35) return // lacy gaps
    put(x, y, h > 0.8 ? 'o' : '.', o.petalCol, domeTone(dx, dy + H * 0.3, W))
  })
}
