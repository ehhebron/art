import { fmtTime } from './ascii'

/**
 * Beat maps: a song's beat grid and structure, recorded once while it plays
 * through Spotify with tab audio captured, then replayed against Spotify's
 * clock so the flowers can dance to every beat without hearing the audio.
 *
 * The recorder writes down onset strength (how sharply the sound changes),
 * kick-drum onsets and loudness at each Spotify playback position. From that
 * we find the tempo, track every beat (allowing for drift), work out which
 * beat is the "one" of each bar, split the song into 4-bar phrases labelled
 * hush / verse / chorus / peak, and pick out its biggest hits.
 *
 * Because beats are stored in Spotify's own clock, any fixed delay between
 * Spotify's reported position and what we hear is recorded with them and
 * cancels out on playback. `offsetMs` fine-tunes what's left ([ and ] keys).
 */

export type SectionKind = 'hush' | 'verse' | 'chorus' | 'peak'
export type Section = { bar: number; bars: number; kind: SectionKind }
/** A stretch of violin, seconds on Spotify's clock; `s` is how strong it is, 0..1. */
export type Phrase = { t0: number; t1: number; s: number }

/** Violin stretches held down with V, as phrases (in time order). */
export const heldPhrases = (held: [number, number][]): Phrase[] =>
  held.map(([t0, t1]) => ({ t0, t1, s: 0.8 })).sort((a, b) => a.t0 - b.t0)

export type BeatMap = {
  version: 1
  trackId: string
  title: string
  artist: string
  durationMs: number
  recordedAt: string
  updatedAt: string
  /** shift applied on playback: positive makes the flowers move later */
  offsetMs: number
  bpm: number
  /** every beat, seconds on Spotify's clock */
  beats: number[]
  /** index into `beats` of a bar's first beat (the "one") */
  downbeat: number
  /** bars count from `downbeat` */
  sections: Section[]
  /** beat indexes of the song's biggest hits */
  hits: number[]
  /** favourite moments marked while listening (M), seconds */
  marks: number[]
  /** where the violin plays (worked out from raw.strings, or from violinHeld) */
  violin?: Phrase[]
  /** violin stretches held down with V while listening; these replace the guesses */
  violinHeld?: [number, number][]
  /** when words were being sung (from the lyrics), so voices aren't taken for violin */
  sung?: [number, number][]
  /** the measurements the rest was worked out from, so it can be re-derived */
  raw: {
    /** samples per second of flux and kick; energy is at a tenth of this */
    rate: number
    /** 0..999 */
    flux: number[]
    kick: number[]
    energy: number[]
    /** how violin-like the sound is (sustained, steady, bright tones), at the energy rate */
    strings?: number[]
  }
}

/** Measurements per second when building a map. */
const RATE = 100
const ENERGY_DIV = 10

// ---------------------------------------------------------------------------
// Recording

export type Recorder = {
  trackId: string
  /** seconds of song covered so far */
  readonly covered: number
  /**
   * Feed the latest spectrum (smoothing 0 analyser) at Spotify position `pos`
   * seconds, plus a finer-grained one (`tonal`, fftSize 4096) for hearing strings.
   */
  add(pos: number, freq: Uint8Array, sampleRate: number, tonal?: Uint8Array): void
  /** how many samples have been taken */
  readonly count: number
  samples: { pos: Float32Array; flux: Float32Array; kick: Float32Array; energy: Float32Array; strings: Float32Array }
}

/**
 * How violin-like a spectrum is: bowed strings are tonal (clear harmonic peaks
 * standing well above the noise between them), steady (the same peaks are
 * still there next frame, give or take vibrato), and bright (strong harmonics
 * above 2 kHz). Drums are noisy and brief; distorted guitars are noisy too.
 * Voices pass the same test, which is why sung stretches count for less later.
 */
function makeStringsEar() {
  let prev: Uint8Array | null = null
  return (x: Uint8Array, sampleRate: number) => {
    const binHz = sampleRate / 2 / x.length
    const lo = Math.max(7, Math.floor(300 / binHz))
    const hi = Math.min(x.length - 7, Math.floor(5000 / binHz))
    const brightFrom = Math.floor(2000 / binHz)
    const peaks = new Uint8Array(x.length)
    let prom = 0
    let stable = 0
    let bright = 0
    for (let i = lo; i < hi; i++) {
      const v = x[i]
      if (v < 40 || v < x[i - 1] || v < x[i + 1]) continue
      const bg = (x[i - 6] + x[i - 5] + x[i - 4] + x[i + 4] + x[i + 5] + x[i + 6]) / 6
      const p = v - bg
      if (p < 14) continue
      peaks[i] = 1
      prom += p
      if (prev) {
        for (let k = i - 3; k <= i + 3; k++) {
          if (prev[k]) {
            stable += p
            break
          }
        }
      }
      if (i >= brightFrom) bright += p
    }
    prev = peaks
    if (prom === 0) return 0
    const stability = stable / prom
    return (prom / (hi - lo)) * stability * stability * (0.4 + bright / prom)
  }
}

export function makeRecorder(trackId: string, durationS: number): Recorder {
  const cap = Math.ceil(durationS * 90) + 2000
  const samples = {
    pos: new Float32Array(cap),
    flux: new Float32Array(cap),
    kick: new Float32Array(cap),
    energy: new Float32Array(cap),
    strings: new Float32Array(cap),
  }
  const ear = makeStringsEar()
  let n = 0
  let prev: Float32Array | null = null
  const seen = new Uint8Array(Math.ceil(durationS) + 1)
  let covered = 0
  return {
    trackId,
    samples,
    get count() {
      return n
    },
    get covered() {
      return covered
    },
    add(pos, freq, sampleRate, tonal) {
      if (n >= cap) return
      const binHz = sampleRate / 2 / freq.length
      const cur = new Float32Array(freq.length)
      for (let i = 0; i < freq.length; i++) cur[i] = freq[i] / 255
      const hi = Math.min(freq.length, Math.floor(10000 / binHz))
      const kickHi = Math.max(2, Math.floor(160 / binHz))
      let flux = 0
      let kick = 0
      if (prev) {
        for (let i = 1; i < hi; i++) {
          const d = cur[i] - prev[i]
          if (d > 0) {
            flux += d
            if (i < kickHi) kick += d
          }
        }
      }
      prev = cur
      const band = (lo: number, top: number) => {
        const a = Math.max(1, Math.floor(lo / binHz))
        const b = Math.max(a + 1, Math.min(freq.length, Math.floor(top / binHz)))
        let s = 0
        for (let i = a; i < b; i++) s += cur[i]
        return s / (b - a)
      }
      samples.pos[n] = pos
      samples.flux[n] = flux / hi
      samples.kick[n] = kick / kickHi
      samples.energy[n] = Math.min(1, band(20, 150) * 0.5 + band(250, 2000) * 0.35 + band(4000, 12000) * 0.4)
      samples.strings[n] = tonal ? ear(tonal, sampleRate) : 0
      n++
      const s = Math.floor(pos)
      if (s >= 0 && s < seen.length && !seen[s]) {
        seen[s] = 1
        covered++
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Analysis

/** Spread samples taken at frame times onto an even grid (filling short gaps). */
function toGrid(pos: Float32Array, val: Float32Array, n: number, rate: number, len: number) {
  const out = new Float32Array(len)
  const known = new Uint8Array(len)
  for (let i = 0; i < n; i++) {
    const j = Math.round(pos[i] * rate)
    if (j < 0 || j >= len) continue
    out[j] = known[j] ? Math.max(out[j], val[i]) : val[i]
    known[j] = 1
  }
  // Linear fill across gaps shorter than 0.25 s; longer gaps stay silent.
  let last = -1
  for (let j = 0; j < len; j++) {
    if (!known[j]) continue
    if (last >= 0 && j - last > 1 && j - last < rate * 0.25) {
      for (let k = last + 1; k < j; k++) out[k] = out[last] + ((out[j] - out[last]) * (k - last)) / (j - last)
    }
    last = j
  }
  return out
}

/** Onset strength: above its local average, smoothed a little, in standard deviations. */
function onsetEnvelope(x: Float32Array, rate: number) {
  const n = x.length
  const w = Math.round(rate * 0.4)
  const pre = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + x[i]
  const o = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w)
    const b = Math.min(n, i + w + 1)
    o[i] = Math.max(0, x[i] - (pre[b] - pre[a]) / (b - a))
  }
  // Gentle smoothing (frames arrive at ~60 fps on a 100 Hz grid).
  const s = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    s[i] = (o[i] * 2 + (o[i - 1] ?? 0) + (o[i + 1] ?? 0)) / 4
  }
  let mean = 0
  for (const v of s) mean += v
  mean /= n || 1
  let sd = 0
  for (const v of s) sd += (v - mean) ** 2
  sd = Math.sqrt(sd / (n || 1)) || 1
  for (let i = 0; i < n; i++) s[i] /= sd
  return s
}

/** Beat period in frames: autocorrelation, leaning towards ~120 bpm to avoid octave mistakes. */
function tempoPeriod(o: Float32Array, rate: number) {
  const minLag = Math.round((rate * 60) / 200)
  const maxLag = Math.round((rate * 60) / 55)
  const r = new Float64Array(maxLag + 2)
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0
    for (let i = lag; i < o.length; i++) s += o[i] * o[i - lag]
    r[lag] = s / (o.length - lag)
  }
  let best = -Infinity
  let bestLag = Math.round((rate * 60) / 120)
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (rate * 60) / lag
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2)
    const v = r[lag] * w
    if (v > best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      best = v
      bestLag = lag
    }
  }
  const a = r[bestLag - 1]
  const b = r[bestLag]
  const c = r[bestLag + 1]
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1)
  return bestLag + Math.max(-0.5, Math.min(0.5, shift))
}

/**
 * Dynamic-programming beat tracker (Ellis 2007): beats land on strong onsets
 * while keeping spacing close to the period, so it follows a drifting tempo.
 */
function trackBeats(o: Float32Array, period: number) {
  const n = o.length
  const TIGHT = 100
  const cum = new Float32Array(n)
  const back = new Int32Array(n).fill(-1)
  const lo = Math.round(period * 2)
  const hi = Math.max(1, Math.round(period / 2))
  for (let t = 0; t < n; t++) {
    let best = 0
    let arg = -1
    for (let p = Math.max(0, t - lo); p <= t - hi; p++) {
      const d = Math.log((t - p) / period)
      const v = cum[p] - TIGHT * d * d
      if (v > best) {
        best = v
        arg = p
      }
    }
    cum[t] = o[t] + best
    back[t] = arg
  }
  let t = n - 1
  let top = -Infinity
  for (let i = Math.max(0, n - Math.ceil(period)); i < n; i++) {
    if (cum[i] > top) {
      top = cum[i]
      t = i
    }
  }
  const beats: number[] = []
  while (t >= 0) {
    beats.push(t)
    t = back[t]
  }
  return beats.reverse()
}

/**
 * Even out the tracker's small wobbles (tens of ms either way) while still
 * following a tempo that drifts: each beat moves onto a straight line fitted
 * through its neighbours (8 either side).
 */
export function smoothBeats(beats: number[], reach = 8): number[] {
  const n = beats.length
  if (n < 4) return beats
  return beats.map((_, i) => {
    const a = Math.max(0, i - reach)
    const b = Math.min(n - 1, i + reach)
    let sx = 0
    let sy = 0
    let sxx = 0
    let sxy = 0
    const m = b - a + 1
    for (let k = a; k <= b; k++) {
      sx += k
      sy += beats[k]
      sxx += k * k
      sxy += k * beats[k]
    }
    const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx || 1)
    return (sy - slope * sx) / m + slope * i
  })
}

const peakNear = (x: Float32Array, i: number, r = 3) => {
  let m = 0
  for (let k = Math.max(0, i - r); k <= Math.min(x.length - 1, i + r); k++) m = Math.max(m, x[k])
  return m
}

type Meta = { trackId: string; title: string; artist: string; durationMs: number }

/** Work a beat map out of a recording. Null if too little of the song was heard. */
export function buildMap(
  rec: Recorder,
  meta: Meta,
  marks: number[] = [],
  offsetMs = 0,
  sung: [number, number][] = [],
  violinHeld: [number, number][] = [],
): BeatMap | null {
  const dur = meta.durationMs / 1000
  const len = Math.ceil(dur * RATE)
  const { pos, flux, kick, energy, strings } = rec.samples
  const n = rec.count
  if (n < RATE * 20 || rec.covered < dur * 0.6) return null
  const F = toGrid(pos, flux, n, RATE, len)
  const K = toGrid(pos, kick, n, RATE, len)
  const E = toGrid(pos, energy, n, RATE / ENERGY_DIV, Math.ceil(len / ENERGY_DIV))
  const S = toGrid(pos, strings, n, RATE / ENERGY_DIV, Math.ceil(len / ENERGY_DIV))
  /** store as 0..999 relative to the loudest moments (top 0.5% clip) */
  const pack = (x: Float32Array) => {
    const s = Array.from(x).sort((a, b) => a - b)
    const top = s[Math.floor(s.length * 0.995)] || 1
    return Array.from(x, (v) => Math.round(Math.min(1, v / top) * 999))
  }
  return deriveMap(
    {
      version: 1,
      ...meta,
      recordedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      offsetMs,
      bpm: 0,
      beats: [],
      downbeat: 0,
      sections: [],
      hits: [],
      marks: [...marks].sort((a, b) => a - b),
      sung,
      violinHeld,
      raw: {
        rate: RATE,
        flux: pack(F),
        kick: pack(K),
        energy: Array.from(E, (v) => Math.round(v * 999)),
        strings: pack(S),
      },
    },
  )
}

/** (Re)compute tempo, beats, bars, sections and hits from a map's raw measurements. */
export function deriveMap(map: BeatMap): BeatMap {
  const rate = map.raw.rate
  const F = Float32Array.from(map.raw.flux, (v) => v / 999)
  const K = Float32Array.from(map.raw.kick, (v) => v / 999)
  const E = Float32Array.from(map.raw.energy, (v) => v / 999)
  const eAt = (t: number) => E[Math.min(E.length - 1, Math.max(0, Math.round((t * rate) / ENERGY_DIV)))] ?? 0

  const O = onsetEnvelope(F, rate)
  const OK = onsetEnvelope(K, rate)
  const period = tempoPeriod(O, rate)
  let frames = trackBeats(O, period)

  // Keep the beats where there's music (plus one either side).
  let eMax = 0
  for (const v of E) eMax = Math.max(eMax, v)
  const sounding = (t: number) => eAt(t) > eMax * 0.12
  const first = frames.findIndex((f) => sounding(f / rate))
  let last = frames.length - 1
  while (last > 0 && !sounding(frames[last] / rate)) last--
  if (first >= 0) frames = frames.slice(Math.max(0, first - 1), last + 2)

  // Which beat is the "one": the kick drum lands hardest there.
  let downbeat = 0
  let bestDb = -Infinity
  for (let ph = 0; ph < 4; ph++) {
    let s = 0
    let c = 0
    for (let i = ph; i < frames.length; i += 4) {
      s += peakNear(OK, frames[i]) + 0.3 * peakNear(O, frames[i])
      c++
    }
    if (c && s / c > bestDb) {
      bestDb = s / c
      downbeat = ph
    }
  }

  const beats = smoothBeats(frames.map((f) => f / rate))
  const bars = Math.floor((beats.length - downbeat - 1) / 4)
  const barT = (b: number) => beats[Math.min(beats.length - 1, downbeat + b * 4)]

  // Per bar: loudness and how busy it is.
  const barE: number[] = []
  const barD: number[] = []
  for (let b = 0; b < bars; b++) {
    const t0 = barT(b)
    const t1 = barT(b + 1)
    let es = 0
    let ec = 0
    for (let t = t0; t < t1; t += ENERGY_DIV / rate) {
      es += eAt(t)
      ec++
    }
    let ds = 0
    const f0 = Math.round(t0 * rate)
    const f1 = Math.round(t1 * rate)
    for (let f = f0; f < f1; f++) ds += O[f] ?? 0
    barE.push(es / Math.max(1, ec))
    barD.push(ds / Math.max(1, f1 - f0))
  }
  const loud = barE.filter((e) => e > eMax * 0.12)
  const meanE = loud.reduce((a, v) => a + v, 0) / Math.max(1, loud.length) || 1
  const meanD = barD.reduce((a, v) => a + v, 0) / Math.max(1, barD.length) || 1
  const barScore = barE.map((e, b) => 0.7 * (e / meanE) + 0.3 * (barD[b] / meanD))

  // 4-bar phrases, lined up where the changes between phrases are sharpest.
  const blocksFor = (align: number) => {
    const out: { bar: number; bars: number }[] = []
    if (align > 0) out.push({ bar: 0, bars: align })
    for (let b = align; b < bars; b += 4) out.push({ bar: b, bars: Math.min(4, bars - b) })
    return out
  }
  const blockScore = (bl: { bar: number; bars: number }) => {
    let s = 0
    for (let b = bl.bar; b < bl.bar + bl.bars; b++) s += barScore[b]
    return s / bl.bars
  }
  let align = 0
  let bestContrast = -Infinity
  for (let a = 0; a < 4; a++) {
    const bl = blocksFor(a)
    let c = 0
    for (let i = 1; i < bl.length; i++) c += Math.abs(blockScore(bl[i]) - blockScore(bl[i - 1]))
    if (c > bestContrast) {
      bestContrast = c
      align = a
    }
  }
  const blocks = blocksFor(align).map((bl) => ({ ...bl, score: blockScore(bl) }))
  const sorted = blocks.map((b) => b.score).sort((a, b) => a - b)
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 1
  const hushBelow = Math.min(0.8, q(0.3))
  const chorusFrom = Math.max(1.02, q(0.68))
  const labelled = blocks.map((bl) => ({
    ...bl,
    kind: (bl.score < hushBelow ? 'hush' : bl.score >= chorusFrom ? 'chorus' : 'verse') as SectionKind,
  }))

  // Merge neighbours with the same label.
  const sections: (Section & { score: number })[] = []
  for (const bl of labelled) {
    const prev = sections[sections.length - 1]
    if (prev && prev.kind === bl.kind) {
      prev.score = (prev.score * prev.bars + bl.score * bl.bars) / (prev.bars + bl.bars)
      prev.bars += bl.bars
    } else sections.push({ bar: bl.bar, bars: bl.bars, kind: bl.kind, score: bl.score })
  }
  // The peak: the strongest long chorus, favouring later in the song.
  let peak = -1
  let peakScore = -Infinity
  sections.forEach((s, i) => {
    if (s.kind !== 'chorus') return
    const v = s.score * Math.sqrt(s.bars) * (0.7 + (0.6 * s.bar) / Math.max(1, bars))
    if (v > peakScore) {
      peakScore = v
      peak = i
    }
  })
  if (peak >= 0) sections[peak].kind = 'peak'

  // Biggest hits: onsets far above their surroundings, kept well apart.
  const strength = frames.map((f) => peakNear(O, f) + peakNear(OK, f))
  const cands: { i: number; v: number }[] = []
  strength.forEach((v, i) => {
    if (i < downbeat + 8) return // sound starting from silence isn't a hit
    const near = strength.slice(Math.max(0, i - 16), i + 17).sort((a, b) => a - b)
    const med = near[Math.floor(near.length / 2)] || 1
    if (v > 4 && v > med * 2.2) cands.push({ i, v })
  })
  cands.sort((a, b) => b.v - a.v)
  const hits: number[] = []
  for (const c of cands) {
    if (hits.length >= 8) break
    if (hits.every((h) => Math.abs(h - c.i) >= 32)) hits.push(c.i)
  }
  hits.sort((a, b) => a - b)

  return {
    ...map,
    bpm: Math.round(((rate * 60) / period) * 10) / 10,
    beats: beats.map((t) => Math.round(t * 1000) / 1000),
    downbeat,
    sections: sections.map(({ bar, bars, kind }) => ({ bar, bars, kind })),
    hits,
    violin: violinPhrases(map),
  }
}

/**
 * Where the violin plays. Stretches held down with V win outright; otherwise
 * it's the moments that sound most violin-like (counting less while words are
 * being sung), smoothed, joined across gaps under 0.9 s, and at least 0.8 s long.
 * None at all if the violin score just follows the loudness (a dense mix).
 */
export function violinPhrases(map: BeatMap): Phrase[] {
  if (map.violinHeld?.length) return heldPhrases(map.violinHeld)
  const raw = map.raw.strings
  if (!raw?.length) return []
  const rate = map.raw.rate / ENERGY_DIV
  const x = Float32Array.from(raw, (v) => v / 999)
  // In a dense mix the violin score can end up just following the overall
  // loudness; then it says nothing about the violin, so don't guess.
  const E = map.raw.energy
  const n = Math.min(E.length, x.length)
  let me = 0
  let mx = 0
  for (let i = 0; i < n; i++) {
    me += E[i] / 999
    mx += x[i]
  }
  me /= n || 1
  mx /= n || 1
  let cov = 0
  let ve = 0
  let vx = 0
  for (let i = 0; i < n; i++) {
    const de = E[i] / 999 - me
    const dx = x[i] - mx
    cov += de * dx
    ve += de * de
    vx += dx * dx
  }
  if (cov / Math.sqrt(ve * vx || 1) > 0.85) return []
  for (const [a, b] of map.sung ?? []) {
    for (let i = Math.max(0, Math.floor(a * rate)); i < Math.min(x.length, Math.ceil(b * rate)); i++) x[i] *= 0.55
  }
  // 0.6 s moving average
  const w = Math.round(rate * 0.3)
  const sm = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) {
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - w); k <= Math.min(x.length - 1, i + w); k++) {
      s += x[k]
      c++
    }
    sm[i] = s / c
  }
  const sorted = Array.from(sm).sort((a, b) => a - b)
  const thr = Math.max(0.3, sorted[Math.floor(sorted.length * 0.8)] ?? 1)
  // Hysteresis: a phrase starts where it's clearly violin and carries on while it's fairly violin.
  const keep = thr * 0.6
  const out: Phrase[] = []
  let start = -1
  let sum = 0
  let clear = false
  for (let i = 0; i <= sm.length; i++) {
    const on = i < sm.length && sm[i] >= keep
    if (on) {
      if (start < 0) {
        start = i
        sum = 0
        clear = false
      }
      sum += sm[i]
      if (sm[i] >= thr) clear = true
    } else if (start >= 0) {
      if (clear) {
        const t0 = start / rate
        const t1 = i / rate
        const prev = out[out.length - 1]
        const s = Math.min(1, sum / (i - start))
        if (prev && t0 - prev.t1 < 0.9) {
          prev.s = Math.max(prev.s, s)
          prev.t1 = t1
        } else out.push({ t0, t1, s })
      }
      start = -1
    }
  }
  const long = out.filter((p) => p.t1 - p.t0 >= 0.8)
  if (long.length <= 40) return long
  return long.sort((a, b) => b.s - a.s).slice(0, 40).sort((a, b) => a.t0 - b.t0)
}

export function describeMap(m: BeatMap) {
  const barT = (b: number) => m.beats[Math.min(m.beats.length - 1, m.downbeat + b * 4)]
  return (
    `${m.bpm} bpm, ${m.beats.length} beats · ` +
    m.sections.map((s) => `${fmtTime(barT(s.bar))} ${s.kind} (${s.bars} bars)`).join(', ')
  )
}

// ---------------------------------------------------------------------------
// Storage: localStorage (always), plus a file in beatmaps/ while running `pnpm dev`.

const KEY = (id: string) => `beatmap:${id}`
const MARKS_KEY = (id: string) => `beatmarks:${id}`

const bundled = Object.values(
  import.meta.glob<BeatMap>('../beatmaps/*.json', { eager: true, import: 'default' }),
)

export function loadMap(trackId: string): BeatMap | null {
  let local: BeatMap | null
  try {
    local = JSON.parse(localStorage.getItem(KEY(trackId)) ?? 'null')
  } catch {
    local = null
  }
  const file = bundled.find((m) => m.trackId === trackId) ?? null
  if (local && file) return local.updatedAt >= file.updatedAt ? local : file
  return local ?? file
}

const fileName = (m: BeatMap) =>
  `${m.title}-${m.artist}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || m.trackId

/** Save locally, and (in dev) as beatmaps/<song>.json so it can be bundled and edited. */
export async function saveMap(m: BeatMap): Promise<boolean> {
  m.updatedAt = new Date().toISOString()
  try {
    localStorage.setItem(KEY(m.trackId), JSON.stringify(m))
  } catch {
    // full: the file copy is the one that matters
  }
  if (!import.meta.env.DEV) return false
  try {
    const res = await fetch('/__beatmap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: fileName(m), map: m }),
    })
    return res.ok
  } catch {
    return false
  }
}

/** Marks made before the song has a map are kept here until it's recorded. */
export function pendingMarks(trackId: string): number[] {
  try {
    return JSON.parse(localStorage.getItem(MARKS_KEY(trackId)) ?? '[]')
  } catch {
    return []
  }
}
export function setPendingMarks(trackId: string, marks: number[]) {
  localStorage.setItem(MARKS_KEY(trackId), JSON.stringify(marks))
}

/** Violin stretches held with V before the song has a map. */
const HELD_KEY = (id: string) => `violinheld:${id}`
export function pendingHeld(trackId: string): [number, number][] {
  try {
    return JSON.parse(localStorage.getItem(HELD_KEY(trackId)) ?? '[]')
  } catch {
    return []
  }
}
export function setPendingHeld(trackId: string, held: [number, number][]) {
  localStorage.setItem(HELD_KEY(trackId), JSON.stringify(held))
}
