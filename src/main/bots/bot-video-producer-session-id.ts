import { randomUUID } from 'node:crypto'

// A reserved UUIDv8 namespace survives reloads: reopening a recorded job must not enable tools.
export function newBotVideoProducerSessionId(): string {
  return randomUUID().replace(/^[0-9a-f]{8}-([0-9a-f]{4})-4/, '52a7c9de-$1-8')
}

export function isBotVideoProducerSession(sessionId: string): boolean {
  return /^52a7c9de-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)
}
