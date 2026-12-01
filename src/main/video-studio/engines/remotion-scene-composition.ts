import type { Motion3dCameraMove } from '../generation/motion3d-plan'

export const REMOTION_SCENE_ID = 'OrcaComparison'

export function buildRemotionSceneComposition({
  width,
  height,
  fps,
  durationFrames,
  cameraMove
}: {
  width: number
  height: number
  fps: number
  durationFrames: number
  cameraMove?: Motion3dCameraMove
}): string {
  const landscape = width > height
  const chart = landscape
    ? { top: '29%', left: '55%', width: '36%', height: '42%' }
    : { top: '31%', left: '24%', width: '52%', height: width === height ? '41%' : '27%' }
  return `import React from 'react';
import { AbsoluteFill, Composition, Easing, interpolate, registerRoot, useCurrentFrame, useVideoConfig } from 'remotion';

const bars = [
  { length: 54, color: '#719afc' },
  { length: 87, color: '#5ce1c2' },
  { length: 68, color: '#f3b863' },
];

function Comparison() {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = durationInFrames === 1 ? 1 : frame / (durationInFrames - 1);
  const scale = ${cameraMove === 'hold' || cameraMove === 'orbit' ? '1' : '0.92 + 0.16 * progress'};
  const angle = ${cameraMove === 'hold' || cameraMove === 'push-in' ? '0' : '-10 + 20 * progress'};
  return (
    <AbsoluteFill style={{background: 'radial-gradient(ellipse at 51% 45%, #214c57 2%, #152c43 58%, #101c34 100%)'}}>
      <div style={{ ...${JSON.stringify(chart)}, position: 'absolute', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', transform: 'perspective(1100px) rotateY(' + angle + 'deg) scale(' + scale + ')' }}>
        {bars.map(({length, color}, index) => {
          const amount = interpolate(progress, [index * 0.10, 0.76 + index * 0.12], [0, length], {
            easing: Easing.inOut(Easing.sin),
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          return (
            <div key={color} style={{background: '#24415c', height: '20%', borderRadius: 999, overflow: 'hidden'}}>
              <div style={{background: color, height: '100%', width: amount + '%', borderRadius: 999}} />
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}

registerRoot(() => <Composition id=${JSON.stringify(REMOTION_SCENE_ID)} component={Comparison} width={${width}} height={${height}} fps={${fps}} durationInFrames={${durationFrames}} />);
`
}
