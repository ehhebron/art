import { bandLevels, clamp, smoothstep, type Canvas, type Frame } from './ascii'
import {
  drawBluebell,
  drawClover,
  drawDaisy,
  drawDandelion,
  drawLace,
  drawSpike,
  DEEP,
  hash,
  LIT,
  SHADOW,
  type HeadOpts,
  type Put,
} from './flowers'
import type { Choreo } from './choreo'
import { beatAt, type Plant, type Pose, type Routine } from './dance'
import type { Imagery } from './imagery'
import { makeRoots, ROOT, SOIL } from './roots'
import { drawBirds, drawClouds, drawLyric, drawMoon, drawRain, drawSun } from './sky'
import { makeVisitors } from './visitors'
import { BLOSSOM, drawVines } from './vines'
import type { Phrase } from './beatmap'
import { BOUQUET_SIZE, companionLook, DEFAULT_SPECIES, RADIAL, type Companion, type Species } from './species'

/**
 * Garden: a single flower that grows into a bouquet over the course of a song.
 *
 * The song's own flower (its Species, see species.ts) grows into a closed bud
 * during the intro and opens when the song first lifts (the band kicking in,
 * a chorus, a drop). Each lift after that opens a wildflower (in colours that
 * go with it) sprouting from the same base, until the bouquet is complete and tied with a ribbon.
 *
 * - A file has been measured up front (choreo.ts), so each bud is timed to be
 *   ready just as its lift arrives.
 * - Live audio can't be seen ahead, so the next flower always waits as a bud
 *   and opens on the hit the moment a lift is heard.
 *
 * Butterflies and bees visit open flowers (visitors.ts), roots grow below
 * the soil and branch with the bass (roots.ts), and on the song's biggest
 * drop every flower flares (App zooms the scene with it).
 *
 * Quiet sections half-close the flowers; loud ones open them wide. Moment to
 * moment everything sways with the mids, petals stretch with the spectrum, and
 * beats burst pollen.
 *
 * When a song ends its flower is retired to the memory garden: a row of
 * smaller flowers along the ground, one per song, labelled with the track name.
 */

// Palette indexes: App.css styles these as .c1 … .c8.
const STEM = 1
const LEAF = 2
const PETAL = 3
const PETAL_INNER = 4
const CENTER = 5
const POLLEN = 6
const GRASS = 7
const DIM = 8
/** Nearer stars, brighter (App.css). */
const STAR_MID = 48
const STAR_NEAR = 49

/** How many past songs the memory garden keeps. Each gets two palette slots from .c9 up. */
export const MEMORY_SLOTS = 8
export const memoryPalette = (slot: number) => ({ petal: 9 + slot * 2, inner: 10 + slot * 2 })
/** Bouquet companions use .c25 … .c36, the ribbon .c37. */
export const companionPalette = (i: number) => ({ petal: 25 + i * 2, inner: 26 + i * 2 })
export const RIBBON = 37
/** Lyric imagery: love hearts and fire embers (sky colours are in sky.ts). */
const HEART = 41
const EMBER = 43

/**
 * What the lyrics are doing: effect levels, the line to show across the sky
 * (or null), and the line being sung for the song's flower to spell (or null).
 */
export type Sky = {
  imagery: Imagery
  lyric: string | null
  /** how far through the song we are, 0..1, if known (file or Spotify) */
  progress: number | null
}

/** Lift-off: the bouquet leaves the ground between these points of the song… */
const LIFT_FROM = 0.3
const LIFT_TO = 0.85
/** …or, when the song's length is unknown, assume it's this long. */
const ASSUMED_SONG_SECONDS = 210

/** A sung word drifting down from a flower, then lying in the grass. */
type FallingWord = { text: string; x: number; y: number; vx: number; col: number; landed: boolean }
/**
 * Rows of the screen: grass on `groundY`, the soil surface (with memory labels)
 * on `soilY`, and `underground` rows of soil below for the roots.
 */
export function layoutRows(rows: number) {
  const underground = Math.max(3, Math.round(rows * 0.16))
  const soilY = rows - 1 - underground
  return { groundY: soilY - 1, soilY, underground }
}
/** Live: a lift this much louder than what came before is a big drop (flare + zoom). */
const DROP_RATIO = 1.6
/** Live: at most one big drop this often. */
const DROP_GAP = 30

/** Words pile at most this many rows deep; later ones melt into the grass. */
const WORD_PILE = 3

/** A song's average loudness. Known up front for files; for live audio the garden estimates. */
export type Pacing = { avgEnergy: number }

/** With a choreography, a flower starts growing this many seconds before its cue, so it's a bud by then. */
const BUD_LEAD = 6
/** Live: how long the next flower takes to grow into a waiting bud (seconds of sound). */
const BUD_GROW = 6
/** Growth of a closed bud that's ready to open. Bloom starts at 0.45. */
const BUD = 0.44
/** Live: never wait longer than this for a lift; open on the next hit instead. */
const MAX_WAIT = 25
/** Live: at least this long between lifts. */
const LIFT_GAP = 8

/**
 * Where each wildflower sits: alternating right/left of the song's flower,
 * each pair further out, at varied heights like a loose wildflower bunch,
 * spaced so no two heads overlap.
 */
// Neighbours alternate high and low, so heads clear each other without spreading too wide.
const HEIGHTS = [0.86, 0.76, 0.5, 0.46, 0.7, 0.64]
const companionSlot = (i: number) => ({ side: i % 2 ? -1 : 1, k: Math.floor(i / 2), height: HEIGHTS[i] })

export type Memory = {
  species: Species
  /** how far the flower got while its song played */
  growth: number
  name: string
  /** which pair of memory palette colours it uses */
  slot: number
}

type Particle = {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  /** pollen and embers float up; petals and hearts drift */
  kind: 'pollen' | 'petal' | 'heart' | 'ember' | 'seed'
  col: number
}


type PlantOpts = {
  /** the song's own flower, or a companion */
  look: { hero: Species } | { companion: Companion }
  g: number
  baseX: number
  groundY: number
  /** how many columns sideways the head ends up from the base */
  reach: number
  /** height of the head above the ground when fully grown, in rows */
  len: number
  /** full-bloom head radius, in rows */
  maxL: number
  /** 0..1: quiet passages half-close the flower */
  open: number
  leaves: { at: number; dir: number; start: number }[]
  maxLeaf: number
  react: number
  /** desynchronises the sway of different plants */
  offset: number
  petalCol: number
  innerCol: number
  f: Frame
  bands: Float32Array
  /** dancing: how the stem and (a moment behind it) the head are posed */
  pose?: { stem: Pose; head: Pose } | null
}

const clampPose = (p: Pose): Pose => ({
  ...p,
  sway: clamp(p.sway, -2.5, 2.5),
  lift: clamp(p.lift, -1.5, 1.5),
  lean: clamp(p.lean, -2, 2),
  open: clamp(p.open, -0.6, 0.7),
})

/** Draw one plant (stem, leaves, head). Returns where the head is, for particles. */
function drawPlant(put: Put, o: PlantOpts) {
  const { g, baseX, groundY, f, react } = o
  const t = f.t + o.offset
  const P = o.pose ? { stem: clampPose(o.pose.stem), head: clampPose(o.pose.head) } : null
  /** a head radius, in columns: dance distances are measured in these */
  const unit = o.maxL / f.aspect
  // Floating up stretches the stem; dipping shortens it.
  const len = P ? Math.max(o.len * 0.6, o.len + P.head.lift * o.maxL * 0.6) : o.len

  // --- Stem: rises from the base, curving out towards its reach, sways from the top.
  const grown = smoothstep(0, 0.45, g)
  const stemLen = len * grown + (g > 0.01 ? 1 : 0)
  // Dancing: the routine moves it (plus whatever the audio adds); otherwise a gentle idle sway.
  const swayAmp = (P ? 0 : 0.6) + (f.mid * 2.5 + f.beat * 1.5) * react
  const sway = Math.sin(t * 1.1) + 0.3 * Math.sin(t * 2.7)
  /** point at height h along the (fully grown) stem; stems gather at the base and spread above */
  const at = (h: number) => {
    const s = h / len
    let x = baseX + o.reach * Math.pow(s, 1.25) + sway * swayAmp * 2 * s * s
    if (P) {
      // The head trails the stem, so mid-move the stem curves.
      const sw = P.stem.sway + (P.head.sway - P.stem.sway) * s
      const ln = P.stem.lean + (P.head.lean - P.stem.lean) * s
      x += (sw * 0.55 * s * s + ln * 0.45 * s) * unit
    }
    return { x, y: groundY - h }
  }

  if (g <= 0.01) put(baseX, groundY, 'o', STEM) // a seed
  // Enough steps to cover every cell, even for stems that lean far out to the side.
  const steps = Math.ceil(Math.max(stemLen * 3, Math.abs(at(stemLen).x - baseX) * 2.5))
  for (let i = 0; i <= steps; i++) {
    const h = (stemLen * i) / steps
    const p = at(h)
    const q = at(h + 0.5)
    const slope = (q.x - p.x) / Math.max(0.05, p.y - q.y) // columns per row, going up
    const c = Math.abs(slope) > 2.2 ? '_' : slope > 0.4 ? '/' : slope < -0.4 ? '\\' : '|'
    put(p.x, p.y, c, STEM)
  }

  // --- Leaves: unfurl one after another, tips curling up and fluttering.
  for (const leaf of o.leaves) {
    const h = len * leaf.at
    const leafLen = o.maxLeaf * smoothstep(leaf.start, leaf.start + 0.25, g)
    if (h > stemLen - 1 || leafLen < 1) continue
    const { x: sx, y: sy } = at(h)
    const flutter = Math.sin(t * 2 + leaf.at * 10) * (0.3 + f.mid * react)
    for (let i = 1; i <= leafLen; i++) {
      const u = i / leafLen
      const x = sx + leaf.dir * i
      const y = sy - (u * u * leafLen * 0.25 + flutter * u)
      const tip = u > 0.92
      // Lit from the right: leaves reaching left are in shade.
      const tone = leaf.dir > 0 ? LIT : SHADOW
      put(x, y, tip ? (leaf.dir > 0 ? '>' : '<') : i === 1 ? '.' : '=', LEAF, tone)
      if (Math.sin(Math.PI * u) * leafLen * 0.12 > 0.5 && !tip) put(x, y - 1, '_', LEAF, tone)
    }
  }

  // --- Head: a bud that opens into this plant's kind of flower.
  const bud = smoothstep(0.3, 0.45, g)
  const bloom = smoothstep(0.45, 1, g)
  const { x: hx, y: hy } = at(stemLen)
  const L =
    o.maxL *
    (0.12 * bud + 0.88 * bloom) *
    (0.65 + 0.35 * o.open) *
    (1 + (0.15 * f.bass + 0.12 * f.beat) * react) *
    (P ? Math.max(0.5, 1 + 0.45 * P.head.open) : 1)
  if (bud > 0) {
    put(hx - 1, hy + 1, '\\', STEM) // sepals
    put(hx + 1, hy + 1, '/', STEM)
    const head: HeadOpts = {
      put,
      hx,
      hy,
      L,
      bud,
      bloom,
      rot: f.phase + o.offset,
      react,
      petalCol: o.petalCol,
      innerCol: o.innerCol,
      centerCol: CENTER,
      f,
      bands: o.bands,
      twist: P?.head.twist ?? 0,
      swing: P?.head.swing ?? 0,
    }
    if ('hero' in o.look) drawDaisy(head, o.look.hero)
    else {
      const c = o.look.companion
      if (RADIAL.has(c.type)) {
        // Black-eyed Susans and poppies have dark centres.
        if (c.type === 'susan' || c.type === 'poppy') head.centerCol = ROOT
        drawDaisy(head, companionLook(c))
      } else if (c.type === 'lavender') drawSpike(head, 'o')
      else if (c.type === 'lupine') drawSpike(head, '^')
      else if (c.type === 'bluebell') drawBluebell(head)
      else if (c.type === 'dandelion') drawDandelion(head)
      else if (c.type === 'clover') drawClover(head)
      else drawLace(head)
    }
  }
  return { hx, hy, L, bloom, glow: P?.head.glow ?? 0, shed: P?.head.shed ?? 0 }
}

/** Returns the garden: a render function plus controls; it keeps state between frames. */
export function makeGarden() {
  let canvas: Canvas = { cols: 0, chars: [], colors: new Uint8Array(0), tones: new Uint8Array(0) }
  let rowsNow = 0
  let lastT = -1
  let species = DEFAULT_SPECIES
  let pacing: Pacing | null = null
  let choreo: Choreo | null = null
  /** a hand-made dance for the song playing, on its beat grid */
  let routine: Routine | null = null
  /** where the violin plays in this song (each phrase grows a vine), and its beats */
  let violin: { phrases: Phrase[]; beats: number[] } | null = null
  /** how much the flowers are glowing from the dance, for App's text glow */
  let glow = 0
  let nextSlot = 0

  // Song mood.
  let runAvg = -1
  let relSlow = 1
  let open = 0.7
  /** growth of the song's flower (0) and each companion (1…) */
  const grows = new Float32Array(BOUQUET_SIZE + 1)
  let peak = 0
  // Live: the flower whose bud is growing / waiting (0 = the song's own), and lift detection.
  let stage = 0
  let readySince = -1
  let fastE = -1
  let contextE = -1
  let prevBass = 0
  let lastHit = -Infinity
  let lastLift = -Infinity

  const particles: Particle[] = []
  const words: FallingWord[] = []
  /** how many rows of words are already lying at each column */
  let pile = new Uint8Array(0)
  /** open flower heads from the last frame, for dropping words from */
  let lastHeads: { hx: number; hy: number; L: number; col: number }[] = []
  let lastAspect = 0.6
  const roots = makeRoots()
  const visitors = makeVisitors()
  // The big drop: flare decays from 1; zoom and glow in App follow it.
  let flare = 0
  /** How far we've "risen": the sky streams down past the bouquet by this many rows. */
  let rise = 0
  /** Lift-off: how many rows the ground has sunk below us; and seconds of sound, for pacing. */
  let cam = 0
  let soundTime = 0
  let lastFlare = -Infinity
  let prevSongTime: number | null = null
  let vinePrevT: number | null = null
  const bands = new Float32Array(32)
  /** newest first */
  const memories: Memory[] = []

  const burst = (x: number, y: number, n: number, spread: number, aspect: number, col = POLLEN) => {
    for (let i = 0; i < n; i++) {
      particles.push({
        x: x + ((Math.random() - 0.5) * spread) / aspect,
        y: y + (Math.random() - 0.5) * spread,
        vx: (Math.random() - 0.5) * 8,
        vy: -2 - Math.random() * 4,
        life: 0,
        maxLife: 1 + Math.random(),
        kind: 'pollen',
        col,
      })
    }
  }

  /** `songTime`: seconds into the playing song (file or Spotify), or null if unknown. */
  function render(f: Frame, songTime: number | null, sky: Sky): Canvas {
    const mood = sky.imagery
    const { cols, rows, aspect } = f
    const dt = lastT < 0 ? 0 : Math.min(0.1, f.t - lastT)
    lastT = f.t
    const dance = songTime !== null ? routine : null

    if (canvas.cols !== cols || rowsNow !== rows) {
      canvas = {
        cols,
        chars: new Array(cols * rows),
        colors: new Uint8Array(cols * rows),
        tones: new Uint8Array(cols * rows),
      }
      rowsNow = rows
      particles.length = 0
      words.length = 0
      pile = new Uint8Array(cols)
    }
    lastAspect = aspect
    const { chars, colors, tones } = canvas
    chars.fill(' ')
    colors.fill(0)
    tones.fill(0)
    const put: Put = (x, y, c, col, tone = 0) => {
      const xi = Math.round(x)
      const yi = Math.round(y)
      if (xi < 0 || yi < 0 || xi >= cols || yi >= rows) return
      chars[yi * cols + xi] = c
      colors[yi * cols + xi] = col
      tones[yi * cols + xi] = tone
    }

    // --- Loudness relative to this song's average.
    const loud = f.energy > 0.03
    if (loud) runAvg = runAvg < 0 ? f.energy : runAvg + (f.energy - runAvg) * Math.min(1, dt / 30)
    const avg = pacing?.avgEnergy ?? runAvg
    // Dancing to a recorded song: its loudness comes from the recording, so the
    // flowers open and close with it even when there's no audio to hear.
    const rel = dance && songTime !== null ? dance.loudness(songTime) : loud && avg > 0 ? f.energy / avg : 0
    relSlow += (rel - relSlow) * Math.min(1, dt / 1.5)

    // --- Lift-off: partway through the song the bouquet floats up and the ground
    // sinks away below; it comes back up when the next song starts.
    if (loud) soundTime += dt
    const progress = sky.progress ?? Math.min(1, soundTime / ASSUMED_SONG_SECONDS)
    // A routine times lift-off to its song's peak.
    const liftK =
      dance?.lift && songTime !== null
        ? smoothstep(dance.lift.from, dance.lift.to, songTime)
        : smoothstep(LIFT_FROM, LIFT_TO, progress)
    const camTarget = (rows + 4) * liftK
    cam += (camTarget - cam) * Math.min(1, dt * 0.7)
    const camI = Math.round(cam)
    /** draw something that belongs to the ground, which sinks as we rise */
    const gput: Put = (x, y, c, col, tone) => put(x, y + camI, c, col, tone)

    // --- Openness: quiet sections half-close the flowers, loud ones open them wide.
    const prevOpen = open
    open += (clamp(0.5 + (0.5 * (relSlow - 0.4)) / 0.6) - open) * Math.min(1, dt * 0.8)
    const closing = open < prevOpen - 1e-4 && open < 0.85
    const shown = open * (1 - 0.3 * mood.rain) // rain makes the flowers droop a little

    // --- Growth.
    const before = Array.from(grows)
    let flareNow = false
    if (choreo && songTime !== null) {
      // Synced to the measured song: each flower buds ahead of its cue and opens on it.
      // Driven by song time, so seeking back and forth works too.
      const t = songTime
      const target = (from: number, cue: number) =>
        t >= cue ? 1 : BUD * clamp((t - from) / Math.max(0.1, cue - from))
      const follow = (i: number, goal: number) => {
        const snap = goal === 1 && grows[i] > 0.4 // burst open on the hit
        grows[i] += (goal - grows[i]) * Math.min(1, dt * (snap ? 3 : 2))
      }
      if (
        choreo.drop !== null &&
        prevSongTime !== null &&
        prevSongTime < choreo.drop &&
        t >= choreo.drop &&
        t - choreo.drop < 1
      ) {
        flareNow = true
      }
      follow(0, target(choreo.start, choreo.open))
      choreo.cues.forEach((cue, k) => follow(k + 1, target(cue - BUD_LEAD, cue)))
    } else {
      // Live audio (or a file not measured yet): we can't see ahead, so the next
      // flower is always grown to a closed bud and waits. When the music lifts
      // (the band kicks in, a chorus hits) it opens on the hit.
      if (fastE < 0) fastE = contextE = f.energy
      fastE += (f.energy - fastE) * Math.min(1, dt / 0.3)
      contextE += (f.energy - contextE) * Math.min(1, dt / 8)
      if (f.beat === 1 || f.bass - prevBass > 0.06) lastHit = f.t
      prevBass = f.bass

      const ready = stage <= BOUQUET_SIZE && grows[stage] >= BUD - 0.01
      if (ready && readySince < 0) readySince = f.t
      const hitNow = f.t - lastHit < 0.4
      const lift =
        hitNow && fastE > contextE * 1.25 && fastE > avg * 0.8 && f.t - lastLift > LIFT_GAP
      const waitedTooLong = ready && f.t - readySince > MAX_WAIT && hitNow && fastE >= contextE
      if (stage <= BOUQUET_SIZE && grows[stage] > 0.15 && (lift || waitedTooLong)) {
        lastLift = f.t
        stage++
        readySince = -1
        if (lift && fastE > contextE * DROP_RATIO && f.t - lastFlare > DROP_GAP) flareNow = true
        contextE = fastE // the new level is the baseline now, so it doesn't count as another lift
      }

      for (let i = 0; i <= BOUQUET_SIZE; i++) {
        if (i < stage) grows[i] += (1 - grows[i]) * Math.min(1, dt * 3) // open, fast
        else if (i === stage && loud) grows[i] = Math.min(BUD, grows[i] + (BUD / BUD_GROW) * dt)
      }
    }
    // The routine's freezes: scatter the visitors and puff pollen as everything stops.
    const momentNow =
      dance && songTime !== null && prevSongTime !== null && dance.momentsBetween(prevSongTime, songTime) > 0
    prevSongTime = songTime
    if (flareNow) {
      flare = 1
      lastFlare = f.t
    } else flare *= Math.exp(-dt / 0.9)
    peak = Math.max(peak, grows[0])
    const popped = new Set<number>()
    grows.forEach((g, i) => {
      if (before[i] < 0.6 && g >= 0.6) popped.add(i)
    })

    bandLevels(f, bands)

    const { groundY, soilY, underground } = layoutRows(rows)
    /** where the ground is on screen now (below the bottom once we've risen) */
    const horizonY = Math.min(rows + 2, groundY + camI)
    /** the bouquet's base, bobbing gently once it's airborne */
    const baseY = groundY - Math.round(Math.sin(f.t * 0.7) * 0.7 * clamp(cam / 6))
    /** rows above the soil: plants and sky are sized to this */
    const above = groundY + 2
    const scene = { put, cols, rows: above, aspect, t: f.t, groundY: horizonY }

    // --- Rising: the sky streams downward, as if we're going up. Steady in quiet
    // parts, faster when the song is loud, rushing on the big drop.
    const riseSpeed = 1.5 + 3 * f.energy + 20 * flare // rows per second
    rise += riseSpeed * dt

    // --- Sky: stars in three layers; nearer ones pass faster, brighter, with a short
    // trail showing which way they're going. Only the far layer twinkles, and only
    // it thins out in sunshine, so the movement always shows. Night adds more.
    const span = horizonY - 1
    const perLayer = Math.floor(cols * span * 0.007 * (1 + mood.night))
    const LAYERS = [
      { speed: 0.3, col: DIM, count: Math.floor(perLayer * (1 - 0.8 * mood.sun)) },
      { speed: 0.6, col: STAR_MID, count: perLayer },
      { speed: 1, col: STAR_NEAR, count: Math.floor(perLayer * 0.4) },
    ]
    LAYERS.forEach((L, layer) => {
      for (let i = 0; i < L.count; i++) {
        const id = i * 3 + layer
        const x = hash(id) * cols
        const y = (hash(id + 99) * span + rise * L.speed) % span
        if (layer === 0) {
          const twinkle = 0.5 + 0.5 * Math.sin(f.t * 2 + hash(id + 7) * 6.28)
          if (twinkle * (0.3 + f.treble) > 0.3) put(x, y, twinkle > 0.85 ? '+' : '.', L.col)
        } else if (layer === 1) {
          put(x, y, '.', L.col)
        } else {
          // Trail above the star, longer the faster we rise.
          // Trails only in the rush of the big drop; otherwise just the star.
          const trail = riseSpeed > 6 ? Math.min(4, Math.round(riseSpeed * 0.2)) : 0
          for (let k = trail; k >= 1; k--) put(x, y - k, k === trail ? "'" : '|', STAR_MID)
          put(x, y, riseSpeed > 9 ? '|' : '*', L.col)
        }
      }
    })
    drawClouds(scene, rise * 0.8)

    // --- Lyric imagery in the sky.
    drawMoon(scene, mood.moon)
    drawSun(scene, mood.sun)
    drawBirds(scene, mood.birds)
    if (sky.lyric) drawLyric(scene, sky.lyric)

    // --- Ground: grass blades lean in a breeze that picks up with treble and beats.
    // Lyrics about fields and growing make the grass grow tall and wildflowers spread.
    const tall = mood.fields * 3
    for (let x = 0; x < cols; x++) {
      const lean = Math.sin(f.t * 1.5 + x * 0.25) * (0.3 + f.treble * 1.2 + f.beat * 0.5)
      if (hash(x * 3.1) > 0.45) {
        const blade = lean > 0.4 ? '/' : lean < -0.4 ? '\\' : hash(x) > 0.5 ? '|' : "'"
        const h = 1 + Math.floor(tall * hash(x * 1.7))
        for (let k = 0; k < h; k++) gput(x + (k ? lean * k * 0.5 : 0), groundY - k, blade, GRASS)
      }
      if (hash(x * 7.7) < mood.fields * 0.18) {
        const h = 1 + Math.floor(tall * hash(x * 2.9))
        const pal = companionPalette(Math.floor(hash(x * 4.1) * BOUQUET_SIZE))
        gput(x, groundY - h, '*o@'[Math.floor(hash(x * 6.1) * 3)], pal.petal)
      }
      gput(x, soilY, '_.,-'[Math.floor(hash(x * 5.3) * 4)], GRASS)
      // Soil below, flecked here and there.
      for (let y = soilY + 1; y < rows; y++) {
        const h = hash(x * 3.7 + y * 11.3)
        if (h < 0.07) gput(x, y, h < 0.025 ? ':' : '.', SOIL)
      }
    }

    // --- The bouquet's shadow on the grass: the light is up to the right, so it
    // falls to the left, wider as more flowers open. Gone once we've lifted off.
    if (camI < 3) {
      const open = grows.reduce((a, g) => a + g, 0) / grows.length
      const half = 4 + 22 * open
      const cx = cols / 2 - half * 0.4
      for (let y = groundY - 2; y <= groundY; y++) {
        const w = half * (1 - (groundY - y) * 0.25)
        for (let x = Math.ceil(cx - w); x <= cx + w; x++) {
          const i = (y + camI) * cols + x
          if (x >= 0 && x < cols && y + camI < rows && chars[i] !== ' ') tones[i] = DEEP
        }
      }
    }

    // --- Roots: grow down from the bouquet's base and branch with the bass.
    roots.resize(cols, underground)
    roots.update(f, dt, grows[0] > 0.05, cols / 2)
    roots.draw(put, baseY + 2) // they hang below the bouquet, even once it's airborne

    // Words that have landed lie in the grass, behind the flowers.
    for (const w of words) {
      if (w.landed) for (let j = 0; j < w.text.length; j++) gput(w.x + j, w.y, w.text[j], w.col)
    }

    // --- Bouquet layout.
    const baseX = cols / 2
    const heroLen = above * 0.5 * species.stemScale
    const heroL = Math.min(above * 0.14, cols * aspect * 0.11) * (1 + 0.3 * flare)
    const compL = heroL * 0.55 // (flares with it)
    // Spread the wildflowers out: each head a clear gap from its neighbours,
    // squeezed in proportionally if the screen is narrow.
    const heroR = (heroL * 1.1) / aspect // head radii, in columns
    const compR = (compL * 1.15) / aspect
    const spread = (k: number) => heroR * 0.75 + compR * (1 + 1.6 * k)
    const fit = Math.min(1, (cols * 0.38) / (spread(2) + compR))
    const head = (i: number) => {
      const s = companionSlot(i)
      return { reach: s.side * spread(s.k) * fit, len: heroLen * s.height }
    }
    // Half-width of the full bunch, so memories sit clear of it.
    const half = spread(2) * fit + compR

    // --- Memory garden: past songs' flowers, newest nearest the middle, alternating sides.
    if (memories.length) {
      const slotW = Math.max(14, Math.floor(cols * 0.12))
      const clear = half + 3
      const smallL = Math.min(above * 0.1, (slotW * aspect * 0.4) / 1.3)
      memories.forEach((m, i) => {
        const side = i % 2 ? -1 : 1
        const x = Math.round(baseX + side * (clear + slotW * (Math.floor(i / 2) + 0.5)))
        if (x - slotW / 2 < 0 || x + slotW / 2 > cols) return
        const pal = memoryPalette(m.slot)
        drawPlant(gput, {
          look: { hero: m.species },
          g: m.growth,
          baseX: x,
          groundY,
          reach: 0,
          len: above * 0.22 * m.species.stemScale,
          maxL: smallL,
          open: 1,
          leaves: m.species.leaves,
          maxLeaf: Math.min(5, slotW * 0.3),
          react: 0.35,
          offset: m.slot * 1.7 + 0.9,
          petalCol: pal.petal,
          innerCol: pal.inner,
          f,
          bands,
        })
        const label = m.name.length > slotW - 2 ? m.name.slice(0, slotW - 3) + '~' : m.name
        const lx = Math.round(x - label.length / 2)
        for (let j = 0; j < label.length; j++) gput(lx + j, soilY, label[j], DIM)
      })
    }

    // --- Violin vines: grow out from the bouquet's base, behind the flowers.
    if (violin && violin.phrases.length && songTime !== null) {
      drawVines({
        put,
        phrases: violin.phrases,
        t: songTime,
        prevT: vinePrevT,
        beats: violin.beats,
        baseX,
        baseY,
        height: above,
        aspect,
        beat: beatAt(violin.beats, songTime),
        opened: (x, y) => burst(x, y, 3, 1, aspect, BLOSSOM),
      })
    }
    vinePrevT = songTime

    // --- Companions, outermost first so inner flowers overlap them.
    const heads: { hx: number; hy: number; L: number; bloom: number; col: number; glow: number; shed: number; seeds: boolean }[] = []
    const poseOf = (pl: Plant) => (dance && songTime !== null ? dance.pose(songTime, pl) : null)
    const order = [...Array(BOUQUET_SIZE).keys()].sort(
      (a, b) => companionSlot(b).k - companionSlot(a).k,
    )
    for (const i of order) {
      const g = grows[i + 1]
      if (g <= 0) continue
      const slot = companionSlot(i)
      const pal = companionPalette(i)
      const type = species.bouquet[i].type
      const h = drawPlant(put, {
        look: { companion: species.bouquet[i] },
        pose: poseOf({ i, type, ring: slot.k + 1 }),
        g,
        baseX,
        groundY: baseY,
        ...head(i),
        maxL: compL,
        open: shown,
        leaves: [{ at: 0.45, dir: slot.side, start: 0.15 }],
        maxLeaf: Math.min(5, cols * 0.035),
        react: 0.25, // wildflowers just sway; the song's flower is the one that dances
        offset: (i + 1) * 1.3,
        petalCol: pal.petal,
        innerCol: pal.inner,
        f,
        bands,
      })
      heads.push({ ...h, col: pal.petal, seeds: type === 'dandelion' })
      if (popped.has(i + 1)) burst(h.hx, h.hy, 8, h.L, aspect)
    }

    // --- The song's own flower, in front.
    const hero = drawPlant(put, {
      look: { hero: species },
      pose: poseOf({ i: -1, type: 'hero', ring: 0 }),
      g: grows[0],
      baseX,
      groundY: baseY,
      reach: 0,
      len: heroLen,
      maxL: heroL,
      open: shown,
      leaves: species.leaves,
      maxLeaf: Math.min(12, cols * 0.1),
      react: 1,
      offset: 0,
      petalCol: PETAL,
      innerCol: PETAL_INNER,
      f,
      bands,
    })
    heads.push({ ...hero, col: PETAL, seeds: false })
    if (popped.has(0)) burst(hero.hx, hero.hy, 20, hero.L, aspect)

    // --- Ribbon: ties the stems together once there are three flowers.
    if (grows[2] > 0.1) {
      const y = baseY - Math.max(2, Math.round(above * 0.06))
      const bow = '=<@>='
      for (let j = 0; j < bow.length; j++) put(baseX - 2 + j, y, bow[j], RIBBON)
      put(baseX - 2, y + 1, '/', RIBBON)
      put(baseX + 2, y + 1, '\\', RIBBON)
    }

    // Rain falls in front of the flowers.
    drawRain(scene, mood.rain)

    const opened = heads.filter((h) => h.bloom > 0.3)
    lastHeads = opened
    if (flareNow) for (const h of opened) burst(h.hx, h.hy, 18, h.L * 1.5, aspect)
    if (momentNow) for (const h of opened) burst(h.hx, h.hy, 6, h.L, aspect)

    // --- Dance glow (the song's flower counts most) and shedding: petals drift
    // down, and the dandelion lets seeds float away.
    let glowNow = 0
    for (const h of opened) glowNow = Math.max(glowNow, h.glow * (h.col === PETAL ? 1 : 0.7))
    glow += (glowNow - glow) * Math.min(1, dt * 6)
    for (const h of opened) {
      if (h.shed <= 0 || Math.random() > dt * h.shed * (h.seeds ? 14 : 5)) continue
      const a = Math.random() * Math.PI * 2
      particles.push({
        x: h.hx + (Math.cos(a) * h.L * 0.8) / aspect,
        y: h.hy + Math.sin(a) * h.L * 0.8,
        vx: (Math.random() - 0.3) * (h.seeds ? 4 : 3),
        vy: h.seeds ? -0.8 - Math.random() * 1.2 : 1.2 + Math.random(),
        life: 0,
        maxLife: h.seeds ? 7 : 6,
        kind: h.seeds ? 'seed' : 'petal',
        col: h.col,
      })
    }

    // --- Visitors: land on open flowers; big hits scatter them.
    const bigHit = flareNow || momentNow || popped.size > 0 || (f.beat === 1 && rel > 1.4)
    const butterflyCols = [PETAL, ...species.bouquet.map((_, i) => companionPalette(i).petal)]
    visitors.update(f.t, dt, opened, butterflyCols, cols, above, aspect, bigHit)
    visitors.draw(put, f.t)
    // Beats puff a little pollen from the song's flower.
    if (f.beat > 0.95 && hero.bloom > 0.3) {
      burst(hero.hx, hero.hy, Math.floor((1 + f.energy * 3) * (1 + mood.love)), hero.L, aspect)
    }
    // Love lyrics: hearts float up out of the bouquet.
    if (opened.length && Math.random() < dt * 2.5 * mood.love) {
      const h = opened[Math.floor(Math.random() * opened.length)]
      particles.push({
        x: h.hx + ((Math.random() - 0.5) * h.L) / aspect,
        y: h.hy,
        vx: (Math.random() - 0.5) * 2,
        vy: -1.5 - Math.random(),
        life: 0,
        maxLife: 4,
        kind: 'heart',
        col: HEART,
      })
    }
    // Fire lyrics: embers rise from the ground.
    if (Math.random() < dt * 10 * mood.fire) {
      particles.push({
        x: Math.random() * cols,
        y: horizonY - 1,
        vx: (Math.random() - 0.5) * 2,
        vy: -3 - Math.random() * 4,
        life: 0,
        maxLife: 2 + Math.random() * 2,
        kind: 'ember',
        col: EMBER,
      })
    }
    // Dropped petals as the flowers close in quiet sections.
    if (closing && opened.length && Math.random() < dt * 3 * opened.length) {
      const h = opened[Math.floor(Math.random() * opened.length)]
      const a = Math.random() * Math.PI * 2
      particles.push({
        x: h.hx + (Math.cos(a) * h.L) / aspect,
        y: h.hy + Math.sin(a) * h.L,
        vx: (Math.random() - 0.5) * 3,
        vy: 1.5 + Math.random(),
        life: 0,
        maxLife: 6,
        kind: 'petal',
        col: h.col,
      })
    }

    // --- Particles drift on the same breeze as the grass.
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      p.life += dt
      p.x += (p.vx + Math.sin(f.t * 2 + p.y) * 1.5) * dt
      p.y += p.vy * dt
      if (p.life > p.maxLife || p.y > horizonY || p.y < 0) {
        particles.splice(i, 1)
        continue
      }
      const left = 1 - p.life / p.maxLife
      if (p.kind === 'petal') put(p.x, p.y, Math.sin(f.t * 4 + i) > 0 ? '~' : ',', p.col)
      else if (p.kind === 'heart') {
        put(p.x, p.y, '<', p.col)
        put(p.x + 1, p.y, '3', p.col)
      } else if (p.kind === 'ember') put(p.x, p.y, left > 0.5 ? '*' : "'", p.col)
      else if (p.kind === 'seed') put(p.x, p.y, left > 0.5 ? '*' : left > 0.2 ? '+' : '.', p.col)
      else put(p.x, p.y, left > 0.6 ? '*' : left > 0.3 ? '+' : '.', p.col)
    }
    if (particles.length > 300) particles.splice(0, particles.length - 300)

    // --- Sung words: drift down on the breeze, then lie in the grass for the rest of the song.
    for (let i = words.length - 1; i >= 0; i--) {
      const w = words[i]
      if (!w.landed) {
        w.x += (w.vx + Math.sin(f.t * 1.3 + w.y * 0.4) * 1.2) * dt
        w.x = clamp(w.x, 0, cols - w.text.length)
        w.y += 3.2 * dt
        const x0 = Math.round(w.x)
        let depth = 0
        for (let j = 0; j < w.text.length; j++) depth = Math.max(depth, pile[x0 + j] ?? 0)
        if (w.y > rows + 1) {
          words.splice(i, 1) // fell away below us
          continue
        }
        if (w.y >= horizonY - depth) {
          if (depth >= WORD_PILE) {
            words.splice(i, 1) // nowhere to lie: it melts into the grass
            continue
          }
          w.landed = true
          w.x = x0
          w.y = groundY - depth
          for (let j = -1; j <= w.text.length; j++) if (x0 + j >= 0 && x0 + j < cols) pile[x0 + j] = depth + 1
        }
      }
      if (!w.landed) for (let j = 0; j < w.text.length; j++) put(w.x + j, w.y, w.text[j], w.col)
    }

    return canvas
  }

  return {
    render,
    get species() {
      return species
    },
    /** How many rows the ground has sunk below us (lift-off), for the sky's horizon. */
    get cam() {
      return Math.round(cam)
    },
    /** 1 right at the big drop, fading to 0 over a second or so (App zooms and glows with it). */
    get flare() {
      return flare
    },
    /** 0..1: how much the dancing flowers are glowing */
    get glow() {
      return glow
    },
    /** growth of the song's flower (0) and each wildflower (1…), for the 3D bouquet */
    get grows(): ArrayLike<number> {
      return grows
    },
    /** 0..1: quiet sections half-close the flowers */
    get openness() {
      return open
    },
    get violin() {
      return violin
    },
    /** The routine dancing to the current song, if any. */
    get routine() {
      return routine
    },
    /** Where the violin plays in this song (each phrase grows a vine); null for none. */
    setViolin(v: { phrases: Phrase[]; beats: number[] } | null) {
      violin = v
    },
    /** Dance to a hand-made routine (it also decides when each flower opens); null to stop. */
    setRoutine(r: Routine | null) {
      routine = r
      choreo = r ? r.choreo : null
    },
    setSpecies(sp: Species) {
      species = sp
    },
    /** How loud the song is on average; null to estimate (live audio). */
    setPacing(p: Pacing | null) {
      pacing = p
    },
    /** A word was just sung: it falls from one of the open flowers (or the top of the stem). */
    dropWord(text: string) {
      if (!text || !canvas.cols) return
      const from = lastHeads.length
        ? lastHeads[Math.floor(Math.random() * lastHeads.length)]
        : { hx: canvas.cols / 2, hy: rowsNow * 0.4, L: 2, col: PETAL }
      words.push({
        text,
        x: from.hx - text.length / 2 + ((Math.random() - 0.5) * from.L) / lastAspect,
        y: from.hy + from.L * 0.7, // from under the petals, not over them
        vx: (Math.random() - 0.5) * 3,
        col: from.col,
        landed: false,
      })
      if (words.length > 400) words.splice(0, words.length - 400)
    },
    /** When each flower opens, in song time; null to grow without one (live audio). */
    setChoreo(c: Choreo | null) {
      choreo = routine ? routine.choreo : c // a routine's own bloom timing wins
    },
    /**
     * The song is over: move its flower to the memory garden (if it got as far
     * as a bud) and start again from a seed. Returns the new memory, if any.
     * `remember = false` just clears it (the listening stopped; no song finished).
     */
    retire(name: string, remember = true): Memory | null {
      let memory: Memory | null = null
      if (remember && peak > 0.35) {
        memory = { species, growth: peak, name, slot: nextSlot++ % MEMORY_SLOTS }
        memories.unshift(memory)
        if (memories.length > MEMORY_SLOTS) memories.pop()
      }
      grows.fill(0)
      peak = 0
      runAvg = -1
      relSlow = 1
      open = 0.7
      particles.length = 0
      words.length = 0
      pile.fill(0)
      roots.reset()
      visitors.clear()
      soundTime = 0 // the ground eases back up to meet the next song
      flare = 0
      prevSongTime = null
      species = DEFAULT_SPECIES
      pacing = null
      choreo = null
      routine = null
      violin = null
      vinePrevT = null
      glow = 0
      stage = 0
      readySince = -1
      fastE = contextE = -1
      lastHit = lastLift = -Infinity
      return memory
    },
  }
}

export type Garden = ReturnType<typeof makeGarden>
