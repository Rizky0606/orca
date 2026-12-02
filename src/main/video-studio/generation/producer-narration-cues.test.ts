import { expect, it } from 'vitest'
import { parseProducerNarrationCues } from './producer-narration-cues'

it('preserves the spoken cue window without overlapping or spilling past trimmed audio', () => {
  const captions =
    '\ufeff1\r\n00:00:00,160 --> 00:00:01,700\r\nTekan kertas.\r\n\r\n2\r\n00:00:01,690 --> 00:00:03,120\r\nKupas ujungnya.\r\n'
  expect(parseProducerNarrationCues(captions, 2.8)).toEqual([
    { start: 0.16, end: 1.7, text: 'Tekan kertas.' },
    { start: 1.7, end: 2.8, text: 'Kupas ujungnya.' }
  ])
})
