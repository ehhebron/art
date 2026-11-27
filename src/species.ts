import { clamp } from './ascii'

/**
 * A flower "species": everything about the flower's look that comes from the
 * song itself rather than from the current moment. fingerprint.ts measures a
 * song and speciesFrom() turns those measurements into a flower.
 */
export type Species = {
  petals: number
  /** base petal hue, 0..360 */
  hue: number
  /** petal shape exponent: ~0.7 round and soft … ~3 thin and pointed */
  sharpness: number
  /** how wide petals stay at their narrowest, 0..1 of the radius */
  fullness: number
  /** serrated petal edges, 0..1 */
  jag: number
  /** petal fill characters, outline first */
  ramp: string
  center: [string, string]
  /** how much the centre glitters with the treble, 0..1 */
  sparkle: number
  stemScale: number
  leaves: { at: number; dir: number; start: number }[]
  /** strength of the inner ring of petals, 0..1 */
  inner: number
  /** petal rotation speed (signed) */
  spin: number
  /** the flowers that join it to make a bouquet, in the order they sprout */
  bouquet: Companion[]
  /** colour of the ribbon that ties the bouquet */
  ribbonHue: number
}

export type FlowerType =
  | 'poppy'
  | 'cosmos'
  | 'starflower'
  | 'susan'
  | 'cornflower'
  | 'buttercup'
  | 'lavender'
  | 'lupine'
  | 'bluebell'
  | 'dandelion'
  | 'clover'
  | 'lace'

/** The radial (daisy-like) kinds, drawn by drawDaisy with their own look. */
export const RADIAL: ReadonlySet<FlowerType> = new Set([
  'poppy',
  'cosmos',
  'starflower',
  'susan',
  'cornflower',
  'buttercup',
])

/** A wildflower in the bouquet beside the song's own flower. */
export type Companion = {
  type: FlowerType
  hue: number
  /** colour saturation and lightness, % (dandelion clocks and lace are near white) */
  sat: number
  light: number
  petals: number
}

/** The look parameters a radial (daisy-like) flower head needs. */
export type DaisyLook = Pick<
  Species,
  'petals' | 'sharpness' | 'fullness' | 'jag' | 'ramp' | 'center' | 'sparkle' | 'inner' | 'spin'
> & {
  /** centre radius as a fraction of the head (default 0.18) */
  centerSize?: number
}

/**
 * The look of each radial wildflower: an outline character and one fill
 * character (the 3D shading does the rest), and no spin, so the companions
 * stay calm around the song's flower.
 */
export function companionLook(c: Companion): DaisyLook {
  const base = { petals: c.petals, jag: 0, inner: 0, sparkle: 0, spin: 0 }
  switch (c.type) {
    case 'poppy': // four broad, round petals, dark centre
      return { ...base, sharpness: 0.5, fullness: 0.6, ramp: 'Oo', center: ['#', '#'], centerSize: 0.22 }
    case 'starflower': // five or six thin pointed petals
      return { ...base, sharpness: 3.5, fullness: 0.04, ramp: '*.', center: ['o', 'o'] }
    case 'susan': // black-eyed Susan: many petals around a big dark eye
      return { ...base, sharpness: 1.2, fullness: 0.25, ramp: '@o', center: ['#', '#'], centerSize: 0.38 }
    case 'cornflower': // ragged, frilled petals
      return { ...base, sharpness: 0.9, fullness: 0.3, jag: 0.8, ramp: 'v:', center: ['o', 'o'] }
    case 'buttercup': // five round, glossy petals
      return { ...base, sharpness: 0.6, fullness: 0.55, ramp: 'Oo', center: ['.', '.'], centerSize: 0.15 }
    default: // cosmos: soft petals, a little ragged
      return { ...base, sharpness: 0.8, fullness: 0.45, jag: 0.3, ramp: 'o:', center: ['@', '@'] }
  }
}

export const BOUQUET_SIZE = 6
const TYPES: FlowerType[] = [
  'poppy',
  'cosmos',
  'starflower',
  'susan',
  'cornflower',
  'buttercup',
  'lavender',
  'lupine',
  'bluebell',
  'dandelion',
  'clover',
  'lace',
]
/** Wildflowers with a colour of their own, softened so the bunch stays calm: [hue, sat %, light %]. */
const NATURAL: Partial<Record<FlowerType, [number, number, number]>> = {
  susan: [44, 70, 60],
  buttercup: [52, 72, 64],
  lavender: [270, 38, 68],
  bluebell: [222, 45, 68],
  cornflower: [215, 52, 66],
  dandelion: [50, 12, 86],
  lace: [40, 10, 88],
}
const PETAL_COUNTS: Partial<Record<FlowerType, [number, number]>> = {
  poppy: [4, 5],
  cosmos: [8, 8],
  starflower: [5, 6],
  susan: [12, 14],
  cornflower: [8, 9],
  buttercup: [5, 5],
}
/** Hue offsets from the song's colour: close, harmonious shades only. */
const SCHEMES = [
  [25, -25, 45, -45, 12, -35],
  [30, -15, 55, -35, 10, -50],
]

function makeBouquet(hue: number, seed: number): Companion[] {
  let r = Math.floor(seed * 2147483646) + 1
  const rand = () => (r = (r * 16807) % 2147483647) / 2147483647
  // Six different kinds out of the twelve, in a shuffled order.
  const order = [...TYPES]
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const scheme = SCHEMES[Math.floor(rand() * SCHEMES.length)]
  return order.slice(0, BOUQUET_SIZE).map((type, i) => {
    const natural = NATURAL[type]
    const [lo, hi] = PETAL_COUNTS[type] ?? [8, 10]
    return {
      type,
      hue: natural ? natural[0] + (rand() - 0.5) * 12 : (hue + scheme[i] + (rand() - 0.5) * 14 + 360) % 360,
      sat: natural?.[1] ?? 58,
      light: natural?.[2] ?? 66,
      petals: lo + Math.floor(rand() * (hi - lo + 1)),
    }
  })
}

/** What we measure about a song. All 0..1 except bpm. */
export type SongStats = {
  bpm: number | null
  /** treble vs. bass balance */
  brightness: number
  /** how much the loudness swings between sections */
  dynamics: number
  /** how much hi-hat / cymbal energy there is */
  busy: number
  loudness: number
}

/** The original hand-made flower, used before a song has been measured. */
export const DEFAULT_SPECIES: Species = {
  petals: 7,
  hue: 330,
  sharpness: 1.4,
  fullness: 0.2,
  jag: 0,
  ramp: '@o',
  center: ['@', '@'],
  sparkle: 0.5,
  stemScale: 1,
  leaves: [
    { at: 0.28, dir: -1, start: 0.12 },
    { at: 0.46, dir: 1, start: 0.2 },
    { at: 0.66, dir: -1, start: 0.3 },
  ],
  inner: 1,
  spin: 0.04,
  bouquet: makeBouquet(330, 0.42),
  ribbonHue: 150,
}

/** The song's flower: an outline character and one fill character (busier songs, denser). */
const RAMPS = ['Oo', '@:', '@o', '#=', '%:', '8o']
const CENTERS: [string, string][] = [
  ['@', '@'],
  ['O', 'O'],
  ['#', '#'],
  ['%', '%'],
  ['o', 'o'],
]

const fract = (n: number) => n - Math.floor(n)

export function speciesFrom(s: SongStats): Species {
  // One stable 0..1 number per song, for choices the stats don't decide.
  const seed = fract(
    Math.sin((s.bpm ?? 0) * 12.9898 + s.brightness * 78.233 + s.dynamics * 37.719 + s.busy * 4.581) *
      43758.5453,
  )
  const seed2 = fract(seed * 91.17)

  // Tempo → petal count. Beat detection can land on half or double time, so fold into one octave.
  let tempo = 0.3
  if (s.bpm) {
    let bpm = s.bpm
    while (bpm < 70) bpm *= 2
    while (bpm >= 140) bpm /= 2
    tempo = (bpm - 70) / 70
  }
  const petals = 5 + Math.round(tempo * 7)

  // Brightness → colour: bass-heavy is violet/red, bright goes through yellow to cyan.
  const hue = (285 + s.brightness * 255 + (seed - 0.5) * 30 + 360) % 360

  const leafCount = 1 + Math.round(s.loudness * 3)
  const firstDir = seed2 > 0.5 ? 1 : -1
  const leaves = Array.from({ length: leafCount }, (_, i) => ({
    at: 0.22 + (0.5 * (i + 0.5)) / leafCount,
    dir: i % 2 ? -firstDir : firstDir,
    start: 0.12 + i * 0.07,
  }))

  return {
    petals,
    hue,
    sharpness: 0.7 + s.dynamics * 2.5,
    fullness: 0.35 - s.dynamics * 0.25,
    jag: clamp((s.dynamics - 0.5) * 2),
    ramp: RAMPS[clamp(Math.floor(s.busy * 4 + seed * 2), 0, RAMPS.length - 1)],
    center: CENTERS[Math.floor(seed2 * CENTERS.length)],
    sparkle: 0.2 + s.busy * 0.8,
    stemScale: 0.75 + s.loudness * 0.3,
    leaves,
    inner: clamp(0.2 + s.loudness),
    spin: (0.02 + tempo * 0.05) * (seed > 0.3 ? 1 : -1),
    bouquet: makeBouquet(hue, seed2),
    ribbonHue: (hue + 180) % 360,
  }
}

/** Live petal colours for the growing flower, around `baseHue` (the species hue, eased). */
export function speciesColors(baseHue: number, phase: number, beat: number) {
  const hue = (baseHue + 18 * Math.sin(phase * 0.05) + 360) % 360
  return {
    petal: `hsl(${hue} 85% ${60 + beat * 15}%)`,
    inner: `hsl(${(hue + 30) % 360} 95% 78%)`,
    glow: `hsl(${hue} 90% 60% / 0.5)`,
  }
}

/** Calmer colours for flowers kept in the memory garden. */
export function memoryColors(sp: Species) {
  return {
    petal: `hsl(${sp.hue} 65% 55%)`,
    inner: `hsl(${(sp.hue + 30) % 360} 80% 70%)`,
  }
}

/** Fixed colours for the bouquet companions and ribbon. */
export function bouquetColors(sp: Species) {
  return {
    companions: sp.bouquet.map((c) => ({
      petal: `hsl(${c.hue} ${c.sat}% ${c.light}%)`,
      inner: `hsl(${(c.hue + 25) % 360} ${Math.min(100, c.sat + 15)}% ${Math.min(92, c.light + 14)}%)`,
    })),
    ribbon: `hsl(${sp.ribbonHue} 70% 60%)`,
  }
}
