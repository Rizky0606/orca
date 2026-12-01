import type { Motion3dOpenMotionPreset } from './motion3d-openmotion-preset'
import type { Motion3dCameraMove, Motion3dVisual } from './motion3d-plan'

export type Motion3dTimedVisual = {
  visual: Motion3dVisual | null
  start: number
  duration: number
  cameraMove?: Motion3dCameraMove
}

export function buildMotion3dStage(
  shots: readonly Motion3dTimedVisual[],
  preset?: Motion3dOpenMotionPreset
): string {
  const { cameraSweepDegrees, motionSpeed } = preset ?? {}
  return `import * as THREE from './assets/vendor/three.module.min.js'

const canvas = document.getElementById('motion-stage')
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
renderer.setSize(canvas.width, canvas.height, false)
renderer.setClearColor(0, 0)
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 1.24

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(33, canvas.width / canvas.height, 0.1, 100)
const key = new THREE.DirectionalLight(0xffedce, 3)
key.position.set(4, 7, 6)
const rim = new THREE.DirectionalLight(0x63caff, 2.6)
rim.position.set(-5, 4, -4)
scene.add(key, rim, new THREE.HemisphereLight(0xd8f4ff, 0x54657e, 2))

function material(color, roughness = 0.38, metalness = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness })
}

const mint = material(0x62efbc)
const jade = material(0x168e87)
const navy = material(0x142640)
const pearl = material(0xdcebe8)
const silver = material(0xc0d0dd, 0.29, 0.76)
const amber = material(0xffa36a)
const stage = material(0x244058, 0.72)
const glow = new THREE.MeshStandardMaterial({ color: 0x50efc8, emissive: 0x50efc8, emissiveIntensity: 0.45 })
const dot = new THREE.SphereGeometry(0.065, 12, 9)

function group(parent, x = 0, y = 0, z = 0) {
  const object = new THREE.Group()
  object.position.set(x, y, z)
  parent.add(object)
  return object
}

function mesh(parent, geometry, surface, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, surface)
  object.position.set(x, y, z)
  parent.add(object)
  return object
}

function extrude(shape, depth, bevel) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel,
    bevelSegments: 2, steps: 1, curveSegments: 10
  })
  return geometry.translate(0, 0, -depth / 2)
}

function block(parent, width, height, depth, radius, surface, x = 0, y = 0, z = 0) {
  const left = -width / 2
  const right = width / 2
  const bottom = -height / 2
  const top = height / 2
  const shape = new THREE.Shape()
  shape.moveTo(left + radius, bottom)
  shape.lineTo(right - radius, bottom)
  shape.quadraticCurveTo(right, bottom, right, bottom + radius)
  shape.lineTo(right, top - radius)
  shape.quadraticCurveTo(right, top, right - radius, top)
  shape.lineTo(left + radius, top)
  shape.quadraticCurveTo(left, top, left, top - radius)
  shape.lineTo(left, bottom + radius)
  shape.quadraticCurveTo(left, bottom, left + radius, bottom)
  return mesh(parent, extrude(shape, depth, Math.min(radius * 0.29, 0.055)), surface, x, y, z)
}

function tube(parent, points, radius, surface) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)))
  return mesh(parent, new THREE.TubeGeometry(curve, 26, radius, 8, false), surface)
}

function coin(parent, radius, depth, surface, x, y, z) {
  const object = mesh(parent, new THREE.CylinderGeometry(radius, radius, depth, 32), surface, x, y, z)
  object.rotation.x = Math.PI / 2
  return object
}

function ring(parent, radius, width, surface, x = 0, y = 0, z = 0) {
  return mesh(parent, new THREE.TorusGeometry(radius, width, 8, 44), surface, x, y, z)
}

const platform = group(scene, 0, -1, 0)
mesh(platform, new THREE.CylinderGeometry(2.32, 2.45, 0.24, 56), navy, 0, -0.25, 0)
mesh(platform, new THREE.CylinderGeometry(2.28, 2.32, 0.16, 56), stage, 0, -0.08, 0)
ring(platform, 2.326, 0.012, jade, 0, -0.2, 0).rotation.x = Math.PI / 2

function plugVisual(model) {
  const outlet = group(model, -0.85, 0.73, -0.24)
  block(outlet, 1.45, 1.59, 0.24, 0.21, pearl)
  coin(outlet, 0.56, 0.11, stage, 0, 0.01, 0.16)
  coin(outlet, 0.47, 0.09, navy, 0, 0.01, 0.21)
  for (const x of [-0.207, 0.207]) coin(outlet, 0.072, 0.04, navy, x, 0.01, 0.27)
  for (const y of [-0.642, 0.642]) coin(outlet, 0.035, 0.035, silver, 0, y, 0.15)

  const plug = group(model)
  block(plug, 1.12, 1.02, 0.67, 0.25, jade)
  block(plug, 0.98, 0.86, 0.10, 0.20, mint, 0, 0, 0.35)
  for (const x of [-0.207, 0.207]) coin(plug, 0.065, 0.47, silver, x, 0.01, -0.52)
  for (const x of [-0.26, 0, 0.26]) block(plug, 0.075, 0.27, 0.047, 0.03, navy, x, 0, 0.424)
  tube(plug, [[0.48, -0.18, 0.05], [0.80, -0.23, 0.03], [1.04, -0.55, 0.31], [1.41, -0.62, 0.52]], 0.087, navy)
  const signal = ring(outlet, 0.88, 0.02, glow)

  return (progress, seconds) => {
    const release = THREE.MathUtils.smoothstep(progress, 0.28, 0.76)
    plug.position.set(-0.85 + release * 1.53, 0.74 + release * 0.19, 1.04 + release * 0.52)
    plug.rotation.set(-0.05 * release, 0.62 * release, -0.18 * release)
    signal.visible = release < 0.76
    signal.scale.setScalar(1 + 0.09 * Math.sin(seconds * 4))
  }
}

function tvVisual(model) {
  const tv = group(model, 0, 0.57, 0)
  block(tv, 3.54, 2.05, 0.54, 0.18, navy)
  block(tv, 3.32, 1.75, 0.09, 0.14, stage, 0, 0.04, 0.31)
  const indicator = coin(tv, 0.071, 0.055, glow, 1.39, -0.81, 0.341)
  for (const x of [-1.15, 1.15]) {
    block(tv, 0.28, 0.62, 0.33, 0.09, silver, x, -1.08, -0.02).rotation.z = Math.sign(x) * 0.32
  }
  const dial = group(tv, -0.03, 0.08, 0.38)
  ring(dial, 0.42, 0.037, mint)
  block(dial, 0.09, 0.39, 0.047, 0.03, mint, 0, 0.26, 0.05)
  const meters = Array.from({ length: 5 }, (_, i) => block(tv, 0.11, 0.26, 0.10, 0.02, jade, 0.72 + i * 0.13, -0.38, 0.4))

  return (progress, seconds) => {
    const power = 1 - THREE.MathUtils.smoothstep(progress, 0.64, 0.83)
    indicator.scale.setScalar(0.7 + power * (0.36 + 0.17 * Math.sin(seconds * 5)))
    indicator.material = power > 0.15 ? glow : navy
    dial.scale.setScalar(0.93 + 0.12 * Math.sin(seconds * 2.7) * power)
    dial.rotation.z = 0.3 * Math.sin(seconds * 0.75)
    meters.forEach((meter, i) => {
      const height = 0.15 + (0.8 + 0.65 * Math.sin(seconds * 4.2 + i)) * power
      meter.scale.y = height
      meter.position.y = -0.47 + height * 0.13
    })
  }
}

function ironVisual(model) {
  const iron = group(model, 0, -0.5, 0)
  const tip = new THREE.Shape()
  tip.moveTo(-1.62, -0.05)
  tip.bezierCurveTo(-0.72, -0.67, 0.83, -0.7, 1.44, -0.52)
  tip.quadraticCurveTo(1.61, 0, 1.44, 0.52)
  tip.bezierCurveTo(0.83, 0.7, -0.72, 0.67, -1.62, 0.05)
  tip.quadraticCurveTo(-1.68, 0, -1.62, -0.05)
  mesh(iron, extrude(tip, 0.16, 0.047), silver, 0, 0.10).rotation.x = -Math.PI / 2
  const body = mesh(iron, extrude(tip, 0.41, 0.11), jade, 0.05, 0.32)
  body.rotation.x = -Math.PI / 2
  body.scale.set(0.94, 0.86, 1)
  tube(iron, [[-0.91, 0.49, 0], [-0.56, 1.19, 0], [0.34, 1.36, 0], [1.18, 0.67, 0]], 0.17, navy)
  coin(iron, 0.09, 0.065, amber, 0.91, 0.5, 0.67)
  const sparks = Array.from({ length: 12 }, () => mesh(iron, dot, amber))

  return (progress, seconds) => {
    const heat = 1 - THREE.MathUtils.smoothstep(progress, 0.45, 0.85)
    iron.rotation.y = 0.16 * Math.sin(seconds * 0.8)
    sparks.forEach((spark, i) => {
      const phase = (seconds * 0.52 + i * 0.195) % 1
      spark.position.set(-1.10 + i % 4 * 0.71 + 0.16 * Math.sin(phase * 5 + i), 0.12 + phase * 1.13, 0.72 + Math.sin(i) * 0.13)
      spark.scale.setScalar(heat * (0.45 + 0.53 * Math.sin(phase * Math.PI)))
    })
  }
}

function fridgeVisual(model) {
  const fridge = group(model, -0.48, 0.43, 0)
  block(fridge, 1.86, 2.74, 1.18, 0.18, pearl)
  block(fridge, 1.76, 0.83, 0.16, 0.13, pearl, 0, 0.915, 0.621)
  block(fridge, 1.76, 1.66, 0.18, 0.13, pearl, 0, -0.416, 0.635)
  for (const [y, height] of [[0.94, 0.40], [-0.26, 0.56]]) {
    block(fridge, 0.095, height, 0.16, 0.037, jade, -0.63, y, 0.747)
  }
  for (const x of [-0.67, 0.67]) block(fridge, 0.28, 0.17, 0.52, 0.045, navy, x, -1.40, -0.07)
  const badge = group(model, 1.07, 0.81, 0.45)
  coin(badge, 0.49, 0.136, mint, 0, 0, 0)
  tube(badge, [[-0.22, -0.01, 0.12], [-0.063, -0.15, 0.12], [0.225, 0.18, 0.12]], 0.045, navy)
  const pulse = ring(badge, 0.62, 0.018, glow)

  return (progress, seconds) => {
    fridge.rotation.y = -0.15 + 0.31 * progress
    badge.position.y = 0.84 + 0.13 * Math.sin(seconds * 1.9)
    badge.rotation.y = 0.16 * Math.sin(seconds * 1.54)
    pulse.scale.setScalar(1 + 0.10 * Math.sin(seconds * 4))
  }
}

function orbitVisual(model) {
  const center = group(model, 0, 0.48, 0)
  const core = mesh(center, new THREE.IcosahedronGeometry(0.85, 1), mint)
  const paths = [-0.9, 0.2, 1.2].map((tilt, i) => {
    const plane = group(center)
    plane.rotation.set(tilt, i * 0.76, 0.24)
    const radius = 1.13 + i * 0.2
    ring(plane, radius, 0.024, silver)
    return { radius, satellite: mesh(plane, new THREE.SphereGeometry(0.13, 18, 12), i === 1 ? amber : glow) }
  })

  return (_progress, seconds) => {
    core.rotation.y = seconds * 0.52
    center.rotation.y = seconds * 0.23
    paths.forEach(({ radius, satellite }, i) => {
      const angle = seconds * (1.32 - i * 0.2) + i * 2.05
      satellite.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
    })
  }
}

function barsVisual(model) {
  const columns = [0.6, 1.12, 1.63, 2.45].map((height, i) => ({
    height,
    bar: block(model, 0.46, 1, 0.56, 0.075, i === 3 ? amber : i % 2 ? mint : jade, i * 0.72 - 1.08)
  }))

  return (progress, seconds) => {
    columns.forEach(({ bar, height }, i) => {
      const rise = THREE.MathUtils.smoothstep(progress, i * 0.1, 0.38 + i * 0.1)
      const scale = (0.12 + rise * 0.88) * height + 0.035 * Math.sin(seconds * 4 + i)
      bar.scale.y = scale
      bar.position.y = scale / 2 - 0.93
    })
  }
}

function layersVisual(model) {
  const plates = [jade, pearl, mint, amber].map((surface, i) => {
    const plate = block(model, 2.72 - i * 0.2, 1.66 - i * 0.12, 0.16, 0.2, surface)
    plate.rotation.x = -Math.PI / 2
    return plate
  })

  return (progress, seconds) => {
    const spacing = 0.25 + 0.57 * Math.sin(progress * Math.PI)
    plates.forEach((plate, i) => {
      plate.position.set(0.12 * i * Math.sin(seconds * 1.3), -0.72 + spacing * i, 0)
      plate.rotation.z = Math.sin(seconds * 0.92 + i * 0.4) * i * 0.15
    })
  }
}

const visuals = {
  plug: { build: plugVisual, angles: [0.63, 0.24], target: 0.29 },
  tv: { build: tvVisual, angles: [0.45, -0.23], target: 0.34 },
  iron: { build: ironVisual, angles: [-0.52, 0.43], target: 0.08 },
  fridge: { build: fridgeVisual, angles: [0.43, -0.28], target: 0.4 },
  orbit: { build: orbitVisual, angles: [-0.37, 0.48], target: 0.3 },
  bars: { build: barsVisual, angles: [0.56, 0.13], target: 0.24 },
  layers: { build: layersVisual, angles: [-0.49, 0.46], target: 0.34 }
}

const { cameraSweepDegrees, motionSpeed = 1 } = ${JSON.stringify({ cameraSweepDegrees, motionSpeed })}
const views = new Map()
const shots = ${JSON.stringify(shots)}.map(({ visual: visualId, start, duration, cameraMove }) => {
  if (visualId === null) return { start, duration, view: null }
  if (!views.has(visualId)) {
    const visual = visuals[visualId]
    const model = group(scene)
    views.set(visualId, { ...visual, model, update: visual.build(model) })
  }
  return { start, duration, cameraMove, view: views.get(visualId) }
})

let lastTimestamp = -1
export function renderAt(timestamp) {
  if (Math.abs(lastTimestamp - timestamp) < 0.00001) return
  lastTimestamp = timestamp
  const shot = shots.findLast(({ start }) => timestamp >= start) ?? shots[0]
  const active = shot.view
  canvas.style.visibility = active ? 'visible' : 'hidden'
  if (!active) return
  const seconds = THREE.MathUtils.clamp(timestamp - shot.start, 0, shot.duration)
  const progress = (seconds / shot.duration) ** (1 / motionSpeed)
  for (const view of views.values()) view.model.visible = view === active
  active.update(progress, seconds * motionSpeed)
  const [from, to] = active.angles
  const cameraProgress = !shot.cameraMove || shot.cameraMove === 'orbit' ? progress : 0.5
  const angle = cameraSweepDegrees === undefined
    ? THREE.MathUtils.lerp(from, to, cameraProgress)
    : (from + to) / 2 + Math.sign(to - from) * THREE.MathUtils.degToRad(cameraSweepDegrees) * (cameraProgress - 0.5)
  const arc = shot.cameraMove === 'hold' ? 0 : Math.sin(progress * Math.PI)
  const dolly = shot.cameraMove === 'push-in' ? 0.7 * (1 - progress) : -0.3 * arc
  const radius = Math.max(7.9, 7.9 * canvas.height / canvas.width) + dolly
  camera.position.set(radius * Math.sin(angle), 3.1 + 0.24 * arc, radius * Math.cos(angle))
  camera.lookAt(0, active.target, 0)
  renderer.render(scene, camera)
}

window.addEventListener('hf-seek', ({ detail }) => renderAt(detail.time))
renderAt(window.__hfThreeTime ?? 0)
`
}
