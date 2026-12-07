// Included in the standalone stage module; Three.js & DOM globals are supplied by stage.js.
export const STAGE_EDITORIAL_RUNTIME_SOURCE = `
let gridLines
const calloutProjectionVec = new THREE.Vector3()
const streamDummy = new THREE.Object3D()
const streamColorA = new THREE.Color()
const streamColorB = new THREE.Color()
const streamColorMix = new THREE.Color()

function hashUnit(seed) {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123
  return s - Math.floor(s)
}

function updateWorldGrid(merged, floorHeight) {
  const cfg = merged.grid
  if (gridLines) {
    scene.remove(gridLines)
    gridLines.geometry.dispose()
    gridLines.material.dispose()
    gridLines = null
  }
  if (!cfg?.enabled) return
  const half = (cfg.size ?? 24) / 2
  const step = cfg.cellSize ?? 0.8
  const positions = []
  for (let x = -half; x <= half + 1e-4; x += step) {
    positions.push(x, 0, -half, x, 0, half)
  }
  for (let z = -half; z <= half + 1e-4; z += step) {
    positions.push(-half, 0, z, half, 0, z)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  const mat = new THREE.LineBasicMaterial({
    color: cfg.color ?? '#c8c0b0',
    transparent: true,
    opacity: cfg.opacity ?? 0.32,
    depthWrite: false
  })
  gridLines = new THREE.LineSegments(geo, mat)
  gridLines.position.y = (cfg.height ?? floorHeight ?? 0) + 0.004
  scene.add(gridLines)
}

function attachWireframeEdges(mesh, geometry, edgesCfg) {
  if (!edgesCfg) return
  const cfg = typeof edgesCfg === 'object' ? edgesCfg : {}
  const edgeGeo = new THREE.EdgesGeometry(geometry, cfg.thresholdAngle ?? 18)
  const edgeMat = new THREE.LineBasicMaterial({
    color: cfg.color ?? '#1e293b',
    transparent: true,
    opacity: cfg.opacity ?? 0.72
  })
  if (mesh.material?.clippingPlanes?.length) {
    edgeMat.clippingPlanes = mesh.material.clippingPlanes
  }
  const lines = new THREE.LineSegments(edgeGeo, edgeMat)
  mesh.add(lines)
}

function buildFlowStreams(flowStreams, root) {
  if (!flowStreams?.length) return []
  return flowStreams.map((stream, streamIdx) => {
    const pts = stream.points.map(([x, y, z]) => new THREE.Vector3(x, y, z))
    const segLengths = []
    let totalLen = 0
    for (let i = 1; i < pts.length; i += 1) {
      const len = pts[i].distanceTo(pts[i - 1])
      segLengths.push(len)
      totalLen += len
    }
    const r = stream.radius ?? 0.05
    const geo =
      stream.shape === 'box'
        ? new THREE.BoxGeometry(r * 1.8, r * 1.8, r * 1.8)
        : stream.shape === 'ring'
          ? new THREE.TorusGeometry(r * 1.6, r * 0.45, 8, 16)
          : new THREE.SphereGeometry(r, 10, 8)
    const mat = new THREE.MeshStandardMaterial({
      color: stream.secondaryColor ? 0xffffff : stream.color,
      roughness: 0.45,
      metalness: 0.08,
      transparent: (stream.opacity ?? 1) < 1,
      opacity: stream.opacity ?? 1
    })
    const instanced = new THREE.InstancedMesh(geo, mat, stream.count)
    instanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    if (stream.secondaryColor) {
      streamColorA.set(stream.color)
      streamColorB.set(stream.secondaryColor)
    }
    root.add(instanced)

    const seeds = Array.from({ length: stream.count }, (_, idx) => ({
      offset: idx / stream.count,
      sx: (hashUnit(streamIdx * 997 + idx * 3 + 1) - 0.5) * 2,
      sy: (hashUnit(streamIdx * 997 + idx * 3 + 2) - 0.5) * 2,
      sz: (hashUnit(streamIdx * 997 + idx * 3 + 3) - 0.5) * 2
    }))

    return (progress) => {
      const startAt = stream.startAt ?? 0
      const endAt = stream.endAt ?? 1
      const active = progress >= startAt && progress <= endAt
      instanced.visible = active
      if (!active || totalLen <= 1e-6) return
      const speed = stream.speed ?? 1
      const spread = stream.spread ?? 0
      const localP = (progress - startAt) / Math.max(1e-4, endAt - startAt)
      for (let i = 0; i < stream.count; i += 1) {
        const s = seeds[i]
        const u = (s.offset + localP * speed) % 1
        let targetDist = u * totalLen
        let seg = 0
        while (seg < segLengths.length - 1 && targetDist > segLengths[seg]) {
          targetDist -= segLengths[seg]
          seg += 1
        }
        const segT = segLengths[seg] > 1e-6 ? targetDist / segLengths[seg] : 0
        streamDummy.position.lerpVectors(pts[seg], pts[seg + 1], segT)
        if (spread > 0) {
          const env = Math.sin(u * Math.PI)
          streamDummy.position.x += s.sx * spread * env
          streamDummy.position.y += s.sy * spread * env * 0.65
          streamDummy.position.z += s.sz * spread * env
        }
        const fade = Math.min(1, u / 0.08, (1 - u) / 0.08)
        const scale = Math.max(0.001, fade)
        streamDummy.scale.setScalar(scale)
        streamDummy.rotation.set(u * 4, u * 3, 0)
        streamDummy.updateMatrix()
        instanced.setMatrixAt(i, streamDummy.matrix)
        if (stream.secondaryColor) {
          streamColorMix.lerpColors(streamColorA, streamColorB, u)
          instanced.setColorAt(i, streamColorMix)
        }
      }
      instanced.instanceMatrix.needsUpdate = true
      if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true
    }
  })
}

function ensureCalloutLayer() {
  let layer = document.getElementById('motion-callout-layer')
  if (!layer) {
    const rootEl = document.getElementById('root')
    if (!rootEl) return null
    layer = document.createElement('div')
    layer.id = 'motion-callout-layer'
    layer.innerHTML = '<svg id="motion-callout-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none"></svg><div id="motion-callout-pills"></div>'
    rootEl.appendChild(layer)
  }
  return {
    layer,
    svg: document.getElementById('motion-callout-svg'),
    pills: document.getElementById('motion-callout-pills')
  }
}

function clearCalloutLayer() {
  const svg = document.getElementById('motion-callout-svg')
  const pills = document.getElementById('motion-callout-pills')
  if (svg) svg.innerHTML = ''
  if (pills) pills.innerHTML = ''
}

function resolveViewAnchor(anchors, anchorKey) {
  if (!anchors || !anchorKey) return undefined
  if (Object.hasOwn(anchors, anchorKey)) return anchors[anchorKey]
  const norm = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')
  const target = norm(anchorKey)
  for (const key of Object.keys(anchors)) {
    if (key.toLowerCase() === anchorKey.toLowerCase() || norm(key) === target) {
      return anchors[key]
    }
  }
  return undefined
}

function updateEditorialCallouts(view, progress, sceneIndex) {
  const dom = ensureCalloutLayer()
  if (!dom || !dom.svg || !dom.pills) return
  const callouts = view.callouts
  if (!callouts?.length) {
    dom.svg.innerHTML = ''
    dom.pills.innerHTML = ''
  } else {
    view.root.updateMatrixWorld(true)
    view.camera.updateMatrixWorld(true)
    const rootOverlay = document.getElementById('root')?.getAttribute('data-overlay-style')
    const isLabHud = rootOverlay === 'lab-hud'
    const activeSceneEl =
      document.getElementById('content-scene-' + (sceneIndex + 1)) ??
      document.getElementById('mount-scene-' + (sceneIndex + 1))
    const cardSection = activeSceneEl?.querySelector('.motion-data-cards')
    const hasTwoCards = Boolean(cardSection?.classList.contains('cols-2'))
    const hasOneCard = Boolean(cardSection?.classList.contains('cols-1'))
    let svgHtml = ''
    let pillsHtml = ''
    for (const c of callouts) {
      const startAt = c.startAt ?? 0
      const endAt = c.endAt ?? 1
      if (progress < startAt || progress > endAt) continue
      if (c.anchor.position) {
        calloutProjectionVec.set(...c.anchor.position)
      } else if (c.anchor.anchorKey) {
        const obj = resolveViewAnchor(view.anchors, c.anchor.anchorKey)
        if (!obj || typeof obj.getWorldPosition !== 'function') continue
        obj.getWorldPosition(calloutProjectionVec)
        if (c.anchor.offset) {
          calloutProjectionVec.x += c.anchor.offset[0]
          calloutProjectionVec.y += c.anchor.offset[1]
          calloutProjectionVec.z += c.anchor.offset[2]
        }
      } else {
        const asset = view.assets?.get(c.anchor.instanceId)
        const part = c.anchor.componentId ? asset?.parts.get(c.anchor.componentId) : undefined
        const obj = part ? part.object : asset?.root
        if (!obj) continue
        obj.getWorldPosition(calloutProjectionVec)
        if (c.anchor.offset) {
          calloutProjectionVec.x += c.anchor.offset[0]
          calloutProjectionVec.y += c.anchor.offset[1]
          calloutProjectionVec.z += c.anchor.offset[2]
        }
      }
      calloutProjectionVec.project(view.camera)
      if (calloutProjectionVec.z > 1) continue
      const ax = (calloutProjectionVec.x * 0.5 + 0.5) * 100
      const ay = (-calloutProjectionVec.y * 0.5 + 0.5) * 100
      const dx = c.screenOffset?.[0] ?? 0
      const dy = c.screenOffset?.[1] ?? -10
      const lx = Math.max(14, Math.min(86, ax + dx))
      const minY = isLabHud ? 23 : hasTwoCards || (hasOneCard && lx < 58) ? 41 : 22
      const maxY = isLabHud ? (cardSection ? 57 : 72) : 76
      const ly = Math.max(minY, Math.min(maxY, ay + dy))
      const axSvg = (ax * 10).toFixed(1)
      const aySvg = (ay * 10).toFixed(1)
      const lxSvg = (lx * 10).toFixed(1)
      const lySvg = (ly * 10).toFixed(1)
      const stroke =
        c.tone === 'warm' || c.tone === 'coral'
          ? '#ff6b4a'
          : c.tone === 'cool'
            ? '#38bdf8'
            : c.tone === 'teal'
              ? '#2dd4bf'
              : isLabHud
                ? '#94a3b8'
                : '#0b1922'
      if (isLabHud) {
        const midX = (((ax + lx) * 0.5) * 10).toFixed(1)
        svgHtml += '<polyline points="' + axSvg + ',' + aySvg + ' ' + midX + ',' + lySvg + ' ' + lxSvg + ',' + lySvg + '" fill="none" stroke="' + stroke + '" stroke-width="2.2" vector-effect="non-scaling-stroke" />'
        svgHtml += '<circle cx="' + axSvg + '" cy="' + aySvg + '" r="6" fill="' + stroke + '" stroke="#0b1120" stroke-width="2.2" vector-effect="non-scaling-stroke" />'
      } else {
        svgHtml += '<line x1="' + axSvg + '" y1="' + aySvg + '" x2="' + lxSvg + '" y2="' + lySvg + '" stroke="' + stroke + '" stroke-width="2.2" vector-effect="non-scaling-stroke" />'
        svgHtml += '<circle cx="' + axSvg + '" cy="' + aySvg + '" r="6" fill="#ffffff" stroke="' + stroke + '" stroke-width="2.6" vector-effect="non-scaling-stroke" />'
      }
      const toneClass = 'tone-' + (c.tone ?? 'neutral')
      pillsHtml += '<div class="motion-callout-pill ' + toneClass + '" style="left:' + lx.toFixed(2) + '%;top:' + ly.toFixed(2) + '%">' + c.label + '</div>'
    }
    dom.svg.innerHTML = svgHtml
    dom.pills.innerHTML = pillsHtml
  }

  const sceneEl = document.getElementById('content-scene-' + (sceneIndex + 1))
  if (!sceneEl) return
  for (const card of sceneEl.querySelectorAll('[data-card-start]')) {
    const s = Number(card.dataset.cardStart)
    const e = Number(card.dataset.cardEnd)
    const visible = progress >= s && progress <= e
    card.style.opacity = visible ? '1' : '0'
    card.style.transform = visible ? 'translateY(0)' : 'translateY(8px)'
  }
  for (const num of sceneEl.querySelectorAll('[data-counter-from]')) {
    const from = Number(num.dataset.counterFrom)
    const to = Number(num.dataset.counterTo)
    const dec = Number(num.dataset.counterDecimals || 0)
    const s = Number(num.dataset.counterStart || 0)
    const e = Number(num.dataset.counterEnd || 1)
    const raw = Math.max(0, Math.min(1, (progress - s) / Math.max(0.05, (e - s) * 0.55)))
    const eased = 1 - (1 - raw) ** 2
    const val = from + (to - from) * eased
    num.textContent = val.toLocaleString('id-ID', {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    })
  }
}
`
