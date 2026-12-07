// Embedded inside stage.js where THREE and canvas are in scope.
export const CINEMA_KIT_SOURCE = `
function createStudioEnvironment(renderer) {
  if (!renderer || typeof THREE.PMREMGenerator !== 'function') return null
  let pmrem
  const disposables = []
  try {
    pmrem = new THREE.PMREMGenerator(renderer)
    if (typeof pmrem.compileEquirectangularShader === 'function') {
      pmrem.compileEquirectangularShader()
    }
    const envScene = new THREE.Scene()
    envScene.background = new THREE.Color(0x0c1528)
    const panels = [
      { pos: [6, 8, 6], rot: [-0.6, 0.7, 0], size: [8, 6], color: 0xfff3e0, mult: 2.2 },
      { pos: [-7, 5, -5], rot: [0.4, -2.2, 0], size: [8, 5], color: 0x60b8ff, mult: 1.8 },
      { pos: [0, 10, 0], rot: [Math.PI / 2, 0, 0], size: [10, 10], color: 0xdbeafe, mult: 1.35 },
      { pos: [0, -6, 0], rot: [-Math.PI / 2, 0, 0], size: [14, 14], color: 0x162442, mult: 0.7 }
    ]
    for (const p of panels) {
      const col = new THREE.Color(p.color).multiplyScalar(p.mult)
      const geo = new THREE.PlaneGeometry(p.size[0], p.size[1])
      const mat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
      disposables.push(geo, mat)
      const mesh = new THREE.Mesh(geo, mat)
      mesh.position.set(...p.pos)
      mesh.rotation.set(...p.rot)
      envScene.add(mesh)
    }
    const rt = pmrem.fromScene(envScene, 0.04)
    return rt?.texture ?? null
  } catch {
    return null
  } finally {
    for (const item of disposables) item.dispose()
    if (pmrem && typeof pmrem.dispose === 'function') pmrem.dispose()
  }
}

function createCinemaKit() {
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
  const lerp = (a, b, t) => a + (b - a) * t
  const fract = (x) => x - Math.floor(x)
  const smooth = (a, b, x) => {
    const p = clamp((x - a) / Math.max(1e-6, b - a), 0, 1)
    return p * p * (3 - 2 * p)
  }
  const easeInOut = (t) => {
    const c = clamp(t, 0, 1)
    return c * c * (3 - 2 * c)
  }
  const rand = (seed) => {
    const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
    return s - Math.floor(s)
  }

  function mat(color, opts = {}) {
    const preset = opts.preset
    const base =
      preset === 'glass'
        ? { roughness: 0.08, metalness: 0.06, transparent: true, opacity: opts.opacity ?? 0.38, depthWrite: false }
        : preset === 'rubber'
          ? { roughness: 0.86, metalness: 0.02 }
          : preset === 'metal'
            ? { roughness: 0.24, metalness: 0.86 }
            : preset === 'matte'
              ? { roughness: 0.88, metalness: 0 }
              : preset === 'emissive'
                ? { roughness: 0.3, metalness: 0.05, emissive: opts.emissive ?? color, emissiveIntensity: opts.emissiveIntensity ?? 1.5 }
                : {}
    return new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? base.roughness ?? 0.48,
      metalness: opts.metalness ?? base.metalness ?? 0.08,
      envMapIntensity: opts.envMapIntensity ?? (preset === 'metal' ? 1.35 : 0.9),
      ...base,
      ...(opts.emissive !== undefined ? { emissive: opts.emissive } : {}),
      ...(opts.emissiveIntensity !== undefined ? { emissiveIntensity: opts.emissiveIntensity } : {}),
      ...(opts.opacity !== undefined && opts.opacity < 1 ? { transparent: true, opacity: opts.opacity } : {}),
      ...(opts.map ? { map: opts.map } : {}),
      ...(opts.side !== undefined ? { side: opts.side } : {})
    })
  }

  function emitter(color, intensity = 1.4) {
    return new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: intensity,
      roughness: 0.32,
      metalness: 0.05
    })
  }

  function shadowMesh(geo, material) {
    const m = new THREE.Mesh(geo, material)
    const isGlass = Boolean(material && material.transparent && material.opacity < 0.8)
    m.castShadow = !isGlass
    m.receiveShadow = !isGlass
    return m
  }

  function roundedBlock(w, h, d, radiusRatio, material) {
    const geo = roundedBoxGeometry(w, h, d, radiusRatio ?? 0.14)
    return shadowMesh(geo, material ?? mat('#cbd5e1'))
  }

  function tube(points, radius, material, opts = {}) {
    const vecs = points.map((p) => (Array.isArray(p) ? new THREE.Vector3(p[0], p[1], p[2]) : p))
    const curve = new THREE.CatmullRomCurve3(vecs, Boolean(opts.closed))
    const geo = new THREE.TubeGeometry(curve, opts.tubularSegments ?? 32, radius ?? 0.05, opts.radialSegments ?? 12, Boolean(opts.closed))
    return shadowMesh(geo, material ?? mat('#94a3b8', { preset: 'metal' }))
  }

  function extrude(shapeOrPoints, depth, bevel, material) {
    let shape = shapeOrPoints
    if (Array.isArray(shapeOrPoints)) {
      shape = new THREE.Shape()
      shapeOrPoints.forEach(([px, py], i) => (i === 0 ? shape.moveTo(px, py) : shape.lineTo(px, py)))
      shape.closePath()
    }
    const b = typeof bevel === 'number' ? bevel : bevel ? Math.min(depth * 0.15, 0.04) : 0
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: depth ?? 0.2,
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 2,
      curveSegments: 14
    })
    geo.translate(0, 0, -(depth ?? 0.2) / 2)
    return shadowMesh(geo, material ?? mat('#cbd5e1'))
  }

  function lathe(profile, material, segments = 32) {
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y))
    const geo = new THREE.LatheGeometry(pts, segments)
    return shadowMesh(geo, material ?? mat('#cbd5e1'))
  }

  function coin(radius, length, material, segments = 32) {
    const geo = new THREE.CylinderGeometry(radius, radius, length, segments)
    geo.rotateX(Math.PI / 2)
    return shadowMesh(geo, material ?? mat('#cbd5e1', { preset: 'metal' }))
  }

  function ring(outerRadius, tubeRadius, material, radialSegments = 16, tubularSegments = 40) {
    const tr = Math.min(outerRadius * 0.45, Math.max(0.005, tubeRadius ?? outerRadius * 0.16))
    const major = Math.max(0.01, outerRadius - tr)
    const geo = new THREE.TorusGeometry(major, tr, radialSegments, tubularSegments)
    return shadowMesh(geo, material ?? mat('#334155', { preset: 'rubber' }))
  }

  function canvasTexture(width, height, drawFn) {
    const w = clamp(Math.round(width || 256), 32, 1024)
    const h = clamp(Math.round(height || 256), 32, 1024)
    const off = document.createElement('canvas')
    off.width = w
    off.height = h
    const ctx2d = off.getContext('2d')
    if (ctx2d && typeof drawFn === 'function') {
      drawFn(ctx2d, w, h)
    }
    const tex = new THREE.CanvasTexture(off)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.needsUpdate = true
    return tex
  }

  function particles(points, opts = {}) {
    const stream = {
      points,
      count: clamp(Math.round(opts.count ?? 24), 1, 120),
      color: opts.color ?? '#38bdf8',
      secondaryColor: opts.secondaryColor,
      speed: opts.speed ?? 0.9,
      radius: opts.radius ?? 0.035,
      spread: opts.spread ?? 0.08,
      opacity: opts.opacity ?? 0.85,
      shape: opts.shape ?? 'sphere',
      startAt: opts.startAt ?? 0,
      endAt: opts.endAt ?? 1
    }
    const holder = new THREE.Group()
    const updaters = buildFlowStreams([stream], holder)
    return {
      mesh: holder,
      update: (progress) => { for (const u of updaters) u(progress) }
    }
  }

  function groundObject(obj, groundY = 0) {
    obj.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(obj)
    if (!box.isEmpty() && Number.isFinite(box.min.y)) {
      obj.position.y += groundY - box.min.y
      obj.updateMatrixWorld(true)
    }
    return obj
  }

  function fitPortrait(obj, opts = {}) {
    const maxWidth = opts.maxWidth ?? 2.15
    const maxHeight = opts.maxHeight ?? 2.6
    const groundY = opts.groundY ?? 0
    obj.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(obj)
    if (box.isEmpty()) return obj
    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)
    const scaleX = size.x > maxWidth ? maxWidth / size.x : 1
    const scaleY = size.y > maxHeight ? maxHeight / size.y : 1
    const s = Math.min(scaleX, scaleY)
    if (s < 1 && Number.isFinite(s) && s > 0.01) {
      obj.scale.multiplyScalar(s)
    }
    obj.updateMatrixWorld(true)
    const fitted = new THREE.Box3().setFromObject(obj)
    fitted.getCenter(center)
    if (opts.centerX !== false) obj.position.x -= center.x
    if (opts.centerZ !== false) obj.position.z -= center.z
    obj.position.y += groundY - fitted.min.y
    obj.updateMatrixWorld(true)
    return obj
  }

  function orbitCamera(camera, opts, progress = 0) {
    const t = easeInOut(progress)
    const targetArr = opts?.target ?? [0, 0.75, 0]
    const az = opts?.azimuth ?? [0.55, -0.25]
    const theta = Array.isArray(az) ? lerp(az[0], az[1], t) : az
    const baseRadius = opts?.radius ?? 6.8
    const dolly = opts?.dolly ?? 0.35
    const r = baseRadius - dolly * Math.sin(t * Math.PI)
    const elev = opts?.elevation ?? 2.2
    const elevDrift = (opts?.elevationDrift ?? 0.25) * Math.sin(t * Math.PI)
    if (opts?.fov && camera.isPerspectiveCamera && camera.fov !== opts.fov) {
      camera.fov = opts.fov
      camera.updateProjectionMatrix()
    }
    camera.position.set(
      targetArr[0] + r * Math.sin(theta),
      elev + elevDrift,
      targetArr[2] + r * Math.cos(theta)
    )
    camera.lookAt(targetArr[0], targetArr[1], targetArr[2])
  }

  return Object.freeze({
    clamp, lerp, fract, smooth, easeInOut, rand,
    mat, emitter, roundedBlock, tube, extrude, lathe, coin, ring,
    canvasTexture, particles, groundObject, fitPortrait, orbitCamera
  })
}
`
