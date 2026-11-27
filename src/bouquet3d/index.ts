import * as THREE from 'three'
import { clamp, lerp, smoothstep } from '../ascii'
import type { Phrase } from '../beatmap'
import { beatAt, type Plant, type Pose, type Routine } from '../dance'
import { BOUQUET_SIZE, RADIAL, type FlowerType, type Species } from '../species'
import {
  lambert,
  leafGeometry,
  makeBluebell,
  makeClover,
  makeDandelion,
  makeLace,
  makeRadial,
  makeRose,
  makeSpike,
  makeVase,
  vaseRadius,
  type Head,
} from './shapes'

/**
 * The 3D bouquet, drawn in ASCII.
 *
 * A real 3D scene (three.js): a rose for the song's own flower, the song's
 * wildflowers around it, a vase, and vines for the violin. Each frame it's
 * rendered tiny, one (2x2 supersampled) pixel per character cell, and each
 * pixel becomes a character by how bright it is, coloured by its colour, on a
 * black stage.
 *
 * The song plays out as a story: one big rose filling the screen, then, as the
 * song lifts and the wildflowers open around it, the camera pulls back and
 * the vase rises beneath them. The camera circles the whole time, a full turn
 * every 16 bars when there's a beat grid, and the dance moves become real
 * 3D: spirals turn the heads, breaths open the petals, freezes stop the turn.
 *
 * Everything draws in the same dense letters; the flowers stay distinct by
 * colour (each kind has its own strong one) and depth (further ones fade).
 */

/** Characters from dimmest to brightest (Paul Bourke's ramp). */
const RAMP = " .'`^\",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$"

/** A clear colour for each kind, spread round the wheel (white ones stay white). */
const HUES: Partial<Record<FlowerType, number>> = {
  poppy: 10,
  cosmos: 318,
  starflower: 188,
  susan: 46,
  cornflower: 216,
  buttercup: 58,
  lavender: 266,
  lupine: 286,
  bluebell: 238,
  clover: 336,
}
/** A wildflower's colour: its own hue, kept well away from the rose's. */
function wildColour(type: FlowerType, roseHue: number) {
  let h = HUES[type]
  if (h === undefined) return new THREE.Color(0xf2efe8)
  const gap = Math.abs(((h - roseHue + 540) % 360) - 180)
  if (gap < 35) h += 60
  return hsl(h, 0.85, 0.56)
}

export type Input3D = {
  cols: number
  rows: number
  /** character width / height */
  aspect: number
  /** CSS pixel size of one character cell */
  cellW: number
  cellH: number
  t: number
  songTime: number | null
  species: Species
  /** growth of the song's flower (0) and each wildflower */
  grows: ArrayLike<number>
  /** 0..1, quiet sections half-close the flowers */
  openness: number
  flare: number
  routine: Routine | null
  violin: { phrases: Phrase[]; beats: number[] } | null
  /** audio levels, for a little life when there's no routine */
  mid: number
  beat: number
}


const hsl = (h: number, s: number, l: number) => new THREE.Color().setHSL(((h % 360) + 360) % 360 / 360, s, l)

/** Where each wildflower stands: round the rose on all sides, alternating high and low. */
const HEIGHTS = [0.86, 0.76, 0.5, 0.46, 0.7, 0.64]
const companionPlace = (i: number) => {
  const angle = (i / BOUQUET_SIZE) * Math.PI * 2 + 0.4
  return { angle, height: HEIGHTS[i], lean: 0.62 + 0.14 * (i % 3) }
}

type PlantRig = {
  head: Head
  headPivot: THREE.Group
  stem: THREE.Mesh
  leaves: THREE.Group
  plant: Plant
  /** rest position of the head, world units */
  rest: THREE.Vector3
  type: string
}

export function makeBouquet3D(display: HTMLCanvasElement) {
  const gl = new THREE.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: false })
  gl.setPixelRatio(1)
  gl.setClearColor(0x000000, 1)
  let target = new THREE.WebGLRenderTarget(2, 2)
  let pixels = new Uint8Array(16)
  const scene = new THREE.Scene()
  // Depth: further flowers fade into the black (near and far are set each frame).
  scene.fog = new THREE.Fog(0x000000, 10, 20)
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100)
  scene.add(camera)
  // Lights ride with the camera so the look holds as it circles: a warm key from
  // the upper right, a cool violet rim from behind (the blue edges), a soft fill.
  const key = new THREE.DirectionalLight(0xfff0dd, 2.2)
  key.position.set(3, 4, 5)
  camera.add(key)
  const rim = new THREE.DirectionalLight(0x5566ff, 1.6)
  rim.position.set(-3, 2, -6)
  camera.add(rim)
  const fill = new THREE.DirectionalLight(0xff6699, 0.5)
  fill.position.set(-5, -1, 2)
  camera.add(fill)
  scene.add(new THREE.HemisphereLight(0x334488, 0x221111, 0.6))

  // The whole bouquet, vase and all, moves as one: it rocks, bobs and turns
  // from the base of the vase (`rig`), with everything inside `root`.
  const VASE_BASE = -2.56
  const rig = new THREE.Group()
  rig.position.y = VASE_BASE
  scene.add(rig)
  const root = new THREE.Group()
  root.position.y = -VASE_BASE
  rig.add(root)
  const qa = new THREE.Quaternion()
  const qb = new THREE.Quaternion()
  const Y_AXIS = new THREE.Vector3(0, 1, 0)
  const vase = makeVase(hsl(215, 0.35, 0.5))
  root.add(vase)

  let rigs: PlantRig[] = []
  /** your own zoom on top of the automatic framing (- and = keys, scroll); 1 = fit */
  let zoom = 1
  // The automatic orbit, plus an offset that turns towards each flower as it opens.
  let orbitOffset = 0
  let lastT: number | null = null
  const prevGrows = new Float32Array(BOUQUET_SIZE + 1)
  let built: Species | null = null

  function clearRigs() {
    for (const r of rigs) {
      root.remove(r.headPivot, r.stem, r.leaves)
      r.stem.geometry.dispose()
    }
    rigs = []
  }

  /** Build the flowers for a species (again when the song's species changes). */
  function build(sp: Species) {
    clearRigs()
    built = sp
    const stemMat = lambert(0x3f8f45)
    const leafMat = lambert(0x58a84a)
    const petal = hsl(sp.hue, 0.7, 0.55)
    const inner = hsl(sp.hue + 45, 0.95, 0.62) // a warm, glowing heart

    const add = (head: Head, plant: Plant, rest: THREE.Vector3, type: string, leafCount: number) => {
      const headPivot = new THREE.Group()
      headPivot.add(head.group)
      const stem = new THREE.Mesh(new THREE.BufferGeometry(), stemMat)
      const leaves = new THREE.Group()
      const lg = leafGeometry(type === 'hero' ? 0.9 : 0.55)
      for (let k = 0; k < leafCount; k++) {
        const pivot = new THREE.Group()
        const blade = new THREE.Mesh(lg, leafMat)
        blade.rotation.x = -1.0 // reach out from the stem
        pivot.add(blade)
        pivot.userData.at = 0.25 + k * 0.18
        pivot.userData.yaw = k * 2.4
        leaves.add(pivot)
      }
      root.add(headPivot, stem, leaves)
      rigs.push({ head, headPivot, stem, leaves, plant, rest, type })
    }

    add(makeRose(petal, inner), { i: -1, type: 'hero', ring: 0 }, new THREE.Vector3(0, 2.8 * sp.stemScale, 0), 'hero', 3)
    sp.bouquet.forEach((c, i) => {
      const col = wildColour(c.type, sp.hue)
      const place = companionPlace(i)
      const h = 2.8 * place.height
      const out = h * place.lean
      const rest = new THREE.Vector3(Math.cos(place.angle) * out, h, Math.sin(place.angle) * out)
      let head: Head
      if (RADIAL.has(c.type)) {
        const center =
          c.type === 'susan' || c.type === 'poppy' ? new THREE.Color(0x2a1a10) : new THREE.Color(0xf2c230)
        head = makeRadial(c.type as Parameters<typeof makeRadial>[0], c.petals, col, center)
      } else if (c.type === 'lavender' || c.type === 'lupine') head = makeSpike(col, c.type === 'lupine')
      else if (c.type === 'bluebell') head = makeBluebell(col)
      else if (c.type === 'dandelion') head = makeDandelion(new THREE.Color(0xeeeeee))
      else if (c.type === 'clover') head = makeClover(col)
      else head = makeLace(new THREE.Color(0xf4f1ea))
      add(head, { i, type: c.type, ring: Math.floor(i / 2) + 1 }, rest, c.type, 1)
    })
  }

  // Violin vines: a tendril winding up round the vase for each phrase, with blossoms.
  const vineMat = lambert(0x4f9f7a)
  const blossomMat = lambert(hsl(275, 0.6, 0.78))
  const blossomGeo = new THREE.IcosahedronGeometry(0.09, 1)
  const vines = new THREE.Group()
  root.add(vines)

  function drawVines(v: Input3D['violin'], t: number | null, vaseK: number) {
    for (const c of [...vines.children]) {
      vines.remove(c)
      if (c instanceof THREE.Mesh && c.geometry !== blossomGeo) c.geometry.dispose()
    }
    if (!v || t === null || vaseK < 0.5) return
    v.phrases.forEach((p, i) => {
      if (t < p.t0) return
      const next = v.phrases[i + 8]
      if (next && t >= next.t0 + 2) return
      const dur = Math.max(0.8, p.t1 - p.t0)
      const u = clamp((t - p.t0) / dur)
      const grow = 1 - (1 - u) * (1 - u)
      const turns = 1.2 + Math.min(1.5, dur * 0.12)
      const a0 = i * 2.1
      const y0 = -3.1 + (i % 4) * 0.25
      const y1 = lerp(-1.2, 0.4, Math.min(1, dur / 10))
      const pts: THREE.Vector3[] = []
      const steps = Math.max(2, Math.ceil(40 * grow))
      for (let k = 0; k <= steps; k++) {
        const s = (k / steps) * grow
        const y = lerp(y0, y1, s)
        const a = a0 + s * turns * Math.PI * 2
        const r = vaseRadius(Math.min(0, y)) + 0.07 + (y > 0 ? 0.3 * y : 0)
        pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r))
      }
      const vine = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps * 2, 0.035, 4), vineMat)
      vines.add(vine)
      // A blossom once a bar, where the tip was on that beat.
      let k = 0
      for (const b of v.beats) {
        if (b < p.t0 - 0.05) continue
        if (b >= p.t1 || b > t) break
        if (k++ % 4) continue
        const f = clamp((b - p.t0) / dur)
        const at = Math.min(pts.length - 1, Math.round(((1 - (1 - f) * (1 - f)) / Math.max(0.001, grow)) * steps))
        const m = new THREE.Mesh(blossomGeo, blossomMat)
        m.position.copy(pts[at]).multiplyScalar(1.04)
        m.scale.setScalar(smoothstep(0, 0.6, t - b) * (0.8 + 0.4 * p.s))
        vines.add(m)
      }
    })
  }

  // --- Drawing characters
  const ctx = display.getContext('2d')!
  let font = ''

  /** Pose a plant: bend its stem through a curve, aim its head along the stem's end. */
  function placePlant(r: PlantRig, g: number, pose: { stem: Pose; head: Pose } | null, inp: Input3D) {
    const grown = smoothstep(0, 0.45, g)
    const bud = smoothstep(0.3, 0.45, g)
    const bloom = smoothstep(0.45, 1, g)
    const visible = g > 0.01
    r.stem.visible = r.headPivot.visible = r.leaves.visible = visible
    if (!visible) return

    const unit = r.type === 'hero' ? 0.55 : 0.35 // a head radius, in world units
    const P = pose
    const lift = P ? P.head.lift * unit * 0.8 : 0
    // Sideways moves go round the bouquet (tangent), so the dance reads from every side.
    const radial = new THREE.Vector3(r.rest.x, 0, r.rest.z)
    const side =
      radial.lengthSq() > 1e-4 ? new THREE.Vector3(-radial.z, 0, radial.x).normalize() : new THREE.Vector3(1, 0, 0)
    const idle = P ? 0 : Math.sin(inp.t * 1.1 + r.plant.i) * 0.08 + inp.mid * 0.15 * Math.sin(inp.t * 3)
    const swayHead = (P ? P.head.sway * 0.55 + P.head.lean * 0.45 : 0) * unit + idle
    const swayMid = (P ? P.stem.sway * 0.3 + P.stem.lean * 0.3 : 0) * unit + idle * 0.4

    const base = new THREE.Vector3(r.rest.x * 0.04, -0.6, r.rest.z * 0.04)
    const top = r.rest.clone().multiplyScalar(grown)
    top.y = lerp(base.y, r.rest.y + lift, grown)
    top.addScaledVector(side, swayHead * grown)
    const mid = base.clone().lerp(top, 0.5)
    mid.x += r.rest.x * 0.1
    mid.z += r.rest.z * 0.1
    mid.addScaledVector(side, swayMid * grown)
    const curve = new THREE.QuadraticBezierCurve3(base, mid, top)
    r.stem.geometry.dispose()
    r.stem.geometry = new THREE.TubeGeometry(curve, 14, r.type === 'hero' ? 0.05 : 0.035, 5)

    // Leaves along the stem, unfurling as it grows.
    r.leaves.children.forEach((lf, k) => {
      const at = lf.userData.at as number
      const p = curve.getPoint(at)
      lf.position.copy(p)
      lf.rotation.set(0, lf.userData.yaw + (k % 2 ? Math.PI : 0), 0)
      lf.scale.setScalar(smoothstep(0.1 + k * 0.08, 0.35 + k * 0.08, g))
    })

    // Head: at the top, facing along the stem's end, turned by the dance.
    r.headPivot.position.copy(top)
    const tangent = curve.getTangent(1).normalize()
    r.headPivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent)
    const scale = r.type === 'hero' ? 1.9 : 2.1
    r.headPivot.scale.setScalar(scale * (1 + 0.25 * inp.flare))
    const twist = P ? (r.type === 'bluebell' ? P.head.swing : P.head.twist) : inp.t * 0.05
    const open = (P ? P.head.open : 0) + (inp.openness - 0.75) * 0.5
    r.head.pose(bud, bloom, open, twist)
    const glow = P ? P.head.glow : 0
    for (const m of r.head.materials) m.emissive.copy(m.color).multiplyScalar(glow * 0.35 + inp.flare * 0.3)
  }

  function render(inp: Input3D) {
    const { cols, rows } = inp
    if (built !== inp.species) build(inp.species)

    // Size the tiny render to the character grid (2x2 per cell for smoother shading).
    const W = cols * 2
    const H = rows * 2
    if (target.width !== W || target.height !== H) {
      target.dispose()
      target = new THREE.WebGLRenderTarget(W, H)
      pixels = new Uint8Array(W * H * 4)
    }
    camera.aspect = (cols * inp.aspect) / rows

    // --- Pose everything.
    const dance = inp.songTime !== null ? inp.routine : null
    rigs.forEach((r) => {
      const g = r.plant.i < 0 ? inp.grows[0] : inp.grows[r.plant.i + 1]
      placePlant(r, g ?? 0, dance && inp.songTime !== null ? dance.pose(inp.songTime, r.plant) : null, inp)
    })
    // The vase rises beneath the bouquet as the wildflowers come.
    let wild = 0
    for (let i = 1; i < inp.grows.length; i++) wild += inp.grows[i]
    const vaseK = smoothstep(0.05, 0.6, inp.grows[1] ?? 0)
    vase.visible = vaseK > 0.01
    vase.scale.set(lerp(0.5, 0.8, vaseK), 0.8 * vaseK, lerp(0.5, 0.8, vaseK))
    drawVines(inp.violin, inp.songTime, vaseK)

    // --- Camera: close on the rose at first, pulling back to the whole bouquet
    // as it fills; always circling (a turn every 16 bars, held still by freezes).
    const pull = smoothstep(0, 1, wild / 2.5)
    const heroTop = rigs[0] ? rigs[0].headPivot.position : new THREE.Vector3(0, 3, 0)
    // Back far enough that the rose (close up) or the whole bouquet and vase fit the
    // window either way, with a margin, whatever shape the window is.
    const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const fit = (halfH: number, halfW: number) => Math.max(halfH / tanV, halfW / (tanV * camera.aspect))
    const closeDist = fit(1.7, 1.7) * 1.2 + 1.5
    const fullDist = fit(3.9, 3.7) * 1.12 + 2.5
    const look = new THREE.Vector3(0, lerp(heroTop.y + 0.4, 0.9, pull), 0)
    const dist = lerp(closeDist, fullDist, pull) * zoom * (1 - 0.06 * inp.flare)
    let base: number
    if (dance && inp.songTime !== null) base = (dance.beatNow(inp.songTime) / 64) * Math.PI * 2
    else if (inp.violin?.beats.length && inp.songTime !== null) {
      base = (beatAt(inp.violin.beats, inp.songTime) / 64) * Math.PI * 2
    } else base = inp.t * 0.18
    const dt = lastT === null ? 0 : clamp(inp.t - lastT, 0, 0.1)
    lastT = inp.t

    // A wildflower opening: swing round to its side so nothing hides it, then carry on from there.
    let opening = -1
    rigs.forEach((r, k) => {
      if (r.plant.i < 0) return
      const g = inp.grows[r.plant.i + 1] ?? 0
      if (g > 0.3 && g < 0.97 && g > prevGrows[k] + 1e-5) opening = k
    })
    rigs.forEach((r, k) => (prevGrows[k] = r.plant.i < 0 ? inp.grows[0] : (inp.grows[r.plant.i + 1] ?? 0)))
    if (opening >= 0) {
      const r = rigs[opening].rest
      const want = Math.atan2(r.x, r.z)
      const diff = ((want - (base + orbitOffset)) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI
      orbitOffset += diff * Math.min(1, dt * 1.6)
    }
    const angle = base + orbitOffset
    const elev = lerp(0.65, 0.3, pull)

    // --- The bouquet moves as one with the song's flower: rocking side to side
    // (as seen from the camera), nodding, bobbing and twisting from the vase's base.
    const hp = dance && inp.songTime !== null ? dance.pose(inp.songTime, rigs[0].plant) : null
    const idle = Math.sin(inp.t * 0.6)
    const swayAmt = hp ? hp.stem.sway + hp.stem.lean * 0.6 : idle * 0.6
    const reach = lerp(0.35, 1, vaseK) // gentler while it's still one rose on a long lever
    const rock = clamp(swayAmt * 0.06, -0.15, 0.15) * reach
    const nod = clamp((hp ? hp.stem.lift : Math.sin(inp.t * 0.45) * 0.4) * 0.05, -0.08, 0.08) * reach
    const bob = (hp ? hp.head.lift : 0) * 0.15
    const turn = hp ? hp.head.twist * 0.22 + hp.head.sway * 0.05 : idle * 0.05
    const forward = new THREE.Vector3(-Math.sin(angle), 0, -Math.cos(angle))
    const right = new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle))
    rig.quaternion.setFromAxisAngle(forward, rock)
    rig.quaternion.multiply(qa.setFromAxisAngle(right, nod)).multiply(qb.setFromAxisAngle(Y_AXIS, turn))
    rig.position.y = VASE_BASE + bob
    rig.updateMatrixWorld(true)

    // --- The view moves with it: it leans toward the song's flower, rises and
    // falls with the bob, and tilts part of the way with the rock.
    const heroWorld = rigs[0] ? rigs[0].headPivot.getWorldPosition(new THREE.Vector3()) : look.clone()
    const follow = lerp(0.8, 0.3, pull)
    look.x += heroWorld.x * follow
    look.z += heroWorld.z * follow
    look.y = lerp(heroWorld.y + 0.4, 0.9 + bob * 0.6, pull)
    camera.position.set(
      look.x + Math.sin(angle) * Math.cos(elev) * dist,
      look.y + Math.sin(elev) * dist,
      look.z + Math.cos(angle) * Math.cos(elev) * dist,
    )
    camera.lookAt(look)
    camera.rotateZ(-rock * 0.5)
    camera.updateProjectionMatrix()
    const fog = scene.fog as THREE.Fog
    fog.near = dist - 1.5
    fog.far = dist + 10

    // --- Render small, read it back, turn pixels into characters.
    gl.setRenderTarget(target)
    gl.render(scene, camera)
    gl.readRenderTargetPixels(target, 0, 0, W, H, pixels)
    gl.setRenderTarget(null)

    const dpr = window.devicePixelRatio || 1
    const cw = inp.cellW * dpr
    const ch = inp.cellH * dpr
    const pw = Math.round(cols * cw)
    const ph = Math.round(rows * ch)
    if (display.width !== pw || display.height !== ph) {
      display.width = pw
      display.height = ph
      display.style.width = `${pw / dpr}px`
      display.style.height = `${ph / dpr}px`
      font = ''
    }
    if (!font) {
      const mono = getComputedStyle(display).getPropertyValue('--mono') || 'monospace'
      font = `${Math.round(ch)}px ${mono}`
    }
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, pw, ph)
    ctx.font = font
    ctx.textBaseline = 'top'
    const last = RAMP.length - 1
    for (let y = 0; y < rows; y++) {
      const py = (rows - 1 - y) * 2 // WebGL rows run bottom-up
      for (let x = 0; x < cols; x++) {
        let r = 0
        let g = 0
        let b = 0
        for (let dy = 0; dy < 2; dy++) {
          for (let dx = 0; dx < 2; dx++) {
            const i = ((py + dy) * W + x * 2 + dx) * 4
            r += pixels[i]
            g += pixels[i + 1]
            b += pixels[i + 2]
          }
        }
        r /= 4
        g /= 4
        b /= 4
        const v = Math.max(r, g, b) / 255
        if (v < 0.035) continue
        const c = RAMP[Math.min(last, Math.round(Math.pow(v, 0.65) * last))]
        if (c === ' ') continue
        // Colour: the surface's hue, a little more vivid, at a steady brightness
        // (the characters carry the shading).
        const grey = (r + g + b) / 3
        r = grey + (r - grey) * 1.35
        g = grey + (g - grey) * 1.35
        b = grey + (b - grey) * 1.35
        const k = (0.5 + 0.5 * v) / Math.max(1e-3, Math.max(r, g, b, 1) / 255)
        ctx.fillStyle = `rgb(${(clamp((r * k) / 255) * 255) | 0},${(clamp((g * k) / 255) * 255) | 0},${(clamp((b * k) / 255) * 255) | 0})`
        ctx.fillText(c, x * cw, y * ch)
      }
    }
  }

  return {
    render,
    /** zoom out (> 1) or in (< 1) from the current view */
    zoomBy(f: number) {
      zoom = clamp(zoom * f, 0.5, 2.5)
    },
  }
}

export type Bouquet3D = ReturnType<typeof makeBouquet3D>
