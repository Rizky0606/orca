import { expect, it } from 'vitest'
import { resolveGeneralChatTurnMode } from './general-chat-turn-routing'

it('requires a supported classifier reply and explicit intent before escalating tools', async () => {
  expect(
    await resolveGeneralChatTurnMode(
      'What is the latest version of Electron?',
      async () => 'web-search'
    )
  ).toBe('web-search')
  expect(
    await resolveGeneralChatTurnMode(
      'What is the latest version of Electron?',
      async () => 'deep-research'
    )
  ).toBe('normal')
  expect(
    await resolveGeneralChatTurnMode(
      'What is the latest version of Electron?',
      async () => 'Use web-search'
    )
  ).toBe('normal')
  expect(await resolveGeneralChatTurnMode('Run deep research on Electron release history.')).toBe(
    'deep-research'
  )
  expect(await resolveGeneralChatTurnMode('Search the web for Electron releases.')).toBe(
    'web-search'
  )
  expect(await resolveGeneralChatTurnMode('What is the latest version of Electron?')).toBe('normal')
})

it('recognizes explicit Indonesian tool requests when the classifier is unavailable', async () => {
  expect(await resolveGeneralChatTurnMode('Tolong riset mendalam tentang Electron.')).toBe(
    'deep-research'
  )
  expect(await resolveGeneralChatTurnMode('Lakukan deep research tentang rilis Electron.')).toBe(
    'deep-research'
  )
  expect(await resolveGeneralChatTurnMode('Cari di web tentang Electron.')).toBe('web-search')
  expect(await resolveGeneralChatTurnMode('Tolong cari di internet versi terbaru Electron.')).toBe(
    'web-search'
  )
  expect(
    await resolveGeneralChatTurnMode(
      'Tolong riset mendalam tentang Electron.',
      async () => 'normal'
    )
  ).toBe('deep-research')
  expect(
    await resolveGeneralChatTurnMode(
      'Jelaskan riset mendalam tentang Electron.',
      async () => 'deep-research'
    )
  ).toBe('normal')
})
