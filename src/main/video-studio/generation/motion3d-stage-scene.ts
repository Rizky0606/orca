import { LIGHTING_PRESET_CONFIGS } from './motion3d-visual-style'

// Included in the standalone stage module; Three.js is supplied by the project runtime.
export const STAGE_SCENE_SOURCE = `
const baseMeshes = new WeakMap()
const normalMatrix = new THREE.Matrix3()
const zero = [0, 0, 0]
const one = [1, 1, 1]
const lightingPresets = ${JSON.stringify(LIGHTING_PRESET_CONFIGS)}
let keyLight
let rimLight
let ambientLight
let ground
let toonGradientMap

function getToonGradient() {
  if (!toonGradientMap) {
    const bands = new Uint8Array([92, 178, 255])
    toonGradientMap = new THREE.DataTexture(bands, 3, 1, THREE.RedFormat)
    toonGradientMap.minFilter = THREE.NearestFilter
    toonGradientMap.magFilter = THREE.NearestFilter
    toonGradientMap.needsUpdate = true
  }
  return toonGradientMap
}

function setupRenderer() {
  const output = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
  output.setSize(canvas.width, canvas.height, false)
  output.setClearColor(0, 0)
  output.toneMapping = THREE.ACESFilmicToneMapping
  output.toneMappingExposure = 1.2
  output.shadowMap.enabled = true
  output.shadowMap.type = THREE.PCFSoftShadowMap
  output.localClippingEnabled = true
  scene.environment = createStudioEnvironment(output)
  keyLight = new THREE.DirectionalLight()
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(1024, 1024)
  keyLight.shadow.camera.left = keyLight.shadow.camera.bottom = -8
  keyLight.shadow.camera.right = keyLight.shadow.camera.top = 8
  keyLight.shadow.camera.far = 30
  keyLight.shadow.normalBias = 0.004
  keyLight.shadow.bias = -0.00015
  keyLight.shadow.camera.updateProjectionMatrix()
  rimLight = new THREE.DirectionalLight()
  ambientLight = new THREE.HemisphereLight()
  scene.add(keyLight, rimLight, ambientLight)
  return output
}

const keyPosition = [4, 7, 6]
const rimPosition = [-5, 3, -5]
function setWorld(world) {
  const merged = { ...(defaultWorld ?? {}), ...(world ?? {}) }
  const preset = merged.lightingPreset ? lightingPresets[merged.lightingPreset] : undefined
  const bg = merged.background ?? preset?.background
  scene.background = bg ? new THREE.Color(bg) : null
  scene.fog = bg ? new THREE.FogExp2(bg, 0.018) : null
  const floor = world?.ground ?? (defaultWorld?.ground ?? (preset ? { color: preset.groundColor, height: 0 } : undefined))
  if (floor) {
    if (!ground) {
      ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial())
      ground.rotation.x = -Math.PI / 2
      ground.receiveShadow = true
      scene.add(ground)
    }
    ground.material.color.set(floor.color)
    ground.position.y = floor.height ?? 0
  }
  if (ground) ground.visible = floor !== undefined
  updateWorldGrid(merged, floor?.height)

  const { key, rim, ambient } = merged.lights ?? {}
  keyLight.color.set(key?.color ?? preset?.key.color ?? 0xffefd9)
  keyLight.intensity = key?.intensity ?? preset?.key.intensity ?? 3
  keyLight.position.set(...(key?.position ?? preset?.key.position ?? keyPosition))
  rimLight.color.set(rim?.color ?? preset?.rim.color ?? 0xd2e8ff)
  rimLight.intensity = rim?.intensity ?? preset?.rim.intensity ?? 1.3
  rimLight.position.set(...(rim?.position ?? preset?.rim.position ?? rimPosition))
  ambientLight.color.set(ambient?.color ?? preset?.ambient.color ?? 0xe8f3ff)
  ambientLight.groundColor.set(ambient?.groundColor ?? preset?.ambient.groundColor ?? 0x697180)
  ambientLight.intensity = ambient?.intensity ?? preset?.ambient.intensity ?? 1.9

  const pp = draftMode ? undefined : merged.postProcess
  const filters = []
  if (pp?.bloom) filters.push('brightness(1.06) contrast(1.04) drop-shadow(0 0 6px rgba(255,255,255,0.22))')
  if (pp?.depthOfField) filters.push('contrast(1.02)')
  canvas.style.filter = filters.join(' ')
}

function roundedBoxGeometry(x, y, z, radiusRatio) {
  const r = Math.min(x, y, z) * (radiusRatio ?? 0.12)
  const w = Math.max(0.001, x - 2 * r)
  const h = Math.max(0.001, y - 2 * r)
  const shape = new THREE.Shape()
  const hw = w / 2, hh = h / 2
  shape.moveTo(-hw, -hh - r)
  shape.lineTo(hw, -hh - r)
  shape.quadraticCurveTo(hw + r, -hh - r, hw + r, -hh)
  shape.lineTo(hw + r, hh)
  shape.quadraticCurveTo(hw + r, hh + r, hw, hh + r)
  shape.lineTo(-hw, hh + r)
  shape.quadraticCurveTo(-hw - r, hh + r, -hw - r, hh)
  shape.lineTo(-hw - r, -hh)
  shape.quadraticCurveTo(-hw - r, -hh - r, -hw, -hh - r)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, z - 2 * r),
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r,
    bevelSegments: 2,
    curveSegments: 4
  })
  geo.center()
  return geo
}

function geometryFor(component) {
  const { shape, size: [x, y, z], bendAxis, tubeRatio, radius, profile, points, bevel } = component
  switch (shape) {
    case 'box': return new THREE.BoxGeometry(x, y, z)
    case 'sphere': return new THREE.SphereGeometry(0.5, 24, 16).scale(x, y, z)
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, y, 28).scale(x, 1, z)
    case 'capsule': {
      const capR = 0.5
      const length = Math.max(0.01, y / Math.max(0.001, Math.min(x, z)) - 1)
      return new THREE.CapsuleGeometry(capR, length, 6, 16).scale(x, y / (length + 1), z)
    }
    case 'cone': return new THREE.ConeGeometry(0.5, y, 24).scale(x, 1, z)
    case 'torus': {
      const tubeR = 0.5 * (tubeRatio ?? 0.16)
      const majorR = Math.max(0.05, 0.5 - tubeR)
      return new THREE.TorusGeometry(majorR, tubeR, 16, 36).scale(x, y, z)
    }
    case 'roundedBox': return roundedBoxGeometry(x, y, z, radius)
    case 'lathe': {
      const pts = profile.map(([pr, py]) => new THREE.Vector2(pr * 0.5, py))
      return new THREE.LatheGeometry(pts, 24).scale(x, y, z)
    }
    case 'extrude': {
      const s = new THREE.Shape()
      points.forEach(([px, py], i) => (i === 0 ? s.moveTo(px * x, py * y) : s.lineTo(px * x, py * y)))
      s.closePath()
      const geo = new THREE.ExtrudeGeometry(s, {
        depth: z,
        bevelEnabled: Boolean(bevel),
        bevelThickness: bevel ? Math.min(x, y, z) * 0.06 : 0,
        bevelSize: bevel ? Math.min(x, y, z) * 0.04 : 0,
        bevelSegments: 2
      })
      geo.center()
      return geo
    }
    case 'sheet': return new THREE.BoxGeometry(x, y, z, bendAxis === 'y' ? 1 : 24, bendAxis === 'y' ? 24 : 1)
    default: throw new Error('Unknown procedural geometry: ' + shape)
  }
}

function createMaterial(mat, toonMode) {
  const { color, preset, roughness, metalness, opacity, emissiveIntensity, toon } = mat
  if (toon ?? toonMode) {
    return new THREE.MeshToonMaterial({
      color,
      gradientMap: getToonGradient(),
      ...(opacity !== undefined && opacity < 1 ? { transparent: true, opacity } : {})
    })
  }
  const presetOpts =
    preset === 'glass'
      ? { roughness: 0.08, metalness: 0.05, transparent: true, opacity: opacity ?? 0.42, depthWrite: false }
      : preset === 'rubber'
        ? { roughness: 0.88, metalness: 0 }
        : preset === 'metal'
          ? { roughness: 0.24, metalness: 0.88 }
          : preset === 'matte'
            ? { roughness: 0.94, metalness: 0 }
            : preset === 'emissive'
              ? { roughness: 0.3, metalness: 0.05, emissive: color, emissiveIntensity: emissiveIntensity ?? 1.4 }
              : {}
  return new THREE.MeshStandardMaterial({
    color,
    roughness: roughness ?? presetOpts.roughness ?? 0.58,
    metalness: metalness ?? presetOpts.metalness ?? 0,
    ...presetOpts,
    ...(opacity !== undefined && opacity < 1 ? { transparent: true, opacity } : {})
  })
}

function baseMesh(component, toonMode) {
  const key = toonMode ? 'toon' : 'std'
  let map = baseMeshes.get(component)
  if (!map) {
    map = {}
    baseMeshes.set(component, map)
  }
  if (!map[key]) {
    map[key] = { geometry: geometryFor(component), material: createMaterial(component.material, toonMode) }
  }
  return map[key]
}

function bendSheet(geometry, flat, length, coordinate) {
  const vertices = geometry.getAttribute('position')
  let lastBend = 0
  return (angle) => {
    if (angle === lastBend) return
    lastBend = angle
    if (Math.abs(angle) < 1e-6) {
      vertices.array.set(flat)
    } else {
      const radius = length / angle
      const half = length / 2
      for (let i = 0; i < flat.length; i += 3) {
        const theta = (flat[i + coordinate] + half) / radius
        const z = flat[i + 2]
        vertices.array[i + coordinate] = (radius - z) * Math.sin(theta) - half
        vertices.array[i + 2] = 2 * radius * Math.sin(theta / 2) ** 2 + z * Math.cos(theta)
      }
    }
    vertices.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
  }
}

function addSection({ axis, offset = 0, capComponentId }, origin, material, updateSections) {
  const localPlane = new THREE.Plane(new THREE.Vector3())
  localPlane.normal[axis] = 1
  const plane = new THREE.Plane()
  const mount = capComponentId ? new THREE.Group() : undefined
  if (mount) origin.add(mount)
  material.clippingPlanes = [plane]
  material.clipShadows = true
  const setOffset = (value) => {
    localPlane.constant = -value
    if (mount) mount.position[axis] = value
  }
  setOffset(offset)
  updateSections.push(() => {
    origin.updateWorldMatrix(true, false)
    plane.copy(localPlane).applyMatrix4(origin.matrixWorld, normalMatrix)
  })
  return { capComponentId, mount, setOffset }
}

function buildAsset(asset, placement, animatedParts, updateSections, worldConfig) {
  const toonMode = (worldConfig?.renderMode ?? defaultWorld?.renderMode) === 'toon'
  const outlineColor = worldConfig?.outlineColor ?? defaultWorld?.outlineColor ?? '#111827'
  const root = new THREE.Group()
  root.name = placement.instanceId ?? placement.assetId
  const { position = zero, rotation = zero, scale = one } = placement
  root.position.set(...position)
  root.rotation.set(...rotation)
  root.scale.set(...scale)
  const parts = new Map()
  for (const component of asset.components) {
    const { id, shape, position: base = zero, rotation: angles = zero, pivot = zero } = component
    const object = new THREE.Group()
    object.name = id
    object.position.set(base[0] + pivot[0], base[1] + pivot[1], base[2] + pivot[2])
    object.rotation.set(...angles)
    const origin = pivot.some((value) => value !== 0) ? new THREE.Group() : object
    if (origin !== object) {
      origin.position.set(-pivot[0], -pivot[1], -pivot[2])
      object.add(origin)
    }
    let mesh
    let bend
    let section
    if (shape !== 'group') {
      const flags = animatedParts?.get(id)
      const base = baseMesh(component, toonMode)
      const canBend = shape === 'sheet' && flags?.has('bend')
      const geometry = canBend ? base.geometry.clone() : base.geometry
      const material = flags?.has('opacity') || component.section ? base.material.clone() : base.material
      mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = mesh.receiveShadow = component.material.preset !== 'glass'
      origin.add(mesh)
      if ((component.material.toon ?? toonMode) && component.material.preset !== 'glass' && shape !== 'sheet') {
        const outline = new THREE.Mesh(
          geometry,
          new THREE.MeshBasicMaterial({ color: outlineColor, side: THREE.BackSide })
        )
        outline.scale.setScalar(1.035)
        mesh.add(outline)
      }
      if (canBend) {
        const coordinate = component.bendAxis === 'y' ? 1 : 0
        bend = bendSheet(geometry, base.geometry.getAttribute('position').array, component.size[coordinate], coordinate)
      }
      if (component.section) section = addSection(component.section, origin, material, updateSections)
      if (component.material.wireframeEdges) attachWireframeEdges(mesh, geometry, component.material.wireframeEdges)
    }
    parts.set(id, { object, origin, pivot, mesh, bend, section })
  }
  for (const { id, parentId } of asset.components) {
    const parent = parts.get(parentId)
    const origin = parent?.section?.capComponentId === id ? parent.section.mount : parent?.origin ?? root
    origin.add(parts.get(id).object)
  }
  return { root, parts }
}
`
