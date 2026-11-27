import type { Choreo } from './choreo'
import type { LyricLine } from './lyrics'

/**
 * Choreography from a song's timed lyrics: the song's flower opens on the
 * first word sung, and the wildflowers open as each chorus (or, failing that,
 * each new section) begins. Choruses are found by their repeated lines;
 * sections by gaps in the singing. The big drop is the last chorus.
 */

/** A moment worth opening a flower on. */
type Moment = { t: number; strength: number }

const MIN_LINES = 6
/** Moments closer together than this merge into one. */
const MERGE_SECONDS = 6
/** Flowers that share a moment open this far apart. */
const STAGGER = 0.5

const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/'/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** How alike two lines are, by shared words (0..1). */
function similarity(a: string, b: string): number {
  if (a === b) return 1
  const wa = new Set(a.split(' '))
  const wb = new Set(b.split(' '))
  let shared = 0
  for (const w of wa) if (wb.has(w)) shared++
  return shared / Math.max(1, wa.size + wb.size - shared)
}

export type LyricStructure = {
  /** when each chorus begins */
  choruses: number[]
  /** when each section begins (after a gap in the singing) */
  sections: number[]
}

/** Find the choruses and sections in a song's lyrics. */
export function lyricStructure(lines: LyricLine[]): LyricStructure {
  const sung = lines.filter((l) => normalize(l.text))
  const norm = sung.map((l) => normalize(l.text))

  // A line "repeats" if a near-identical line is sung somewhere else in the song.
  const repeats = norm.map((a, i) => norm.some((b, j) => j !== i && similarity(a, b) >= 0.75))

  // Choruses: runs of two or more repeating lines in a row.
  const choruses: number[] = []
  for (let i = 0; i < sung.length; i++) {
    if (repeats[i] && (i === 0 || !repeats[i - 1]) && repeats[i + 1]) choruses.push(sung[i].t)
  }

  // Sections: a line after a long gap in the singing (or after a blank, instrumental line).
  const gaps = sung.slice(1).map((l, i) => l.t - sung[i].t)
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 4
  const breakGap = Math.max(5, median * 1.8)
  const sections: number[] = []
  for (let i = 1; i < sung.length; i++) {
    const prevIdx = lines.indexOf(sung[i]) - 1
    const afterBlank = prevIdx >= 0 && !normalize(lines[prevIdx].text)
    if (sung[i].t - sung[i - 1].t > breakGap || afterBlank) sections.push(sung[i].t)
  }
  return { choruses, sections }
}

/**
 * Plan when each flower opens from the lyrics, or null if there aren't
 * enough lyrics to go on (the garden then follows the loudness instead).
 */
export function choreographLyrics(lines: LyricLine[], duration: number, companions: number): Choreo | null {
  const sung = lines.filter((l) => normalize(l.text))
  if (sung.length < MIN_LINES) return null
  const open = sung[0].t
  const { choruses, sections } = lyricStructure(lines)

  // Moments after the song's flower has opened: choruses count more than section starts.
  const raw: Moment[] = [
    ...choruses.map((t) => ({ t, strength: 2 })),
    ...sections.map((t) => ({ t, strength: 1 })),
  ]
    .filter((m) => m.t > open + 4)
    .sort((a, b) => a.t - b.t)
  const moments: Moment[] = []
  for (const m of raw) {
    const last = moments[moments.length - 1]
    if (last && m.t - last.t < MERGE_SECONDS) {
      if (m.strength > last.strength) moments[moments.length - 1] = m
    } else moments.push(m)
  }

  // Too few? Space flowers along the sung lines instead.
  if (!moments.length) {
    const step = Math.max(1, Math.floor(sung.length / (companions + 1)))
    for (let i = step; i < sung.length && moments.length < companions; i += step) {
      moments.push({ t: sung[i].t, strength: 1 })
    }
  }

  // Keep the strongest moments (earlier first on ties), back in time order.
  const chosen = [...moments]
    .sort((a, b) => b.strength - a.strength || a.t - b.t)
    .slice(0, companions)
    .sort((a, b) => a.t - b.t)

  // Fewer moments than flowers: choruses get the extra flowers first, a little apart.
  const counts = chosen.map(() => 1)
  const byStrength = chosen.map((m, i) => ({ m, i })).sort((a, b) => b.m.strength - a.m.strength)
  for (let extra = companions - chosen.length, k = 0; extra > 0 && chosen.length; extra--, k++) {
    counts[byStrength[k % byStrength.length].i]++
  }
  const cues: number[] = []
  chosen.forEach((m, i) => {
    for (let k = 0; k < counts[i]; k++) cues.push(Math.min(duration - 1, m.t + k * STAGGER))
  })
  cues.sort((a, b) => a - b)

  const lastChorus = choruses.filter((t) => t > open + 4).at(-1)
  return { start: 0, open, cues, drop: lastChorus ?? null }
}
