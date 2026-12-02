import { expect, it } from 'vitest'
import { alignGeminiNarration } from './gemini-producer-alignment'

const spoken = {
  transcription: [
    { text: ' tekan', offsets: { from: 120, to: 400 } },
    { text: ' perlahan', offsets: { from: 430, to: 930 } },
    { text: ' lalu', offsets: { from: 1220, to: 1500 } },
    { text: ' kupas', offsets: { from: 1510, to: 2000 } }
  ]
}

it('preserves the script and locates each caption word in the actual take', () => {
  expect(alignGeminiNarration('Tekan perlahan, lalu kupas.', spoken, 2.1)).toEqual([
    {
      start: 0.12,
      end: 2,
      text: 'Tekan perlahan, lalu kupas.',
      words: [
        { text: 'Tekan', start: 0.12, end: 0.4 },
        { text: 'perlahan,', start: 0.43, end: 0.93 },
        { text: 'lalu', start: 1.22, end: 1.5 },
        { text: 'kupas.', start: 1.51, end: 2 }
      ]
    }
  ])
})

it('rejects material speech drift and timings outside the exported take', () => {
  expect(() => alignGeminiNarration('Tekan perlahan, lalu lipat.', spoken, 2.1)).toThrow(
    /alignment/
  )
  expect(() => alignGeminiNarration('Tekan perlahan, lalu kupas.', spoken, 1)).toThrow(/alignment/)
})
