import type { Frame } from './ascii'

/** Running state carried between frames (beat detection, energy-driven clock). */
export type AnalyzerState = {
  freq: Uint8Array<ArrayBuffer>
  phase: number
  beat: number
  bassAvg: number
  lastBeat: number
}

export function createAnalyzerState(): AnalyzerState {
  return {
    freq: new Uint8Array(1024),
    phase: 0,
    beat: 0,
    bassAvg: 0,
    lastBeat: 0,
  }
}

/** Copy the analyser's latest spectrum into the state (silence when there's no audio). */
export function readAnalyser(s: AnalyzerState, analyser: AnalyserNode | null) {
  if (analyser) analyser.getByteFrequencyData(s.freq)
  else s.freq.fill(0)
}

/**
 * Derive the song features the visuals react to from the spectrum in `s.freq`.
 * Live audio fills it with readAnalyser; fingerprint.ts fills it from a decoded file.
 */
export function analyze(
  s: AnalyzerState,
  sampleRate: number,
  t: number,
  dt: number,
  cols: number,
  rows: number,
  aspect: number,
): Frame {
  const binHz = sampleRate / 2 / s.freq.length
  const band = (lo: number, hi: number) => {
    const a = Math.min(s.freq.length - 1, Math.max(1, Math.floor(lo / binHz)))
    const b = Math.min(s.freq.length, Math.max(a + 1, Math.floor(hi / binHz))) // low sample rates top out early
    let sum = 0
    for (let i = a; i < b; i++) sum += s.freq[i]
    return sum / (b - a) / 255
  }

  const bass = band(20, 150)
  const mid = band(250, 2000)
  const treble = band(4000, 12000)
  const energy = Math.min(1, bass * 0.5 + mid * 0.35 + treble * 0.4)

  // Beat = bass jumps well above its recent average.
  s.bassAvg = s.bassAvg * 0.95 + bass * 0.05
  if (bass > s.bassAvg * 1.2 && bass > 0.35 && t - s.lastBeat > 0.22) {
    s.beat = 1
    s.lastBeat = t
  } else {
    s.beat *= 0.88
  }

  // A clock that runs faster when the song is louder.
  s.phase += dt * (0.3 + energy * 2.5 + s.beat * 1.5)

  return {
    cols,
    rows,
    aspect,
    freq: s.freq,
    binHz,
    t,
    phase: s.phase,
    bass,
    mid,
    treble,
    energy,
    beat: s.beat,
  }
}
