/**
 * Time-stamped lyrics from LRCLIB (https://lrclib.net), a free open lyrics
 * database. Only the song title, artist, album and length are sent.
 */

export type Word = { t: number; text: string }
/** A line and when each of its words is sung (seconds). */
export type LyricLine = { t: number; text: string; words: Word[] }

const API = 'https://lrclib.net/api'

type LrcResult = {
  syncedLyrics: string | null
  /** YAML with per-word timing, when LRCLIB has it */
  lyricsfile?: string | null
  instrumental: boolean
  duration: number
}

/** Parse LRC text: "[01:23.45] words" → { t: 83.45, text: "words" }, with estimated word times. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const raw of lrc.split('\n')) {
    const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
    if (!stamps.length) continue
    const text = raw.replace(/\[[^\]]*\]/g, '').trim()
    for (const m of stamps) lines.push({ t: Number(m[1]) * 60 + Number(m[2]), text, words: [] })
  }
  lines.sort((a, b) => a.t - b.t)
  lines.forEach((l, i) => (l.words = estimateWords(l, lines[i + 1]?.t ?? l.t + 6)))
  return lines
}

/**
 * Without word timing, spread a line's words over the time it's sung,
 * longer words taking longer. Assumes about 0.45 s a word at most, so
 * a line followed by a long instrumental gap isn't stretched across it.
 */
function estimateWords(line: { t: number; text: string }, next: number): Word[] {
  const parts = line.text.split(/\s+/).filter(Boolean)
  const span = Math.min(next - line.t, parts.length * 0.45)
  const total = parts.reduce((n, w) => n + w.length + 1, 0)
  let at = line.t
  return parts.map((text) => {
    const w = { t: at, text }
    at += (span * (text.length + 1)) / total
    return w
  })
}

/**
 * Parse LRCLIB's word-timed YAML ("lyricsfile"). It's always this shape:
 *
 *   lines:
 *   - text: whole line          (may continue on the next lines)
 *     start_ms: 9350
 *     words:
 *     - text: 'word '
 *       start_ms: 9350
 *
 * so a small reader for exactly that is enough. Returns null if it doesn't fit.
 */
export function parseWordFile(yaml: string): LyricLine[] | null {
  type Raw = { text: string; start: number }
  const lines: (Raw & { words: Raw[] })[] = []
  let inLines = false
  let cont: Raw | null = null // a plain text value that may continue on the next row
  for (const row of yaml.split('\n')) {
    const m = row.match(/^( *)(- )?([a-z_]+):(?: (.*))?$/)
    if (!m) {
      if (cont && row.trim()) cont.text += ' ' + row.trim()
      continue
    }
    cont = null
    const [, spaces, dash, key, value = ''] = m
    if (spaces === '' && !dash) {
      inLines = key === 'lines'
      continue
    }
    if (!inLines) continue
    const line = lines[lines.length - 1]
    const word = line?.words[line.words.length - 1]
    if (key === 'text' && dash && spaces === '') {
      lines.push({ text: value, start: NaN, words: [] })
      cont = lines[lines.length - 1]
    } else if (key === 'text' && dash && spaces === '  ' && line) {
      line.words.push({ text: value, start: NaN })
      cont = line.words[line.words.length - 1]
    } else if (key === 'start_ms') {
      const target = spaces.length >= 4 ? word : line
      if (target) target.start = Number(value)
    }
  }
  const unquote = (v: string) => {
    v = v.trim()
    if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'")
    if (v.startsWith('"') && v.endsWith('"')) {
      try {
        return JSON.parse(v) as string
      } catch {
        return v.slice(1, -1)
      }
    }
    return v
  }
  const out: LyricLine[] = lines
    .filter((l) => Number.isFinite(l.start))
    .map((l) => ({
      t: l.start / 1000,
      text: unquote(l.text),
      words: l.words
        .filter((w) => Number.isFinite(w.start))
        .map((w) => ({ t: w.start / 1000, text: unquote(w.text).trim() }))
        .filter((w) => w.text),
    }))
  if (!out.length) return null
  out.forEach((l, i) => {
    if (!l.words.length) l.words = estimateWords(l, out[i + 1]?.t ?? l.t + 6)
  })
  return out.sort((a, b) => a.t - b.t)
}

/** Best lyrics from an LRCLIB result: word-timed if available, else line-timed. */
function linesFrom(r: LrcResult): LyricLine[] | null {
  if (r.lyricsfile) {
    const words = parseWordFile(r.lyricsfile)
    if (words?.length) return words
  }
  return r.syncedLyrics ? parseLrc(r.syncedLyrics) : null
}

/**
 * Synced lyrics for a track, or null if LRCLIB doesn't have them (or it's instrumental).
 * Throws if LRCLIB couldn't be reached, so callers can tell "none" from "failed".
 */
export async function fetchLyrics(
  title: string,
  artist: string,
  album: string,
  durationSec: number,
): Promise<LyricLine[] | null> {
  // Exact match first (title + artist + album + length), then a looser search.
  const exact = new URLSearchParams({
    track_name: title,
    artist_name: artist,
    album_name: album,
    duration: String(Math.round(durationSec)),
  })
  const res = await fetch(`${API}/get?${exact}`)
  if (res.ok) {
    const d: LrcResult = await res.json()
    const lines = linesFrom(d)
    if (lines) return lines
    if (d.instrumental) return null
  } else if (res.status !== 404) throw new Error(`LRCLIB responded ${res.status}`)
  const search = new URLSearchParams({ track_name: title, artist_name: artist })
  const res2 = await fetch(`${API}/search?${search}`)
  if (!res2.ok) throw new Error(`LRCLIB responded ${res2.status}`)
  const results: LrcResult[] = await res2.json()
  // Prefer a synced version whose length is close to this recording's.
  const best = results
    .filter((r) => r.syncedLyrics)
    .sort((a, b) => Math.abs(a.duration - durationSec) - Math.abs(b.duration - durationSec))[0]
  return best ? linesFrom(best) : null
}

/** Index of the line being sung at time t (seconds), or -1 before the first. */
export function lineAt(lines: LyricLine[], t: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].t <= t) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}
