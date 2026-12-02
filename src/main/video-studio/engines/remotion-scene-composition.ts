import type { ProducerChart } from '../generation/video-producer-planning'

export const REMOTION_SCENE_ID = 'OrcaComparison'

export function buildRemotionSceneComposition({
  width,
  height,
  fps,
  durationFrames,
  chart: measuredChart
}: {
  width: number
  height: number
  fps: number
  durationFrames: number
  chart: ProducerChart
}): string {
  const landscape = width > height
  const chart = landscape
    ? { top: '29%', left: '55%', width: '36%', height: '42%' }
    : { top: '31%', left: '24%', width: '52%', height: width === height ? '41%' : '27%' }
  return `import React from 'react';
import { AbsoluteFill, Composition, Easing, interpolate, registerRoot, useCurrentFrame, useVideoConfig } from 'remotion';

const measured = ${JSON.stringify(measuredChart)};
const colors = ['#719afc', '#5ce1c2', '#f3b863', '#dba7f3', '#b6d985'];
const maxValue = Math.max(...measured.values.map(({value}) => value));
const bars = measured.values.map(({label, value}, index) => ({
  label, value, length: 100 * value / maxValue, color: colors[index]
}));

function Comparison() {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const progress = durationInFrames === 1 ? 1 : frame / (durationInFrames - 1);
  return (
    <AbsoluteFill style={{background: 'radial-gradient(ellipse at 51% 45%, #214c57 2%, #152c43 58%, #101c34 100%)'}}>
      <div style={{ ...${JSON.stringify(chart)}, position: 'absolute', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', color: '#fff7ec', fontFamily: 'system-ui, sans-serif', fontSize: '2.5vmin' }}>
        {bars.map(({length, color, label, value}, index) => {
          const amount = interpolate(progress, [index * 0.10, 0.76 + index * 0.12], [0, length], {
            easing: Easing.inOut(Easing.sin),
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          return (
            <div key={color} style={{display: 'flex', flexDirection: 'column', justifyContent: 'center', flex: 1, minHeight: 0}}>
              <div style={{display: 'flex', justifyContent: 'space-between', gap: '0.35em'}}><span>{label}</span><span>{value} {measured.unit}</span></div>
              <div style={{background: '#24415c', height: '28%', borderRadius: 999, overflow: 'hidden'}}>
                <div style={{background: color, height: '100%', width: amount + '%', borderRadius: 999}} />
              </div>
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
