import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { outboxProcessor } from '@/services/event-bus/OutboxProcessor'
import { registerSubscribers } from '@/services/event-bus/EventSubscribers'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function safeEqual(a: string | null, b: string): boolean {
  if (!a) return false
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  if (bufA.length !== bufB.length) return false
  return crypto.timingSafeEqual(bufA, bufB)
}

function isAuthorized(req: Request): boolean {
  const cronSecret = process.env.CRON_SECRET

  // Fail closed in production so cron jobs cannot be spammed without CRON_SECRET
  if (!cronSecret) return process.env.NODE_ENV !== 'production'

  const authHeader = req.headers.get('authorization')
  const xCronSecret = req.headers.get('x-cron-secret')

  // Vercel Cron sends: Authorization: Bearer <secret>
  if (safeEqual(authHeader, `Bearer ${cronSecret}`)) return true
  // Manual trigger can use X-Cron-Secret header
  if (safeEqual(xCronSecret, cronSecret)) return true

  return false
}

async function handleCron(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Register event handlers — idempotent, safe to call every time
    registerSubscribers()

    const result = await outboxProcessor.drainAll()

    return NextResponse.json({
      success: true,
      processed: result.processed,
      failed: result.failed,
      dead: result.dead,
      timestamp: new Date().toISOString()
    })
  } catch (err: any) {
    console.error('[Cron/Outbox] Poll failed:', err)
    return NextResponse.json({ success: false, error: 'Outbox processing failed' }, { status: 500 })
  }
}

// Vercel Cron invokes GET requests
export async function GET(req: Request) {
  return handleCron(req)
}

// Allow manual POST triggers too
export async function POST(req: Request) {
  return handleCron(req)
}
