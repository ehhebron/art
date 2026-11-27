import { estimateBpm, FLUX_RATE, LINE_STEP, type Print } from './fingerprint'

/**
 * Choreography: when each flower opens, in song time (seconds into the file).
 *
 * From a whole song's loudness timeline we find its "lifts": the moments it
 * jumps up in intensity (the band kicking in, a chorus, a drop). The song's
 * own flower opens on the first lift; companions open on the following ones,
 * strongest first if there are more lifts than flowers, several in a row on
 * one big lift if there are fewer. Every cue is lined up with the nearest hit.
 */
export type Choreo = {
  /** when sound starts: the seed sprouts */
  start: number
  /** when the song's own flower opens */
  open: number
  /** when each companion opens, in the order they appear */
  cues: number[]
  /** the song's biggest lift, for the big flare (null if it has no clear lifts) */
  drop: number | null
}

const LINE_RATE = FLUX_RATE / LINE_STEP // samples per second
const WINDOW = 4 // seconds compared before/after a candidate lift
const MIN_GAP = 8 // seconds between lifts

export function choreograph(p: Print, companions: number): Choreo {
  const line = p.line
  const n = line.length
  const timeOf = (j: number) => (p.firstBucket + j * LINE_STEP) / FLUX_RATE
  const duration = timeOf(n)

  // 1 s moving average, then how much louder the next few seconds are than the last few.
  const w = Math.round(LINE_RATE)
  const S = new Float32Array(n)
  let acc = 0
  for (let j = 0; j < n; j++) {
    acc += line[j] - (j >= w ? line[j - w] : 0)
    S[j] = acc / Math.min(j + 1, w)
  }
  let mean = 0
  for (const v of S) mean += v
  mean /= Math.max(1, n)

  let first = 0
  // Sound starts at the first non-silent moment, so a soft intro still counts as the intro.
  while (first < n && S[first] < Math.max(0.015, mean * 0.03)) first++
  const start = timeOf(first)

  const win = WINDOW * LINE_RATE
  const prefix = new Float64Array(n + 1)
  for (let j = 0; j < n; j++) prefix[j + 1] = prefix[j] + S[j]
  const avg = (a: number, b: number) => (prefix[b] - prefix[a]) / Math.max(1, b - a)
  const novelty = new Float32Array(n)
  for (let j = win; j < n - win; j++) novelty[j] = (avg(j, j + win) - avg(j - win, j)) / (mean || 1)

  // Peaks: biggest first, keeping them apart; skip the very start of the song.
  const candidates: { t: number; strength: number }[] = []
  for (let j = 1; j < n - 1; j++) {
    const v = novelty[j]
    if (v > 0.12 && v >= novelty[j - 1] && v >= novelty[j + 1] && timeOf(j) > start + 3) {
      candidates.push({ t: timeOf(j), strength: v })
    }
  }
  candidates.sort((a, b) => b.strength - a.strength)
  const lifts: typeof candidates = []
  for (const c of candidates) {
    if (lifts.every((l) => Math.abs(l.t - c.t) >= MIN_GAP)) lifts.push(c)
  }
  lifts.forEach((l) => (l.t = snapToHit(p, l.t)))

  // The song's flower opens on the first lift, if it comes early enough.
  const byTime = [...lifts].sort((a, b) => a.t - b.t)
  const early = byTime.find((l) => l.t < duration * 0.45)
  const open = early ? early.t : snapToHit(p, start + (duration - start) * 0.15)

  // Companions on the lifts after that.
  let later = lifts.filter((l) => l.t > open + 4)
  if (!later.length) {
    // No clear lifts: space them out over the middle of the song instead.
    const a = open + 10
    const b = Math.max(a + companions, duration * 0.75)
    later = Array.from({ length: companions }, (_, i) => ({
      t: snapToHit(p, a + ((b - a) * i) / Math.max(1, companions - 1)),
      strength: 0,
    }))
  }
  later = later.slice(0, companions) // strongest
  // Fewer lifts than flowers: the strongest lifts get extra flowers, a beat apart.
  const counts = later.map(() => 1)
  for (let extra = companions - later.length, i = 0; extra > 0; extra--, i++) {
    counts[i % later.length]++
  }
  const bpm = estimateBpm(p.flux)
  const beat = bpm ? 60 / bpm : 0.5
  const cues: number[] = []
  later.forEach((l, i) => {
    for (let k = 0; k < counts[i]; k++) cues.push(l.t + k * beat)
  })
  cues.sort((a, b) => a - b)

  return { start, open, cues, drop: lifts[0]?.t ?? null }
}

/** Move a time to the strongest onset within a beat or so of it. */
function snapToHit(p: Print, t: number): number {
  const center = Math.round(t * FLUX_RATE) - p.firstBucket
  const reach = Math.round(0.8 * FLUX_RATE)
  let best = center
  let bestV = -1
  for (let i = Math.max(0, center - reach); i <= Math.min(p.flux.length - 1, center + reach); i++) {
    if (p.flux[i] > bestV) {
      bestV = p.flux[i]
      best = i
    }
  }
  return (p.firstBucket + best) / FLUX_RATE
}

/** Readable cue list for the console, e.g. "0:42". */
export function describeChoreo(c: Choreo): string {
  const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
  return `seed ${fmt(c.start)} · opens ${fmt(c.open)} · bouquet ${c.cues.map(fmt).join(', ')}`
}
