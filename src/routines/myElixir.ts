import type { BeatMap, SectionKind } from '../beatmap'
import { beatAt, makeRoutine, timeAt, type Ev, type Feel, type Freeze, type Routine, type Span } from '../dance'
import { hash } from '../flowers'
import { BOUQUET_SIZE } from '../species'

/**
 * "My Elixir" by Sons of Raphael, danced dreamily.
 *
 * The song rushes; the bouquet floats against it at half or quarter speed, as
 * if underwater. Every move starts exactly on its beat and then drifts back.
 *
 * - Quiet parts (hush): quarter time. Slow breaths every two bars, the odd
 *   sigh, and the wildflowers trailing well behind the song's flower.
 * - Verses: half time. Four-bar phrases (drift one way, drift back, dip and
 *   rise or unfurl, sleepwalk lean and sigh) that roll out across the
 *   bouquet a beat per ring, like wind through a field. Bluebells ring every
 *   other beat; buttercups, cornflowers and clover nod on the off-beats;
 *   the radial wildflowers breathe out of step with each other.
 * - Choruses: everyone in unison. Float up and glow, a lazy spiral, a big
 *   shared breath, a wide drift shedding petals.
 * - The peak: the chorus with spirals on top, petals slowly turning, and the
 *   bouquet lifting off into the sky around it.
 * - The biggest hits, and every moment marked with M while listening: the
 *   whole bouquet freezes mid-move for a beat, glows, and melts back.
 */

export function isMyElixir(title: string, artist: string) {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, '').trim()
  return norm(title).startsWith('my elixir') && norm(artist).includes('sons of raphael')
}

const FEEL: Record<SectionKind, Feel> = {
  hush: { drift: 0.35, delay: 1.5, bob: 0.12, spin: 0 },
  verse: { drift: 0.55, delay: 1, bob: 0.15, spin: 0 },
  chorus: { drift: 0.8, delay: 0, bob: 0.25, spin: 0.04 },
  peak: { drift: 1, delay: 0, bob: 0.35, spin: 0.12 },
}

export function myElixir(map: BeatMap): Routine {
  const off = map.offsetMs / 1000
  // Shift the whole grid by the sync offset, so everything downstream just uses song time.
  const beats = off ? map.beats.map((t) => t + off) : map.beats
  const barB = (bar: number) => map.downbeat + bar * 4
  const barT = (bar: number) => timeAt(beats, barB(bar))

  const events: Ev[] = []
  const freezes: Freeze[] = []
  const add = (b: number, move: Ev['move'], dur: number, amp: number, who: Ev['who'] = 'all', dir: 1 | -1 = 1, extra: Partial<Ev> = {}) =>
    events.push({ b, move, dur, amp, dir, who, ...extra })

  const spans: Span[] = map.sections.map((s) => ({ b0: barB(s.bar), b1: barB(s.bar + s.bars), kind: s.kind }))

  map.sections.forEach((s, si) => {
    const prev = map.sections[si - 1]?.kind ?? 'hush'
    for (let local = 0; local < s.bars; local++) {
      const b = barB(s.bar + local)
      const p = local % 4
      const phrase = Math.floor(local / 4)
      const dir: 1 | -1 = (phrase + si) % 2 ? -1 : 1
      const v = hash(si * 17 + phrase * 5)

      // --- Entrances: the first bar of a new section.
      if (local === 0) {
        if (s.kind === 'chorus' || s.kind === 'peak') {
          add(b, 'unfurl', 4, 1.2, 'all', dir, { stagger: 0.5 }) // ripples out from the middle
          add(b, 'glow', 3, 0.9)
          add(b, 'trail', 6, 1, 'dandelion')
        } else if (s.kind === 'hush') {
          add(b, 'sigh', 6, 0.9, 'all', 1, { stagger: 0.5 })
        } else if (prev === 'chorus' || prev === 'peak') {
          add(b, 'bow', 4, 0.9, 'all', dir, { stagger: 0.5 })
        }
      }

      // --- The phrase.
      switch (s.kind) {
        case 'hush':
          if (p === 0 || p === 2) {
            add(b, 'breathe', 8, 0.8)
            add(b, 'drift', 8, 0.6, 'all', p === 0 ? dir : (-dir as 1 | -1))
          }
          if (p === 2) {
            if (v > 0.5) add(b, 'floatUp', 8, 0.5, 'hero')
            else add(b + 2, 'sigh', 6, 0.6, 'hero')
          }
          add(b, 'bell', 4, 0.5, 'bluebell', (local % 2 ? -1 : 1) as 1 | -1)
          break

        case 'verse':
          if (p === 0) add(b, 'drift', 4, 1, 'all', dir)
          if (p === 1) add(b, 'drift', 4, 1, 'all', (-dir as 1 | -1))
          if (p === 2) {
            if (v < 0.5) add(b, 'dipRise', 4, 1)
            else add(b, 'unfurl', 4, 0.8, 'all', dir)
          }
          if (p === 3) {
            add(b, 'lean', 2.5, 0.8, 'hero', dir)
            add(b + 2, 'sigh', 2, 0.6)
          }
          // Off-beat nods, ringing bells, out-of-step breathing.
          for (const k of [1.5, 3.5]) {
            add(b + k, 'nod', 1, 0.7, 'buttercup')
            add(b + k, 'nod', 1, 0.7, 'cornflower')
            add(b + k, 'nod', 1, 0.6, 'clover')
          }
          for (let k = 0; k < 4; k += 2) add(b + k, 'bell', 2, 0.8, 'bluebell', (k ? -1 : 1) as 1 | -1)
          add(b, 'breathe', 4, 0.6, 'radial', 1, { spread: 1 })
          break

        case 'chorus':
        case 'peak': {
          const big = s.kind === 'peak' ? 1.25 : 1
          if (p === 0) {
            add(b, 'floatUp', 4, 1 * big)
            add(b, 'glow', 2, 0.6)
            if (phrase > 0 || local > 0) add(b, 'trail', 4, 0.7, 'dandelion')
          }
          if (p === 1) add(b, 'spiral', 4, 1 * big, 'all', dir)
          if (p === 2) {
            add(b, 'breathe', 4, 1.2 * big)
            if (s.kind === 'peak') add(b, 'spiral', 6, 1, 'all', (-dir as 1 | -1))
          }
          if (p === 3) {
            add(b, 'drift', 4, 1.4 * big, 'all', dir)
            add(b, 'trail', 2, 0.7, 'hero')
          }
          if (s.kind === 'peak') add(b, 'trail', 3, 0.5, 'wild')
          for (let k = 0; k < 4; k += 2) add(b + k, 'bell', 2, 1.1, 'bluebell', (k ? -1 : 1) as 1 | -1)
          add(b, 'breathe', 4, 0.8, 'radial') // in sync now
          for (const k of [1.5, 3.5]) add(b + k, 'nod', 1, 0.5, 'buttercup')
          break
        }
      }
    }
  })

  // --- The peak's entrance: everything spirals out from the middle.
  const peakSec = map.sections.find((s) => s.kind === 'peak') ?? null
  if (peakSec) {
    const b = barB(peakSec.bar)
    add(b, 'spiral', 8, 1.5, 'all', 1, { stagger: 0.5 })
    add(b, 'glow', 6, 1)
    add(b, 'trail', 8, 1, 'dandelion')
    add(b, 'trail', 4, 0.8, 'hero')
  }

  // --- Marked moments: freeze and glow, or (alternately) a slow blooming spiral.
  // (marks are on Spotify's clock, like the recorded beats, so find them on the unshifted grid)
  const markBeats = map.marks.map((t) => Math.round(beatAt(map.beats, t)))
  markBeats.forEach((b, i) => {
    if (i % 2 === 0) {
      freezes.push({ b, hold: 1, melt: 2 })
      add(b, 'glow', 4, 1)
      add(b, 'trail', 3, 0.8)
    } else {
      add(b, 'spiral', 6, 1.4, 'all', i % 4 === 1 ? 1 : -1, { stagger: 0.33 })
      add(b, 'floatUp', 6, 1)
      add(b, 'glow', 5, 0.9)
      add(b, 'trail', 4, 0.7)
    }
  })

  // --- The biggest hits (not already a marked moment): a shorter freeze.
  for (const b of map.hits) {
    if (markBeats.some((m) => Math.abs(m - b) < 8)) continue
    freezes.push({ b, hold: 0.5, melt: 1.5 })
    add(b, 'glow', 3, 0.6)
  }

  // --- When each flower opens: the song's flower as the band first lifts, the
  // wildflowers on section and phrase starts, the bouquet complete by the peak.
  const firstT = map.beats[0] ?? 0
  const start = Math.max(0, firstT - 1)
  const peakT = peakSec ? barT(peakSec.bar) : null
  // The rose opens at the first change of section once it's had a few seconds to bud.
  const heroSec = map.sections.find((s) => barT(s.bar) >= start + 4)
  const open = heroSec ? barT(heroSec.bar) : Math.max(barT(2), start + 6)
  type Cand = { t: number; pri: number }
  const cands: Cand[] = []
  map.sections.forEach((s, si) => {
    const pri = { peak: 4, chorus: 3, verse: 2, hush: 0.5 }[s.kind]
    if (si > 0) cands.push({ t: barT(s.bar), pri })
    for (let k = 4; k < s.bars; k += 4) cands.push({ t: barT(s.bar + k), pri: pri * 0.4 })
  })
  const pick = (limit: number | null) => {
    const ok = cands
      .filter((c) => c.t > open + 5 && (limit === null || c.t <= limit + 0.01))
      .sort((a, b) => b.pri - a.pri || a.t - b.t)
    const chosen: number[] = []
    for (const c of ok) {
      if (chosen.length >= BOUQUET_SIZE) break
      if (chosen.every((t) => Math.abs(t - c.t) >= 6)) chosen.push(c.t)
    }
    return chosen.sort((a, b) => a - b)
  }
  let cues = pick(peakT)
  if (cues.length < BOUQUET_SIZE) cues = pick(null)

  const lift = peakSec
    ? { from: timeAt(beats, barB(peakSec.bar) - 32), to: timeAt(beats, barB(peakSec.bar) + 16) }
    : null

  // Loudness from the recording, smoothed over a second, relative to the song's average.
  const E = map.raw.energy
  const eRate = map.raw.rate / 10
  const smoothE = E.map((_, i) => {
    let s = 0
    let c = 0
    for (let k = Math.max(0, i - 5); k <= Math.min(E.length - 1, i + 5); k++) {
      s += E[k]
      c++
    }
    return s / c
  })
  const heard = smoothE.filter((v) => v > 50)
  const meanE = heard.reduce((a, v) => a + v, 0) / Math.max(1, heard.length) || 1
  const loudness = (t: number) => {
    const i = Math.round((t - off) * eRate)
    return i < 0 || i >= smoothE.length ? 0 : smoothE[i] / meanE
  }

  return makeRoutine({
    loudness,
    beats,
    events,
    freezes,
    spans,
    feel: FEEL,
    choreo: { start, open, cues, drop: peakT },
    lift,
  })
}
