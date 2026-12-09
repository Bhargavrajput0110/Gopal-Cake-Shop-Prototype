import { after } from 'next/server'
import { registerSubscribers } from './EventSubscribers'
import { outboxProcessor } from './OutboxProcessor'

/**
 * Schedules immediate post-response Outbox draining via Next.js 16 `after()`
 * so WhatsApp alerts and auto-transitions fire within seconds instead of
 * waiting for the daily Vercel Cron fallback.
 *
 * Safe to call outside a Next.js request lifecycle (e.g. unit/integration tests).
 */
export function scheduleOutboxDrain(maxBatches = 2): void {
  try {
    after(async () => {
      try {
        registerSubscribers()
        await outboxProcessor.drainAll(maxBatches)
      } catch (err) {
        console.error('[OutboxDrain] Background drain failed:', err)
      }
    })
  } catch {
    // Called outside Next.js request context (e.g. CLI script / vitest) — cron/worker handles it
  }
}

