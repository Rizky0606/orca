// Included in the standalone stage module; Three.js is supplied by the project runtime.
export const STAGE_SCENE_SOURCE = `
const baseMeshes = new WeakMap()
const normalMatrix = new THREE.Matrix3()
const zero = [0, 0, 0]
const one = [1, 1, 1]
let keyLight
let rimLight
let ambientLight
let ground

function setupRenderer() {
  const output = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true })
  output.setSize(canvas.width, canvas.height, false)
  output.setClearColor(0, 0)
  output.toneMapping = THREE.ACESFilmicToneMapping
  output.toneMappingExposure = 1.15
  output.shadowMap.enabled = true
  output.shadowMap.type = THREE.PCFShadowMap
  output.localClippingEnabled = true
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
  scene.background = world?.background ? new THREE.Color(world.background) : null
  const floor = world?.ground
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

  const { key, rim, ambient } = world?.lights ?? {}
  keyLight.color.set(key?.color ?? 0xffefd9)
  keyLight.intensity = key?.intensity ?? 3
  keyLight.position.set(...(key?.position ?? keyPosition))
  rimLight.color.set(rim?.color ?? 0xd2e8ff)
  rimLight.intensity = rim?.intensity ?? 1.3
  rimLight.position.set(...(rim?.position ?? rimPosition))
  ambientLight.color.set(ambient?.color ?? 0xe8f3ff)
  ambientLight.groundColor.set(ambient?.groundColor ?? 0x697180)
  ambientLight.intensity = ambient?.intensity ?? 1.9
}

function geometryFor({ shape, size: [x, y, z], bendAxis }) {
  switch (shape) {
    case 'box': return new THREE.BoxGeometry(x, y, z)
    case 'sphere': return new THREE.SphereGeometry(0.5, 24, 16).scale(x, y, z)
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, y, 28).scale(x, 1, z)
    case 'sheet': return new THREE.BoxGeometry(x, y, z, bendAxis === 'y' ? 1 : 24, bendAxis === 'y' ? 24 : 1)
    default: throw new Error('Unknown procedural geometry: ' + shape)
  }
}

function baseMesh(component) {
  let base = baseMeshes.get(component)
  if (!base) {
    const { color, roughness = 0.58, metalness = 0 } = component.material
    base = { geometry: geometryFor(component), material: new THREE.MeshStandardMaterial({ color, roughness, metalness }) }
    baseMeshes.set(component, base)
  }
  return base
}

function bendSheet(geometry, flat, length, coordinate) {
  const vertices = geometry.getAttribute('position')
  // Bending evaluates a circular arc from the negative edge, with concentric faces for thickness.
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

function buildAsset(asset, placement, animatedParts, updateSections) {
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
      const base = baseMesh(component)
      const canBend = shape === 'sheet' && flags?.has('bend')
      const geometry = canBend ? base.geometry.clone() : base.geometry
      const material = flags?.has('opacity') || component.section ? base.material.clone() : base.material
      mesh = new THREE.Mesh(geometry, material)
      mesh.castShadow = mesh.receiveShadow = true
      origin.add(mesh)
      if (canBend) {
        const coordinate = component.bendAxis === 'y' ? 1 : 0
        bend = bendSheet(geometry, base.geometry.getAttribute('position').array, component.size[coordinate], coordinate)
      }
      if (component.section) section = addSection(component.section, origin, material, updateSections)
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
