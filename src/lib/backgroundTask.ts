import { after } from 'next/server';

/**
 * Schedules non-blocking post-response background work (notifications, Web Push, WhatsApp)
 * using Next.js `after()` when inside a request scope so staff actions respond immediately
 * while Vercel still guarantees completion before freezing the serverless container.
 * Falls back safely to fire-and-forget when called outside a Next.js request (e.g., tests/scripts).
 */
export function runAfterResponse(task: () => Promise<void>, label = 'background-task') {
  const safeTask = async () => {
    try {
      await task();
    } catch (err) {
      console.error(`[runAfterResponse:${label}] Task failed (non-fatal):`, err);
    }
  };

  try {
    after(safeTask);
  } catch {
    void safeTask();
  }
}

