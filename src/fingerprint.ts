import { analyze, createAnalyzerState } from './analyze'
import { clamp, type Frame } from './ascii'
import type { SongStats } from './species'

/**
 * Song fingerprint: running statistics over a song's frames, turned into
 * SongStats for speciesFrom(). The same accumulator is fed live frames (mic /
 * tab audio) or frames computed from a whole decoded file up front.
 */
export type Print = {
  /** seconds of non-silent audio seen */
  seconds: number
  n: number
  bass: number
  mid: number
  treble: number
  energy: number
  /** ~1 s smoothed loudness, for section-level dynamics */
  slow: number
  slowSum: number
  slowSq: number
  /** onset strength per 1/60 s bucket, for tempo and lining cues up with hits */
  flux: number[]
  /** loudness per 1/10 s, for finding the song's sections (see choreo.ts) */
  line: number[]
  /** flux[i] is at (firstBucket + i) / FLUX_RATE seconds; line[j] at (firstBucket + j * LINE_STEP) / FLUX_RATE */
  firstBucket: number
  prevBass: number
  prevMid: number
}

export function createPrint(): Print {
  return {
    seconds: 0,
    n: 0,
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    slow: -1,
    slowSum: 0,
    slowSq: 0,
    flux: [],
    line: [],
    firstBucket: -1,
    prevBass: 0,
    prevMid: 0,
  }
}

export const FLUX_RATE = 60
export const LINE_STEP = 6
const MAX_FLUX = FLUX_RATE * 360

export function addFrame(p: Print, f: Frame, dt: number) {
  // Onset strength: how much the bass and mids just jumped. Bucketed by time so
  // the display's frame rate doesn't matter.
  const onset = Math.max(0, f.bass - p.prevBass) + 0.5 * Math.max(0, f.mid - p.prevMid)
  p.prevBass = f.bass
  p.prevMid = f.mid
  const bucket = Math.floor(f.t * FLUX_RATE)
  if (p.firstBucket < 0) p.firstBucket = bucket
  const i = bucket - p.firstBucket
  if (i < MAX_FLUX) {
    while (p.flux.length <= i) p.flux.push(0)
    p.flux[i] = Math.max(p.flux[i], onset)
    const j = Math.floor(i / LINE_STEP)
    while (p.line.length <= j) p.line.push(0)
    p.line[j] = f.energy
  }

  if (f.energy < 0.03) return // ignore silence and gaps between tracks
  p.seconds += dt
  p.n++
  p.bass += f.bass
  p.mid += f.mid
  p.treble += f.treble
  p.energy += f.energy
  p.slow = p.slow < 0 ? f.energy : p.slow + (f.energy - p.slow) * Math.min(1, dt)
  p.slowSum += p.slow
  p.slowSq += p.slow * p.slow
}

/** Tempo from the onset envelope's autocorrelation: the beat period is the lag where it repeats best. */
export function estimateBpm(flux: number[]): number | null {
  const n = flux.length
  const minLag = Math.round((FLUX_RATE * 60) / 180)
  const maxLag = Math.round((FLUX_RATE * 60) / 60)
  if (n < maxLag * 6) return null // need a few seconds
  let mean = 0
  for (const v of flux) mean += v
  mean /= n
  const x = flux.map((v) => v - mean)
  let r0 = 0
  for (const v of x) r0 += v * v
  if (r0 <= 0) return null
  let best = 0
  let bestLag = 0
  const r = new Float64Array(maxLag + 2)
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let sum = 0
    for (let i = lag; i < n; i++) sum += x[i] * x[i - lag]
    r[lag] = sum / (n - lag)
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] > best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      best = r[lag]
      bestLag = lag
    }
  }
  if (!bestLag || best / (r0 / n) < 0.1) return null // no clear pulse
  // Parabolic interpolation for a sub-frame period.
  const a = r[bestLag - 1]
  const c = r[bestLag + 1]
  const shift = (a - c) / (2 * (a - 2 * best + c) || 1)
  return (FLUX_RATE * 60) / (bestLag + shift)
}

/** Average loudness, so the garden can tell what's loud for this song. */
export function pacingOf(p: Print) {
  return { avgEnergy: p.energy / Math.max(1, p.n) }
}

export function statsOf(p: Print): SongStats {
  const n = Math.max(1, p.n)
  const bass = p.bass / n
  const mid = p.mid / n
  const treble = p.treble / n
  const mean = p.slowSum / n
  const sd = Math.sqrt(Math.max(0, p.slowSq / n - mean * mean))
  return {
    bpm: estimateBpm(p.flux),
    brightness: clamp((treble / Math.max(1e-3, bass + mid + treble) - 0.12) / 0.2),
    dynamics: clamp((sd / Math.max(1e-3, mean) - 0.08) / 0.35),
    busy: clamp((treble - 0.15) / 0.35),
    loudness: clamp((p.energy / n - 0.2) / 0.4),
  }
}

// ---------------------------------------------------------------------------
// Offline analysis: reproduce what the live AnalyserNode would have reported
// at 60 fps (Blackman window, 1/N magnitude, smoothing, -100..-30 dB → 0..255),
// so a file's fingerprint matches what the visuals see while it plays.

const FFT_SIZE = 2048
const SMOOTHING = 0.78
const MIN_DB = -100
const MAX_DB = -30
const FPS = 60
/** Long tracks are measured over their first 6 minutes. */
const MAX_SECONDS = 360

export async function fingerprintSamples(mono: Float32Array, sampleRate: number): Promise<Print> {
  const N = FFT_SIZE
  const half = N / 2
  const bits = Math.log2(N)
  const rev = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    rev[i] = r
  }
  const cos = new Float32Array(half)
  const sin = new Float32Array(half)
  for (let i = 0; i < half; i++) {
    cos[i] = Math.cos((-2 * Math.PI * i) / N)
    sin[i] = Math.sin((-2 * Math.PI * i) / N)
  }
  const win = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const x = i / N
    win[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x)
  }

  const re = new Float32Array(N)
  const im = new Float32Array(N)
  const smoothed = new Float32Array(half)
  const state = createAnalyzerState()
  const print = createPrint()
  const hop = sampleRate / FPS
  const dt = 1 / FPS
  const end = Math.min(mono.length, MAX_SECONDS * sampleRate)

  let frame = 0
  for (let pos = N; pos <= end; pos += hop, frame++) {
    const start = Math.floor(pos) - N
    for (let i = 0; i < N; i++) {
      const j = rev[i]
      re[j] = mono[start + i] * win[i]
      im[j] = 0
    }
    for (let size = 2; size <= N; size <<= 1) {
      const h = size >> 1
      const step = N / size
      for (let i = 0; i < N; i += size) {
        for (let k = 0; k < h; k++) {
          const a = i + k
          const b = a + h
          const wr = cos[k * step]
          const wi = sin[k * step]
          const tr = re[b] * wr - im[b] * wi
          const ti = re[b] * wi + im[b] * wr
          re[b] = re[a] - tr
          im[b] = im[a] - ti
          re[a] += tr
          im[a] += ti
        }
      }
    }
    for (let k = 0; k < half; k++) {
      const mag = Math.hypot(re[k], im[k]) / N
      smoothed[k] = SMOOTHING * smoothed[k] + (1 - SMOOTHING) * mag
      const db = 20 * Math.log10(smoothed[k])
      state.freq[k] = Math.max(0, Math.min(255, (255 * (db - MIN_DB)) / (MAX_DB - MIN_DB)))
    }
    addFrame(print, analyze(state, sampleRate, pos / sampleRate, dt, 1, 1, 1), dt)

    // Stay responsive: hand the main thread back every so often.
    if (frame % 1500 === 1499) await new Promise((r) => setTimeout(r, 0))
  }
  return print
}

export function fingerprintBuffer(buf: AudioBuffer): Promise<Print> {
  const mono = new Float32Array(buf.length)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const data = buf.getChannelData(c)
    for (let i = 0; i < data.length; i++) mono[i] += data[i] / buf.numberOfChannels
  }
  return fingerprintSamples(mono, buf.sampleRate)
}
