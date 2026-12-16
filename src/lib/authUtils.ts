import { signOut as nextAuthSignOut } from "next-auth/react";
import { supabase } from "@/lib/supabase";

export async function authSignOut(callbackUrl: string = "/login") {
  // Detach this browser's Web Push subscription from the signing-out staff account
  // so shared devices never keep receiving the previous user's notifications.
  if (typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window) {
    try {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1000)),
      ]);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub?.endpoint) {
        await Promise.race([
          fetch("/api/v1/notifications/subscribe", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
      }
    } catch {
      // Non-fatal: never block sign-out
    }
  }

  // Clear any persisted staff-scoped client caches so a shared device never flashes the previous user's identity/tasks
  if (typeof window !== "undefined") {
    try {
      localStorage.removeItem("bakery-driver-storage");
    } catch {
      // Non-fatal
    }
  }

  await supabase.auth.signOut();
  await nextAuthSignOut({ callbackUrl });
}
