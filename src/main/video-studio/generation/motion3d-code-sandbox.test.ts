import { describe, expect, it } from 'vitest'
import {
  emitSandboxedAssetModule,
  emitSandboxedSceneModule,
  validateMotion3dCodeBody
} from './motion3d-code-sandbox'

describe('motion3d-code-sandbox', () => {
  it('accepts valid deterministic Three.js asset and scene bodies', () => {
    const assetBody = `
      const root = new THREE.Group();
      const wheel = kit.ring(0.45, 0.06, kit.mat('#1e293b', { preset: 'rubber' }));
      const arr = [1, 2, 3, 4];
      const w = 2.4;
      const r = 0.2;
      const halfWidth = (w - 2 * r) / 2 / 1 + arr[0] / 4 + 10 / 3 + Math.PI / 2;
      const patternOk = /^bike_[a-z]{1,3}$/.test('bike_ab');
      wheel.position.set(patternOk ? halfWidth * 0 : 0, 0.45, 0);
      root.add(wheel);
      return { root, parts: { wheel } };
    `
    expect(validateMotion3dCodeBody(assetBody, 'asset')).toMatchObject({ ok: true })

    const sceneBody = `
      const root = new THREE.Group();
      const bike = assets.sepeda();
      kit.fitPortrait(bike.root, { maxWidth: 2.1, groundY: 0 });
      root.add(bike.root);
      return {
        root,
        anchors: { wheel: bike.parts.wheel },
        update(localSeconds, progress, camera) {
          bike.parts.wheel.rotation.z = -localSeconds * 4;
          kit.orbitCamera(camera, { target: [0, 0.7, 0], radius: 6.8, azimuth: [0.5, -0.25] }, progress);
        }
      };
    `
    expect(validateMotion3dCodeBody(sceneBody, 'scene')).toMatchObject({ ok: true })
  })

  it('allows forbidden words inside line and block comments while rejecting real code references', () => {
    const safeComment = `
      // Do not use fetch or window or Math.random here; use kit.rand(1).
      /* Also avoid document, globalThis, https://evil.example, or data:text/javascript */
      const root = new THREE.Group();
      const n = kit.rand(1);
      root.position.y = n * 0.01;
      return { root, parts: {} };
    `
    expect(validateMotion3dCodeBody(safeComment, 'asset')).toMatchObject({ ok: true })
  })

  it.each([
    ['fetch call', 'fetch("/secret"); return { root: new THREE.Group(), parts: {} };'],
    ['window access', 'const x = window.location; return { root: new THREE.Group(), parts: {} };'],
    [
      'document access',
      'document.body.innerHTML = ""; return { root: new THREE.Group(), parts: {} };'
    ],
    ['globalThis access', 'const g = globalThis; return { root: new THREE.Group(), parts: {} };'],
    ['eval call', 'eval("1+1"); return { root: new THREE.Group(), parts: {} };'],
    [
      'Function constructor',
      'new Function("return 1")(); return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'constructor escape',
      '({}).constructor.constructor("return this")(); return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'proto escape',
      'const a = {}; a.__proto__.x = 1; return { root: new THREE.Group(), parts: {} };'
    ],
    ['dynamic import', 'import("./other.js"); return { root: new THREE.Group(), parts: {} };'],
    ['static import', 'import x from "three"; return { root: new THREE.Group(), parts: {} };'],
    ['Math.random', 'const r = Math.random(); return { root: new THREE.Group(), parts: {} };'],
    [
      'requestAnimationFrame',
      'requestAnimationFrame(() => {}); return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'external https url',
      'const u = "https://evil.example/x.png"; return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'data url',
      'const u = "data:text/javascript,alert(1)"; return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'template literal interpolation with forbidden identifier',
      'const s = `${window.x}`; return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'nested template literal with external URL',
      'const id = 1; const u = `https://evil.example/${id}`; return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'string inside template interpolation with external URL',
      'const u = `${"https://evil.example/x"}`; return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'brace breakout attempt',
      'return { root: new THREE.Group(), parts: {} }; } function escaped() {'
    ],
    [
      'regex literal with // inside character class',
      'const r = /[//]/; window.fetch("/x");\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'regex literal with /* inside character class',
      'const r = /[/*]/; window.fetch("/x"); /* */ return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'regex literal containing single quote',
      'const r = /\'/; window.fetch("/x"); /* \' */ return { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after object literal hiding constructor escape',
      'const x = { a: 1 } / 2; ({}).constructor.constructor("return 1")();\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after object literal wrapping window.fetch across slashes',
      'const x = {} / window.fetch("x") / 2;\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after object literal wrapping constructor escape across slashes',
      'const x = { a: 1 } / ({}).constructor.constructor("return 1")() / 2;\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after function expression hiding window.fetch',
      'const f = function() {} / 2; window.fetch("x");\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after contextual of identifier hiding window.fetch',
      'const of = 5; of / 2; window.fetch("x");\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'division after contextual of identifier wrapping window.fetch across slashes',
      'const of = 5; of / window.fetch("x") / 2;\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'for-of regex literal with // inside character class hiding constructor escape',
      'for (const x of /[//]/g.source) { ({}).constructor.constructor("return 1")(); }\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'unicode line separator comment bypass',
      '// comment\u2028window.fetch("/x");\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'carriage return comment bypass',
      '// safe\rwindow.fetch("x");\nreturn { root: new THREE.Group(), parts: {} };'
    ],
    [
      'unicode escape constructor property literal',
      "const fn = ({})['\\u0063onstructor']; return { root: new THREE.Group(), parts: {} };"
    ],
    [
      'hex escape constructor property literal',
      "const fn = ({})['\\x63onstructor']; return { root: new THREE.Group(), parts: {} };"
    ],
    [
      'hex escape external https url',
      "const u = 'https:\\x2f\\x2fevil.example'; return { root: new THREE.Group(), parts: {} };"
    ],
    ['syntax error', 'const root = new THREE.Group(; return { root, parts: {} };'],
    ['missing return', 'const root = new THREE.Group();']
  ])('rejects %s', (_label, body) => {
    const result = validateMotion3dCodeBody(body, 'asset')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.violations.length).toBeGreaterThan(0)
    }
  })

  it('rejects oversized bodies for asset (>24 KB) and scene (>32 KB)', () => {
    const hugeAsset = `const a = "${'x'.repeat(24 * 1024 + 1)}"; return { root: new THREE.Group(), parts: {} };`
    expect(validateMotion3dCodeBody(hugeAsset, 'asset').ok).toBe(false)

    const validScene = `const a = "${'x'.repeat(25 * 1024)}"; return { root: new THREE.Group(), update() {} };`
    expect(validateMotion3dCodeBody(validScene, 'scene').ok).toBe(true)

    const hugeScene = `const a = "${'x'.repeat(32 * 1024 + 1)}"; return { root: new THREE.Group(), update() {} };`
    expect(validateMotion3dCodeBody(hugeScene, 'scene').ok).toBe(false)
  })

  it('emits strict lexical-shadowed ESM modules', () => {
    const assetMod = emitSandboxedAssetModule(
      'sepeda',
      'return { root: new THREE.Group(), parts: {} };'
    )
    expect(assetMod).toContain('export function createAsset(THREE, kit)')
    expect(assetMod).toContain("'use strict'")
    expect(assetMod).toContain('const window = undefined;')

    const sanitizedAssetMod = emitSandboxedAssetModule(
      'foo\u2028bar\u2029baz',
      'return { root: new THREE.Group(), parts: {} };'
    )
    expect(sanitizedAssetMod).toContain('// Sandboxed Three.js asset: foo_bar_baz')
    expect(sanitizedAssetMod).not.toMatch(/[\u2028\u2029]/)

    const sceneMod = emitSandboxedSceneModule(
      0,
      'return { root: new THREE.Group(), update() {} };',
      '{"eyebrow":"FENOMENA"}'
    )
    expect(sceneMod).toContain('export const hud = {"eyebrow":"FENOMENA"}')
    expect(sceneMod).toContain('export function createScene(THREE, kit, assets)')
    expect(sceneMod).toContain("'use strict'")
    expect(sceneMod).toContain('const window = undefined;')
  })

  it('refuses to emit modules when body or hudJson is invalid', () => {
    expect(() =>
      emitSandboxedAssetModule(
        'evil',
        'fetch("/leak"); return { root: new THREE.Group(), parts: {} };'
      )
    ).toThrow()
    expect(() =>
      emitSandboxedSceneModule(0, 'return { root: new THREE.Group(), update() {} };', '{invalid')
    ).toThrow()
  })
})
