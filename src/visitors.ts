import type { Put } from './flowers'

/** An open flower head a visitor can land on. */
export type Landing = { hx: number; hy: number; L: number; col: number }

type Visitor = {
  kind: 'butterfly' | 'bee'
  x: number
  y: number
  vx: number
  vy: number
  state: 'fly' | 'rest' | 'flee' | 'leave'
  /** which open flower it's heading for / sitting on */
  target: number
  /** where on the flower it lands, -0.5..0.5 of the head's width */
  spot: number
  until: number
  col: number
  phase: number
}

/** Bees are drawn in the flower-centre yellow (App.css .c5). */
const BEE_COL = 5
const MAX_VISITORS = 3

/**
 * Butterflies and bees: they come to open flowers, land on them for a few
 * seconds, move on to another, and scatter on big hits before coming back.
 */
export function makeVisitors() {
  const list: Visitor[] = []
  let nextSpawn = 0

  const pick = (n: number) => Math.floor(Math.random() * n)
  let aspect = 0.6
  const landing = (v: Visitor, heads: Landing[]) => {
    const h = heads[v.target % heads.length]
    return { x: h.hx + (v.spot * h.L) / aspect, y: h.hy - h.L * 0.55 }
  }

  return {
    clear() {
      list.length = 0
    },

    /**
     * `heads`: open flowers this frame. `colors`: palette indexes to pick
     * butterfly colours from. `scatter`: a big hit just happened.
     */
    update(
      t: number,
      dt: number,
      heads: Landing[],
      colors: number[],
      cols: number,
      rows: number,
      charAspect: number,
      scatter: boolean,
    ) {
      aspect = charAspect
      // More visitors the more flowers are open.
      const want = Math.min(MAX_VISITORS, Math.round(heads.length * 0.4))
      const staying = list.filter((v) => v.state !== 'leave')
      if (staying.length < want && t > nextSpawn) {
        nextSpawn = t + 1.5 + Math.random() * 2
        const left = Math.random() < 0.5
        const bee = Math.random() < 0.35
        list.push({
          kind: bee ? 'bee' : 'butterfly',
          x: left ? -2 : cols + 2,
          y: rows * (0.2 + Math.random() * 0.3),
          vx: 0,
          vy: 0,
          state: 'fly',
          target: pick(Math.max(1, heads.length)),
          spot: Math.random() - 0.5,
          until: 0,
          col: bee ? BEE_COL : colors[pick(colors.length)],
          phase: Math.random() * 6.28,
        })
      } else if (staying.length > want) {
        staying[staying.length - 1].state = 'leave'
      }

      for (let i = list.length - 1; i >= 0; i--) {
        const v = list[i]
        if (scatter && v.state !== 'leave') {
          // Startled: dart up and away from the bouquet, then come back.
          const away = v.x < cols / 2 ? -1 : 1
          v.vx = away * (12 + Math.random() * 12)
          v.vy = -(4 + Math.random() * 6)
          v.state = 'flee'
          v.until = t + 1.5 + Math.random()
        }
        if (v.state === 'leave' || !heads.length) {
          v.state = 'leave'
          v.vx += ((v.x < cols / 2 ? -1 : 1) * 15 - v.vx) * Math.min(1, dt * 2)
          v.vy += (-3 - v.vy) * Math.min(1, dt * 2)
        } else if (v.state === 'flee') {
          v.vx *= Math.exp(-dt * 1.5)
          v.vy *= Math.exp(-dt * 1.5)
          if (t > v.until) {
            v.state = 'fly'
            v.target = pick(heads.length)
          }
        } else if (v.state === 'rest') {
          // Sit on the flower, moving with it as it sways.
          const p = landing(v, heads)
          v.x = p.x
          v.y = p.y
          v.vx = v.vy = 0
          if (t > v.until) {
            v.state = 'fly'
            v.target = pick(heads.length)
            v.spot = Math.random() - 0.5
          }
        } else {
          // Fly towards the landing spot, fluttering.
          const p = landing(v, heads)
          const dx = (p.x - v.x) * aspect // in row units
          const dy = p.y - v.y
          const dist = Math.hypot(dx, dy)
          if (dist < 0.8) {
            v.state = 'rest'
            v.until = t + 2 + Math.random() * 3
          } else {
            const speed = v.kind === 'bee' ? 9 : 6
            v.vx += ((dx / dist) * speed / aspect - v.vx) * Math.min(1, dt * 2.5)
            v.vy += ((dy / dist) * speed - v.vy) * Math.min(1, dt * 2.5)
          }
        }
        if (v.state !== 'rest') {
          const flutter = v.kind === 'butterfly' ? 2.5 : 1.2
          v.x += v.vx * dt
          v.y += (v.vy + Math.sin(t * 7 + v.phase) * flutter) * dt
        }
        if (v.state === 'leave' && (v.x < -4 || v.x > cols + 4 || v.y < -2)) list.splice(i, 1)
      }
    },

    draw(put: Put, t: number) {
      for (const v of list) {
        const resting = v.state === 'rest'
        if (v.kind === 'butterfly') {
          // Wings beat fast in flight, slowly open and close at rest.
          const open = Math.sin(t * (resting ? 2.5 : 14) + v.phase) > 0
          put(v.x - 1, v.y, open ? '}' : ')', v.col)
          put(v.x, v.y, 'o', v.col)
          put(v.x + 1, v.y, open ? '{' : '(', v.col)
        } else {
          put(v.x, v.y, '8', v.col)
          if (!resting) put(v.x - 1, v.y, Math.sin(t * 30 + v.phase) > 0 ? '=' : '-', v.col)
        }
      }
    },
  }
}
