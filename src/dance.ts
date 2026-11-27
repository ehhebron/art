import { clamp, smoothstep } from './ascii'
import type { Choreo } from './choreo'
import type { SectionKind } from './beatmap'
import { RADIAL, type FlowerType } from './species'

/**
 * Dance: flowers moving to a song's beat grid, as a pure function of song time
 * (so seeking, pausing and replaying all just work).
 *
 * A routine is a list of moves placed on beats ("bar 5, beat 1: everyone
 * drifts left for 4 beats"), a slow drift underneath them that's locked to the
 * grid, and freezes (everything holds still for a beat, then melts back).
 *
 * The motion is meant to feel dreamy: each move starts right on its beat and
 * then takes its time to settle, the stem moves first with the head trailing
 * behind it, and wildflowers can pick a move up a beat or more after the
 * song's flower, so it rolls across the bouquet like wind through a field.
 */

/** How a plant is posed at a moment. Distances are in head radii, so they suit any size of flower. */
export type Pose = {
  /** sideways, at the head (positive = right) */
  sway: number
  /** up (stem stretches) or down (negative) */
  lift: number
  /** whole stem tilting sideways */
  lean: number
  /** petal rotation, radians */
  twist: number
  /** opening wider (+) or closing (-), roughly -0.5..0.5 */
  open: number
  /** glowing, 0..1 */
  glow: number
  /** bluebells: how far the bells swing (columns) */
  swing: number
  /** shedding petals or seeds, 0..1 */
  shed: number
}
export const restPose = (): Pose => ({ sway: 0, lift: 0, lean: 0, twist: 0, open: 0, glow: 0, swing: 0, shed: 0 })

export type Move =
  | 'drift'
  | 'floatUp'
  | 'breathe'
  | 'unfurl'
  | 'spiral'
  | 'dipRise'
  | 'lean'
  | 'bow'
  | 'sigh'
  | 'nod'
  | 'glow'
  | 'trail'
  | 'bell'

/** Who a move is for: everyone, the song's flower, the wildflowers, a kind, or one wildflower by index. */
export type Who = 'all' | 'hero' | 'wild' | 'radial' | 'spike' | FlowerType | number

export type Ev = {
  /** beat (index into the grid's beats, fractional for off-beats) */
  b: number
  move: Move
  /** length in beats */
  dur: number
  amp: number
  dir: 1 | -1
  who: Who
  /** start this many beats later per ring outward from the middle (a ripple) */
  stagger?: number
  /** wildflowers start this many beats later per index (0-3), so they move out of step */
  spread?: number
}

/** Everything holds its pose for `hold` beats, then melts back into the music over `melt` beats. */
export type Freeze = { b: number; hold: number; melt: number }

/** How a part of the song moves overall. */
export type Feel = {
  /** slow drift underneath the moves */
  drift: number
  /** beats each ring of wildflowers trails the one inside it (0 = in unison) */
  delay: number
  /** gentle bob */
  bob: number
  /** petals slowly turning, radians per beat */
  spin: number
}

export type Span = { b0: number; b1: number; kind: SectionKind }

/** A plant in the bouquet: the song's flower (i = -1) or wildflower i, `ring` steps out from the middle. */
export type Plant = { i: number; type: 'hero' | FlowerType; ring: number }

// ---------------------------------------------------------------------------
// The beat grid

/** Continuous beat number at time t (extrapolated past either end). */
export function beatAt(B: number[], t: number): number {
  const n = B.length
  if (n < 2) return t * 2
  if (t <= B[0]) return (t - B[0]) / (B[1] - B[0])
  if (t >= B[n - 1]) return n - 1 + (t - B[n - 1]) / (B[n - 1] - B[n - 2])
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (B[m] <= t) lo = m
    else hi = m
  }
  return lo + (t - B[lo]) / (B[lo + 1] - B[lo])
}

/** Time of (fractional) beat b. */
export function timeAt(B: number[], b: number): number {
  const n = B.length
  if (n < 2) return b / 2
  if (b <= 0) return B[0] + b * (B[1] - B[0])
  if (b >= n - 1) return B[n - 1] + (b - n + 1) * (B[n - 1] - B[n - 2])
  const i = Math.floor(b)
  return B[i] + (b - i) * (B[i + 1] - B[i])
}

// ---------------------------------------------------------------------------
// Shapes

const TAU = Math.PI * 2

/** Rises fast from the beat (over `a` of the move), then floats slowly back. */
function swell(u: number, a = 0.12) {
  if (u <= 0 || u >= 1) return 0
  if (u < a) {
    const x = u / a
    return 1 - (1 - x) ** 3
  }
  return 0.5 + 0.5 * Math.cos((Math.PI * (u - a)) / (1 - a))
}
/** Rises, holds, releases. */
function plateau(u: number, a = 0.25, h = 0.6) {
  if (u <= 0 || u >= 1) return 0
  if (u < a) return smoothstep(0, 1, u / a)
  if (u < h) return 1
  return 1 - smoothstep(0, 1, (u - h) / (1 - h))
}

function applyMove(p: Pose, ev: Ev, u: number, k: number) {
  const a = ev.amp * k
  const d = ev.dir
  switch (ev.move) {
    case 'drift':
      p.sway += d * 1.1 * a * swell(u, 0.18)
      break
    case 'floatUp':
      p.lift += 0.9 * a * swell(u, 0.2)
      p.glow += 0.25 * a * swell(u, 0.1)
      break
    case 'breathe':
      p.open += 0.4 * a * swell(u, 0.3)
      break
    case 'unfurl':
      p.open += 0.5 * a * swell(u, 0.15)
      p.twist += d * 0.9 * a * swell(u, 0.35)
      p.lift += 0.3 * a * swell(u, 0.2)
      break
    case 'spiral': {
      // A lazy loop: the head circles while the petals turn and turn back.
      const f = Math.sin(Math.PI * clamp(u))
      p.sway += d * 0.7 * a * Math.sin(TAU * u) * f
      p.lift += 0.45 * a * (1 - Math.cos(TAU * u)) * 0.5 * f
      p.twist += d * 1.6 * a * swell(u, 0.45)
      break
    }
    case 'dipRise':
      p.lift += a * (u < 0.3 ? -0.6 * Math.sin((Math.PI * u) / 0.3) : 0.75 * swell((u - 0.3) / 0.7, 0.3))
      break
    case 'lean':
      p.lean += d * 1.0 * a * plateau(u)
      p.lift -= 0.15 * a * plateau(u)
      break
    case 'bow':
      p.lift -= 0.55 * a * swell(u, 0.2)
      p.lean += d * 0.5 * a * swell(u, 0.2)
      p.open -= 0.12 * a * swell(u, 0.2)
      break
    case 'sigh':
      p.open -= 0.3 * a * swell(u, 0.15)
      p.lift -= 0.3 * a * swell(u, 0.15)
      break
    case 'nod':
      p.lift -= 0.3 * a * swell(u, 0.1)
      break
    case 'glow':
      p.glow += a * swell(u, 0.06)
      break
    case 'trail':
      p.shed += a * swell(u, 0.08)
      break
    case 'bell':
      p.swing += d * 1.2 * a * swell(u, 0.25)
      break
  }
}

const SPIKES = new Set<string>(['lavender', 'lupine'])

function matches(who: Who, pl: Plant) {
  if (who === 'all') return true
  if (who === 'hero') return pl.i < 0
  if (who === 'wild') return pl.i >= 0
  if (typeof who === 'number') return pl.i === who
  if (who === 'radial') return pl.type !== 'hero' && RADIAL.has(pl.type)
  if (who === 'spike') return SPIKES.has(pl.type)
  return who === pl.type
}

/** How each kind of flower carries a move: how far the head trails the stem, and how big it moves. */
function flavour(pl: Plant) {
  if (pl.i < 0) return { lag: 0.12, sway: 1, size: 1 }
  if (SPIKES.has(pl.type)) return { lag: 0.38, sway: 1.5, size: 0.8 } // kelp
  if (pl.type === 'bluebell') return { lag: 0.22, sway: 0.8, size: 0.75 }
  if (pl.type === 'lace') return { lag: 0.26, sway: 0.9, size: 0.75 }
  if (pl.type === 'dandelion') return { lag: 0.2, sway: 0.9, size: 0.75 }
  return { lag: 0.16, sway: 1, size: 0.75 }
}

// ---------------------------------------------------------------------------
// Routines

export type Routine = {
  /** when each flower opens, on this song's clock */
  choreo: Choreo
  /** the bouquet lifts off between these song times (seconds) */
  lift: { from: number; to: number } | null
  /** stem and head poses for a plant at song time t */
  pose(t: number, pl: Plant): { stem: Pose; head: Pose }
  /** freezes that start in (t0, t1], for scattering visitors and puffing pollen */
  momentsBetween(t0: number, t1: number): number
  /** the beat number at time t, held still during freezes (for turning the camera) */
  beatNow(t: number): number
  /** how loud the song is at time t compared with its average (1), from its recording */
  loudness(t: number): number
}

export type RoutineSpec = {
  /** the song's beats, seconds on its clock */
  beats: number[]
  events: Ev[]
  freezes: Freeze[]
  spans: Span[]
  feel: Record<SectionKind, Feel>
  choreo: Choreo
  lift: { from: number; to: number } | null
  /** loudness at time t relative to the song's average; 1 throughout if unknown */
  loudness?: (t: number) => number
}

/** Beats over which one section's feel blends into the next. */
const BLEND = 8

export function makeRoutine(spec: RoutineSpec): Routine {
  const events = [...spec.events].sort((a, b) => a.b - b.b)
  const freezes = [...spec.freezes].sort((a, b) => a.b - b.b)
  const spans = [...spec.spans].sort((a, b) => a.b0 - b.b0)
  const maxReach = events.reduce((m, e) => Math.max(m, e.dur + (e.stagger ?? 0) * 4 + (e.spread ?? 0) * 3), 0)
  const { beats, feel } = spec

  const spanIdx = (b: number) => {
    let lo = 0
    let hi = spans.length - 1
    if (!spans.length || b < spans[0].b0) return -1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (spans[m].b0 <= b) lo = m
      else hi = m - 1
    }
    return lo
  }
  const QUIET: Feel = { drift: 0.25, delay: 1.5, bob: 0.1, spin: 0 }
  /** The feel at beat b, blended in from the previous section's over its first beats. */
  const feelAt = (b: number): Feel => {
    const i = spanIdx(b)
    if (i < 0) return QUIET
    const cur = feel[spans[i].kind]
    const prev = i > 0 ? feel[spans[i - 1].kind] : QUIET
    const k = smoothstep(0, 1, (b - spans[i].b0) / BLEND)
    return {
      drift: prev.drift + (cur.drift - prev.drift) * k,
      delay: prev.delay + (cur.delay - prev.delay) * k,
      bob: prev.bob + (cur.bob - prev.bob) * k,
      spin: prev.spin + (cur.spin - prev.spin) * k,
    }
  }
  /** Accumulated petal spin up to beat b (integral of the feel's spin rate, roughly). */
  const spinTo = (b: number) => {
    let total = 0
    for (const s of spans) {
      if (s.b0 >= b) break
      const rate = feel[s.kind].spin
      total += rate * (Math.min(b, s.b1) - s.b0)
    }
    return total
  }

  /** Freezes bend time: hold still, then catch back up. */
  const frozen = (b: number) => {
    for (const f of freezes) {
      if (f.b > b) break
      const e = b - f.b
      if (e < f.hold) return f.b
      if (e < f.hold + f.melt) return f.b + (b - f.b) * smoothstep(0, 1, (e - f.hold) / f.melt)
    }
    return b
  }

  const lowerBound = (b: number) => {
    let lo = 0
    let hi = events.length
    while (lo < hi) {
      const m = (lo + hi) >> 1
      if (events[m].b < b) lo = m + 1
      else hi = m
    }
    return lo
  }

  function poseAt(t: number, pl: Plant, fl: ReturnType<typeof flavour>): Pose {
    const p = restPose()
    const real = beatAt(beats, t)
    const b0 = frozen(real)
    const fe = feelAt(b0)
    const b = b0 - fe.delay * pl.ring
    const k = fl.size

    // Underneath: a slow sway over two bars and a bob over four, locked to the grid.
    p.sway += fe.drift * Math.sin((TAU * b) / 8)
    p.lift += fe.bob * Math.sin((TAU * b) / 16 + 1)
    p.open += 0.06 * Math.sin((TAU * b) / 8 + 2)
    p.twist += spinTo(b) * (pl.i < 0 ? 1 : 0.6)
    if (pl.type === 'lace') p.twist += (TAU * b) / 32 // a parasol turning slowly

    for (let j = lowerBound(b - maxReach); j < events.length; j++) {
      const ev = events[j]
      if (ev.b > b) break
      if (!matches(ev.who, pl)) continue
      const start = ev.b + (ev.stagger ?? 0) * pl.ring + (ev.spread && pl.i >= 0 ? ev.spread * (pl.i % 4) : 0)
      const u = (b - start) / ev.dur
      if (u <= 0 || u >= 1) continue
      applyMove(p, ev, u, k)
    }
    p.sway *= fl.sway
    p.glow = clamp(p.glow)
    p.shed = clamp(p.shed)
    return p
  }

  return {
    choreo: spec.choreo,
    lift: spec.lift,
    pose(t, pl) {
      const fl = flavour(pl)
      return { stem: poseAt(t, pl, fl), head: poseAt(t - fl.lag, pl, fl) }
    },
    momentsBetween(t0, t1) {
      const a = beatAt(beats, t0)
      const c = beatAt(beats, t1)
      if (c <= a || c - a > 2) return 0
      return freezes.filter((f) => f.b > a && f.b <= c).length
    },
    beatNow(t) {
      return frozen(beatAt(beats, t))
    },
    loudness: spec.loudness ?? (() => 1),
  }
}
