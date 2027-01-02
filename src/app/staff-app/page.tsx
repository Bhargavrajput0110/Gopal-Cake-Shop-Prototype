"use client";

import React, { useEffect } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { StaffInstallButton } from "@/components/pwa/StaffInstallButton";

export default function StaffAppPage() {
  const router = useRouter();

  // If already opened as an installed standalone app, jump straight to Staff Login
  useEffect(() => {
    if (typeof window === "undefined") return;
    const standalone =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (window.navigator as any)?.standalone === true;
    if (standalone) {
      router.replace("/login?app=staff");
    }
  }, [router]);

  return (
    <div className="min-h-screen w-full flex items-center justify-center p-5 bg-gradient-to-b from-[#FDF8F3] to-[#F5E9DC]">
      <div className="w-full max-w-md bg-white rounded-[2rem] shadow-2xl border border-[#E8D5C4] p-7 sm:p-8 flex flex-col items-center text-center space-y-6">
        <div className="w-20 h-20 rounded-3xl overflow-hidden shadow-lg border-2 border-[#C5A059]/40 bg-[#FDF8F3] flex items-center justify-center">
          <Image src="/icon-192x192.png" alt="Gopal Staff App" width={80} height={80} className="object-cover" />
        </div>

        <div className="space-y-1.5">
          <span className="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black uppercase tracking-widest">
            Official Staff App
          </span>
          <h1 className="font-display text-3xl font-black text-[#38251E]">Gopal Staff</h1>
          <p className="text-xs text-muted-foreground font-medium leading-relaxed">
            Dedicated app for Sales, Chefs, Delivery Drivers, Inventory Managers, Vendors &amp; Admin.
          </p>
        </div>

        <StaffInstallButton variant="hero" />

        <div className="w-full pt-2 border-t border-border/60 space-y-3">
          <Link
            href="/login?app=staff"
            className="w-full py-3.5 px-5 rounded-2xl bg-[#38251E] hover:bg-[#2a1b16] text-white font-bold text-sm transition-all flex items-center justify-center gap-2 shadow-md active:scale-[0.98]"
          >
            <span>Open Staff Login</span>
            <span>→</span>
          </Link>
          <p className="text-[11px] text-muted-foreground">
            Works like a normal phone app • No Play Store needed
          </p>
        </div>
      </div>
    </div>
  );
}

