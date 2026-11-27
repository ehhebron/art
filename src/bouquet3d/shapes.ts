import * as THREE from 'three'
import { clamp, lerp } from '../ascii'

/**
 * 3D shapes for the bouquet: petals, flower heads of each kind, leaves, the vase.
 *
 * Every head is built at a unit size around its own origin, facing up its
 * local +Y axis (the way the stem points). Petals hang from hinges so a head
 * can open and close by turning them: `Head.pose(bud, bloom, open, twist)`.
 */

export type Head = {
  group: THREE.Group
  /** how far it has opened (bud 0..1, bloom 0..1), extra opening from the dance, spin */
  pose(bud: number, bloom: number, open: number, twist: number): void
  /** materials whose glow follows the dance */
  materials: THREE.MeshLambertMaterial[]
}


/**
 * A petal: a curved blade along +Y, cupped across its width (edges toward +Z,
 * which faces the flower's middle once placed), with its tip able to curl back.
 * `shape` gives the half-width along its length (u 0..1).
 */
export function petalGeometry(o: {
  length: number
  width: number
  cup: number
  curl: number
  shape?: (u: number) => number
  segU?: number
  segV?: number
}) {
  const segU = o.segU ?? 10
  const segV = o.segV ?? 6
  const shape = o.shape ?? ((u: number) => Math.sin(Math.PI * Math.pow(u, 0.75)))
  const pos: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= segU; i++) {
    const u = i / segU
    const w = o.width * shape(u)
    for (let j = 0; j <= segV; j++) {
      const v = (j / segV) * 2 - 1
      const x = v * w
      // Cupped across (edges forward), bowed along, and the tip curling backwards.
      const z = o.cup * v * v * w * 0.7 + o.cup * Math.sin(Math.PI * u) * o.length * 0.12 - o.curl * u ** 3 * o.length
      pos.push(x, u * o.length, z)
    }
  }
  for (let i = 0; i < segU; i++) {
    for (let j = 0; j < segV; j++) {
      const a = i * (segV + 1) + j
      const b = a + segV + 1
      idx.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

export const lambert = (color: THREE.ColorRepresentation) =>
  new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })

/** A petal hung on a hinge: the hinge turns around the head (yaw) and tips outward (tilt). */
type Hinged = { yaw: THREE.Group; tilt: THREE.Group; closed: number; opened: number }

function hingedPetal(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, radius: number, angle: number) {
  const yaw = new THREE.Group()
  yaw.rotation.y = angle
  const tilt = new THREE.Group()
  tilt.position.z = -radius // sits out from the middle; +Z of the petal faces back in
  const mesh = new THREE.Mesh(geo, mat)
  tilt.add(mesh)
  yaw.add(tilt)
  parent.add(yaw)
  return { yaw, tilt }
}

/** The song's own flower: a rose, rings of cupped petals spiralling out from a tight centre. */
export function makeRose(color: THREE.Color, inner: THREE.Color): Head {
  const group = new THREE.Group()
  const spin = new THREE.Group()
  group.add(spin)
  const petals: Hinged[] = []
  const rings = 6
  const materials: THREE.MeshLambertMaterial[] = []
  for (let r = 0; r < rings; r++) {
    const k = r / (rings - 1) // 0 inner … 1 outer
    const mat = lambert(new THREE.Color().lerpColors(inner, color, Math.pow(k, 0.7)))
    materials.push(mat)
    const n = 4 + r * 2
    const geo = petalGeometry({
      length: lerp(0.3, 0.72, k),
      width: lerp(0.26, 0.5, k),
      cup: lerp(1.5, 0.95, k),
      curl: lerp(0, 0.3, k * k),
      // Rose petals are broad from the base and blunt at the tip.
      shape: (u) => 0.45 + 0.55 * Math.sin(Math.PI * Math.pow(u, 0.6)),
    })
    for (let i = 0; i < n; i++) {
      const angle = (i / n) * Math.PI * 2 + r * 2.39996 // golden-angle offset per ring
      const h = hingedPetal(spin, geo, mat, lerp(0.02, 0.1, k), angle)
      // Inner petals stay wrapped round the heart; outer ones open into a cup.
      petals.push({ ...h, closed: lerp(0.05, 0.2, k), opened: lerp(0.3, 1.1, Math.pow(k, 1.2)) })
    }
  }
  // A tight heart of petals in the middle, so it never looks hollow.
  const heartMat = lambert(inner)
  materials.push(heartMat)
  const heart = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), heartMat)
  heart.scale.set(1, 1.3, 1)
  heart.position.y = 0.16
  spin.add(heart)
  // Green sepals under the head.
  const sepalMat = lambert(0x3f8f45)
  const sepalGeo = petalGeometry({ length: 0.45, width: 0.09, cup: 0.4, curl: 0.4 })
  const sepals: THREE.Group[] = []
  for (let i = 0; i < 5; i++) {
    const h = hingedPetal(group, sepalGeo, sepalMat, 0.08, (i / 5) * Math.PI * 2)
    sepals.push(h.tilt)
  }
  return {
    group,
    materials,
    pose(bud, bloom, open, twist) {
      const s = 0.25 + 0.75 * bud * (0.55 + 0.45 * bloom)
      group.scale.setScalar(Math.max(0.001, s))
      spin.rotation.y = twist
      for (const p of petals) {
        const target = lerp(p.closed, p.opened, bloom) * (1 + 0.45 * open)
        p.tilt.rotation.x = -clamp(target, 0.02, 1.7)
      }
      for (const t of sepals) t.rotation.x = -lerp(0.3, 1.9, bloom)
    },
  }
}

/** Radial flowers: one ring of petals round a centre (poppy, cosmos, starflower, susan, cornflower, buttercup). */
export function makeRadial(
  kind: 'poppy' | 'cosmos' | 'starflower' | 'susan' | 'cornflower' | 'buttercup',
  petalsN: number,
  color: THREE.Color,
  center: THREE.Color,
): Head {
  const group = new THREE.Group()
  const spin = new THREE.Group()
  group.add(spin)
  const look = {
    poppy: { length: 0.6, width: 0.42, cup: 1.1, curl: 0, open: 0.85, shape: (u: number) => Math.sin(Math.PI * Math.pow(u, 0.55)) },
    cosmos: { length: 0.75, width: 0.2, cup: 0.25, curl: 0.05, open: 1.45, shape: (u: number) => Math.min(1, u * 3) * (u > 0.92 ? 0.6 : 1) },
    starflower: { length: 0.6, width: 0.16, cup: 0.2, curl: 0, open: 1.5, shape: (u: number) => Math.sin(Math.PI * u) * (1 - u * 0.6) },
    susan: { length: 0.8, width: 0.11, cup: 0.3, curl: 0.25, open: 1.75, shape: (u: number) => Math.min(1, u * 4) * (1 - u * 0.3) },
    cornflower: { length: 0.5, width: 0.14, cup: 0.5, curl: 0.1, open: 1.1, shape: (u: number) => u * (0.8 + 0.2 * Math.sin(u * 30)) },
    buttercup: { length: 0.42, width: 0.3, cup: 1.5, curl: 0, open: 0.75, shape: (u: number) => Math.sin(Math.PI * Math.pow(u, 0.6)) },
  }[kind]
  const mat = lambert(color)
  const geo = petalGeometry({ ...look, segU: 8, segV: 5 })
  const petals: THREE.Group[] = []
  for (let i = 0; i < petalsN; i++) petals.push(hingedPetal(spin, geo, mat, 0.08, (i / petalsN) * Math.PI * 2).tilt)
  const centerMat = lambert(center)
  const disc = new THREE.Mesh(new THREE.SphereGeometry(kind === 'susan' ? 0.17 : 0.12, 12, 8), centerMat)
  disc.scale.y = kind === 'susan' ? 0.9 : 0.5
  disc.position.y = 0.04
  spin.add(disc)
  return {
    group,
    materials: [mat],
    pose(bud, bloom, open, twist) {
      group.scale.setScalar(Math.max(0.001, 0.25 + 0.75 * bud * (0.6 + 0.4 * bloom)))
      spin.rotation.y = twist
      disc.visible = bloom > 0.25
      const a = lerp(0.12, look.open, bloom) * (1 + 0.4 * open)
      for (const p of petals) p.rotation.x = -clamp(a, 0.05, 1.9)
    },
  }
}

/** Little florets scattered over a shape, as one instanced mesh. */
function florets(
  points: THREE.Vector3[],
  size: number,
  mat: THREE.Material,
  geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 0),
) {
  const mesh = new THREE.InstancedMesh(geo, mat, points.length)
  const m = new THREE.Matrix4()
  points.forEach((p, i) => {
    m.makeScale(size, size, size).setPosition(p)
    mesh.setMatrixAt(i, m)
  })
  return mesh
}

/** A closed bud (for the non-radial kinds before they open). */
function budMesh(color: THREE.Color) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 8), lambert(color))
  m.scale.set(1, 1.6, 1)
  m.position.y = 0.14
  return m
}

/** Lavender and lupine: a tapering spike of florets. */
export function makeSpike(color: THREE.Color, lupine: boolean): Head {
  const group = new THREE.Group()
  const spin = new THREE.Group()
  group.add(spin)
  const mat = lambert(color)
  const pts: THREE.Vector3[] = []
  const rows = lupine ? 14 : 18
  for (let i = 0; i < rows; i++) {
    const u = i / (rows - 1)
    const r = (lupine ? 0.2 : 0.11) * (1 - 0.7 * u)
    const n = lupine ? 6 : 4
    for (let j = 0; j < n; j++) {
      const a = (j / n) * Math.PI * 2 + i * 0.7
      pts.push(new THREE.Vector3(Math.cos(a) * r, u * (lupine ? 1.1 : 1.3), Math.sin(a) * r))
    }
  }
  const spike = florets(pts, lupine ? 0.085 : 0.06, mat, lupine ? new THREE.ConeGeometry(1, 1.6, 5) : undefined)
  spin.add(spike)
  const bud = budMesh(color)
  group.add(bud)
  return {
    group,
    materials: [mat],
    pose(b, bloom, _open, twist) {
      bud.visible = bloom < 0.15
      spike.visible = bloom >= 0.15
      group.scale.setScalar(Math.max(0.001, 0.3 + 0.7 * b))
      spike.scale.set(1, 0.5 + 0.5 * bloom, 1)
      spin.rotation.y = twist
    },
  }
}

/** Bluebells: an arching stalk with flared bells hanging from it. */
export function makeBluebell(color: THREE.Color): Head {
  const group = new THREE.Group()
  const mat = lambert(color)
  const stalkMat = lambert(0x3f8f45)
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.15, 0.35, 0),
    new THREE.Vector3(0.5, 0.45, 0),
    new THREE.Vector3(0.8, 0.25, 0),
  ])
  group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.025, 5), stalkMat))
  const bellGeo = new THREE.LatheGeometry(
    [0, 0.05, 0.09, 0.12, 0.16, 0.2].map((y, i) => new THREE.Vector2([0.02, 0.07, 0.09, 0.1, 0.13, 0.18][i], -y)),
    10,
  )
  const bells: THREE.Group[] = []
  for (let i = 0; i < 4; i++) {
    const p = curve.getPoint(0.35 + i * 0.2)
    const hang = new THREE.Group()
    hang.position.copy(p)
    const bell = new THREE.Mesh(bellGeo, mat)
    bell.position.y = -0.04
    hang.add(bell)
    group.add(hang)
    bells.push(hang)
  }
  return {
    group,
    materials: [mat],
    pose(bud, bloom, open, twist) {
      group.scale.setScalar(Math.max(0.001, 0.3 + 0.7 * bud))
      bells.forEach((b, i) => {
        b.scale.setScalar(0.3 + 0.7 * bloom)
        // `twist` carries the bells' swing here.
        b.rotation.z = Math.sin(twist * 2 + i * 0.6) * 0.15 + open * 0.3
      })
    },
  }
}

/** A dandelion clock: a ball of seeds on fine spokes. */
export function makeDandelion(color: THREE.Color): Head {
  const group = new THREE.Group()
  const spin = new THREE.Group()
  group.add(spin)
  const mat = lambert(color)
  const pts: THREE.Vector3[] = []
  const n = 90
  for (let i = 0; i < n; i++) {
    // Even spread over a sphere (Fibonacci lattice).
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(1 - y * y)
    const a = i * 2.39996
    pts.push(new THREE.Vector3(Math.cos(a) * r * 0.45, y * 0.45 + 0.45, Math.sin(a) * r * 0.45))
  }
  const seeds = florets(pts, 0.035, mat)
  spin.add(seeds)
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), lambert(0xc8b98a))
  core.position.y = 0.45
  spin.add(core)
  const bud = budMesh(new THREE.Color(0x6aa860))
  group.add(bud)
  return {
    group,
    materials: [mat],
    pose(b, bloom, open, twist) {
      bud.visible = bloom < 0.15
      seeds.visible = core.visible = bloom >= 0.15
      group.scale.setScalar(Math.max(0.001, 0.3 + 0.7 * b))
      seeds.scale.setScalar(0.6 + 0.4 * bloom + 0.15 * open)
      spin.rotation.y = twist * 0.5
    },
  }
}

/** Clover: a round head of tiny florets pointing outward. */
export function makeClover(color: THREE.Color): Head {
  const group = new THREE.Group()
  const mat = lambert(color)
  const pts: THREE.Vector3[] = []
  for (let i = 0; i < 40; i++) {
    const y = 1 - (2 * (i + 0.5)) / 40
    const r = Math.sqrt(1 - y * y)
    const a = i * 2.39996
    pts.push(new THREE.Vector3(Math.cos(a) * r * 0.22, y * 0.24 + 0.24, Math.sin(a) * r * 0.22))
  }
  const ball = florets(pts, 0.07, mat)
  group.add(ball)
  return {
    group,
    materials: [mat],
    pose(bud, bloom, open, twist) {
      group.scale.setScalar(Math.max(0.001, 0.3 + 0.7 * bud * (0.6 + 0.4 * bloom) + 0.1 * open))
      group.rotation.y = twist
    },
  }
}

/** Queen Anne's lace: a flat, airy umbrella of tiny white florets that turns like a parasol. */
export function makeLace(color: THREE.Color): Head {
  const group = new THREE.Group()
  const spin = new THREE.Group()
  group.add(spin)
  const mat = lambert(color)
  const rayMat = lambert(0x5a9a55)
  const pts: THREE.Vector3[] = []
  const umbels = 9
  for (let u = 0; u < umbels; u++) {
    const a = (u / umbels) * Math.PI * 2
    const R = 0.42
    const cx = Math.cos(a) * R
    const cz = Math.sin(a) * R
    // A ray from the middle out to each little umbel.
    const ray = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.48, 3), rayMat)
    ray.position.set(cx / 2, 0.15, cz / 2)
    ray.lookAt(new THREE.Vector3(cx, 0.3, cz))
    ray.rotateX(Math.PI / 2)
    spin.add(ray)
    for (let k = 0; k < 10; k++) {
      const b = k * 2.39996
      const r = 0.1 * Math.sqrt(k / 10)
      pts.push(new THREE.Vector3(cx + Math.cos(b) * r, 0.3 + 0.02 * Math.cos(r * 20), cz + Math.sin(b) * r))
    }
  }
  const flowers = florets(pts, 0.028, mat)
  spin.add(flowers)
  return {
    group,
    materials: [mat],
    pose(bud, bloom, _open, twist) {
      group.scale.setScalar(Math.max(0.001, 0.3 + 0.7 * bud))
      spin.scale.set(0.4 + 0.6 * bloom, 1, 0.4 + 0.6 * bloom)
      spin.rotation.y = twist
    },
  }
}

/** A leaf: a long blade, folded slightly down its middle and drooping at the tip. */
export function leafGeometry(length: number) {
  return petalGeometry({
    length,
    width: length * 0.22,
    cup: -0.6,
    curl: -0.25,
    shape: (u) => Math.sin(Math.PI * Math.pow(u, 0.8)),
  })
}

/**
 * The vase: a profile spun round, with a rounded belly, a narrow neck and a
 * flared lip. It's painted (cream stripes round the belly, a wavy gold band at
 * the neck, a lilac flower on one side and a coral one on the other) so you
 * can see it turn.
 */
/** The vase's outline as [radius, height] corners, from the middle of the base up to the inside of the lip. */
const VASE_OUTLINE = [
  [0.0, -3.2],
  [0.7, -3.2],
  [0.78, -3.1],
  [1.05, -2.6],
  [1.15, -2.1],
  [1.0, -1.5],
  [0.6, -0.9],
  [0.42, -0.5],
  [0.44, -0.2],
  [0.6, 0.0],
  [0.56, 0.03],
  [0.4, -0.15],
]

export function makeVase(color: THREE.Color) {
  const corners = VASE_OUTLINE.map(([x, y]) => new THREE.Vector2(x, y))
  // More rows up the profile, so the painting has room.
  const profile: THREE.Vector2[] = []
  for (let i = 0; i < corners.length - 1; i++) {
    for (let k = 0; k < 6; k++) profile.push(corners[i].clone().lerp(corners[i + 1], k / 6))
  }
  profile.push(corners[corners.length - 1])
  const geo = new THREE.LatheGeometry(profile, 72)

  // Colours that differ in hue, not just lightness (each character's colour is
  // shown at an even brightness, so lighter-or-darker alone wouldn't show).
  const cream = new THREE.Color().setHSL(0.11, 0.55, 0.8)
  const gold = new THREE.Color().setHSL(0.12, 0.9, 0.55)
  const lilac = new THREE.Color().setHSL(0.8, 0.65, 0.7)
  const coral = new THREE.Color().setHSL(0.02, 0.75, 0.65)
  const pos = geo.attributes.position
  const colors = new Float32Array(pos.count * 3)
  const c = new THREE.Color()
  /** a painted five-petal flower centred at (u0, y0) on the vase's surface */
  const motif = (u: number, y: number, u0: number, y0: number) => {
    let du = u - u0
    du -= Math.round(du) // wrap round the vase
    const dx = du * Math.PI * 2 * 1.1
    const dy = y - y0
    const r = Math.hypot(dx, dy)
    if (r < 0.15) return 2
    return r < 0.5 * (0.5 + 0.5 * Math.abs(Math.cos(Math.atan2(dy, dx) * 2.5))) ? 1 : 0
  }
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const u = (Math.atan2(z, x) + Math.PI) / (Math.PI * 2) // 0..1 round the vase
    c.copy(color)
    // Cream stripes round the belly.
    if (y > -3.0 && y < -1.3 && Math.floor(u * 12) % 2 === 0) c.copy(cream)
    // A wavy gold band at the neck.
    if (Math.abs(y + 0.85 + 0.07 * Math.sin(u * Math.PI * 2 * 9)) < 0.11) c.copy(gold)
    // Painted flowers on either side: lilac on one, coral on the other.
    const m1 = motif(u, y, 0.25, -2.15)
    const m2 = motif(u, y, 0.75, -2.15)
    if (m1 === 2 || m2 === 2) c.copy(gold)
    else if (m1) c.copy(lilac)
    else if (m2) c.copy(coral)
    colors.set([c.r, c.g, c.b], i * 3)
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mat = new THREE.MeshPhongMaterial({
    color: 0xffffff,
    vertexColors: true,
    shininess: 30,
    specular: 0x333333,
    side: THREE.DoubleSide,
  })
  return new THREE.Mesh(geo, mat)
}

/** Radius of the vase at height y (for vines winding round it). */
export function vaseRadius(y: number) {
  // The outer wall only: from the base's rim up to the top of the lip.
  const p = VASE_OUTLINE.slice(1, 10)
  for (let i = 1; i < p.length; i++) {
    const [r0, y0] = p[i - 1]
    const [r1, y1] = p[i]
    if (y <= y1) return lerp(r0, r1, (y - y0) / (y1 - y0))
  }
  return p[p.length - 1][0]
}
