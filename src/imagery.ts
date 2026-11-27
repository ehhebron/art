/**
 * Lyric imagery: words in the line being sung turn scene effects on (a sun,
 * rain, birds…). Each effect fades back out over several seconds unless the
 * lyrics keep mentioning it, except the sun and moon: once they rise they stay up until the
 * song ends.
 */

export const EFFECTS = ['sun', 'moon', 'rain', 'birds', 'love', 'night', 'fields', 'fire'] as const
export type Effect = (typeof EFFECTS)[number]
/** How strongly each effect is showing right now, 0..1. */
export type Imagery = Record<Effect, number>

const WORDS: Record<Effect, string[]> = {
  sun: ['sun', 'sunshine', 'sunny', 'sunlight', 'light', 'shine', 'bright', 'morning', 'dawn', 'day', 'gold', 'golden', 'warm', 'summer', 'joy', 'smile', 'glow'],
  rain: ['rain', 'tear', 'tears', 'cry', 'cried', 'storm', 'cloud', 'clouds', 'grey', 'gray', 'sad', 'sorrow', 'pain', 'lonely', 'cold', 'thunder', 'ocean', 'sea', 'river', 'water'],
  birds: ['fly', 'flying', 'flew', 'wing', 'wings', 'bird', 'birds', 'sky', 'skies', 'free', 'freedom', 'soar', 'high', 'away', 'above', 'wind', 'float', 'heaven'],
  love: ['love', 'lover', 'loving', 'heart', 'hearts', 'kiss', 'darling', 'baby', 'honey', 'sweet', 'hold', 'together', 'forever', 'beautiful'],
  moon: ['moon', 'moonlight', 'moonlit', 'moonbeam', 'moonbeams', 'lunar', 'moonshine'],
  night: ['night', 'tonight', 'star', 'stars', 'dark', 'darkness', 'dream', 'dreams', 'dreaming', 'sleep', 'midnight', 'evening', 'shadow'],
  fields: ['field', 'fields', 'grass', 'earth', 'ground', 'grow', 'growing', 'flower', 'flowers', 'garden', 'tree', 'trees', 'green', 'meadow', 'land', 'nature', 'spring', 'bloom', 'seed', 'roses'],
  fire: ['fire', 'burn', 'burning', 'flame', 'flames', 'hot', 'heat', 'desire', 'spark', 'blaze', 'ember'],
}

const LOOKUP = new Map<string, Effect>()
for (const e of EFFECTS) for (const w of WORDS[e]) LOOKUP.set(w, e)

/** Which effects a line mentions, and how often. "flyin'" and "skies" count too. */
export function effectsIn(line: string): Map<Effect, number> {
  const hits = new Map<Effect, number>()
  for (const raw of line.toLowerCase().split(/[^a-z']+/)) {
    const w = raw.replace(/^'+|'+$/g, '')
    if (!w) continue
    const candidates = [w, w.replace(/in'?$/, 'ing'), w.replace(/s$/, ''), w.replace(/ing$/, '')]
    const e = candidates.map((c) => LOOKUP.get(c)).find(Boolean)
    if (e) hits.set(e, (hits.get(e) ?? 0) + 1)
  }
  return hits
}

const FADE_SECONDS = 10
/** Effects that come in fully on their first mention and stay for the rest of the song. */
const STAYS: ReadonlySet<Effect> = new Set(['sun', 'moon'])

export function makeImagery() {
  const target = Object.fromEntries(EFFECTS.map((e) => [e, 0])) as Imagery
  const level = { ...target }
  return {
    level: level as Readonly<Imagery>,
    /** A new line started: turn on what it mentions. */
    onLine(text: string) {
      for (const [e, n] of effectsIn(text)) {
        target[e] = STAYS.has(e) ? 1 : Math.min(1, target[e] + 0.7 + 0.3 * (n - 1))
      }
    },
    update(dt: number) {
      for (const e of EFFECTS) {
        if (!STAYS.has(e)) target[e] *= Math.exp(-dt / FADE_SECONDS)
        level[e] += (target[e] - level[e]) * Math.min(1, dt * 1.2)
      }
    },
    reset() {
      for (const e of EFFECTS) target[e] = level[e] = 0
    },
  }
}
