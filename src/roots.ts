import type { Frame } from './ascii'
import type { Put } from './flowers'

/** Palette indexes (App.css). */
export const ROOT = 45
export const SOIL = 46

/** At most this many growing root tips. */
const MAX_TIPS = 32

type Tip = { x: number; y: number; a: number; alive: boolean }

/**
 * Roots under the bouquet: they grow slowly downward through the song, and
 * strong bass hits split them into new branches, so by the end they're a
 * record of the song's low end. What's grown stays drawn until the song ends.
 */
export function makeRoots() {
  let cols = 0
  let depth = 0
  let grid: string[] = []
  const tips: Tip[] = []

  const clear = () => {
    grid = new Array(cols * depth).fill(' ')
    tips.length = 0
  }

  /** Character for a root heading at angle `a` from straight down (positive = right). */
  const charFor = (a: number) =>
    Math.abs(a) > 1.15 ? '~' : a > 0.4 ? '\\' : a < -0.4 ? '/' : '|'

  return {
    /** The underground area changed size: start over. */
    resize(c: number, d: number) {
      if (c === cols && d === depth) return
      cols = c
      depth = d
      clear()
    },
    reset: clear,

    /** Grow for one frame. `active`: the song's flower has sprouted. */
    update(f: Frame, dt: number, active: boolean, baseX: number) {
      if (!active || depth < 1) return
      if (!tips.length) {
        tips.push(
          { x: baseX - 1, y: 0, a: -0.7, alive: true },
          { x: baseX, y: 0, a: 0, alive: true },
          { x: baseX + 1, y: 0, a: 0.7, alive: true },
        )
      }
      // Strong bass hits now and then branch a random growing tip.
      if (f.beat === 1 && f.bass > 0.5 && tips.length < MAX_TIPS && Math.random() < 0.12) {
        const alive = tips.filter((t) => t.alive)
        const from = alive[Math.floor(Math.random() * alive.length)]
        if (from) {
          const turn = (0.7 + Math.random() * 0.5) * (Math.random() < 0.5 ? -1 : 1)
          tips.push({ x: from.x, y: from.y, a: Math.max(-1.3, Math.min(1.3, from.a + turn)), alive: true })
        }
      }
      // Each tip wanders, tending downward; louder bass pushes it further.
      const speed = 0.02 + 0.08 * f.bass // rows per second along the root
      for (const t of tips) {
        if (!t.alive) continue
        // Wander sideways, with only a gentle pull back towards straight down.
        t.a += (Math.random() - 0.5) * dt * 3
        t.a *= 1 - 0.03 * dt
        t.a = Math.max(-1.3, Math.min(1.3, t.a))
        t.x += (Math.sin(t.a) * speed * dt) / f.aspect
        t.y += Math.cos(t.a) * speed * dt
        const xi = Math.round(t.x)
        const yi = Math.round(t.y)
        if (yi >= depth || xi < 0 || xi >= cols) {
          t.alive = false
          continue
        }
        if (grid[yi * cols + xi] === ' ') grid[yi * cols + xi] = charFor(t.a)
      }
    },

    /** Draw the roots with their top row at screen row `top`. */
    draw(put: Put, top: number) {
      for (let y = 0; y < depth; y++) {
        for (let x = 0; x < cols; x++) {
          const c = grid[y * cols + x]
          if (c !== ' ') put(x, top + y, c, ROOT)
        }
      }
    },
  }
}
