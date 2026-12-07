"use client";
import { signOut } from "next-auth/react";

import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HambergerMenu, CloseSquare, Logout, Home2 } from "iconsax-react";
import { motion, AnimatePresence } from "framer-motion";
import { navItems } from "./SalesSidebar";
import { authSignOut } from "@/lib/authUtils";

export function SalesMobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const menu = (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0, x: -300 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -300 }}
          transition={{ type: "spring", bounce: 0, duration: 0.4 }}
          className="fixed inset-0 z-[9999] bg-[#38251E] text-[#FAFAF8] flex flex-col md:hidden"
        >
          <div className="p-4 border-b border-[#C8A97E]/10 flex justify-between items-center bg-black/20">
            <div>
              <p className="text-[10px] font-black text-[#C8A97E]/70 uppercase tracking-[0.2em]">Salesperson Desk</p>
              <p className="text-sm font-bold text-[#FAFAF8] mt-1 tracking-wide">Khanderao Branch</p>
            </div>
            <button onClick={() => setIsOpen(false)} className="p-2 text-[#FAFAF8] hover:text-rose-400">
              <CloseSquare color="currentColor" className="w-6 h-6" />
            </button>
          </div>
          
          <div className="flex-1 overflow-y-auto py-6 px-4 space-y-2">
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link 
                  key={item.href} 
                  href={item.href}
                  onClick={() => setIsOpen(false)}
                  className={`flex items-center gap-3 p-3.5 rounded-xl font-bold transition-all duration-300 ${
                    isActive 
                      ? "bg-[#C8A97E] text-[#38251E] shadow-[0_4px_20px_rgba(200,169,126,0.3)]" 
                      : "text-[#FAFAF8]/70 hover:bg-white/5 hover:text-[#C8A97E]"
                  }`}
                >
                  <item.icon className="w-5 h-5 shrink-0" />
                  <span className="tracking-wide">{item.name}</span>
                  {(item as any).badge && (
                    <span className={`ml-auto px-2 py-0.5 rounded-full text-[10px] font-black shadow-sm ${isActive ? "bg-[#38251E] text-[#C8A97E]" : "bg-[#C8A97E]/20 text-[#C8A97E]"}`}>
                      {(item as any).badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>

          <div className="p-6 border-t border-[#C8A97E]/10 space-y-3 bg-black/10">
            <Link 
              href="/" 
              className="flex items-center gap-3 p-3.5 rounded-xl font-bold text-[#C8A97E] bg-[#C8A97E]/10 hover:bg-[#C8A97E]/20 transition-colors"
            >
              <Home2 color="currentColor" className="w-5 h-5 shrink-0" />
              Back to Website
            </Link>
            <button 
              onClick={() => { authSignOut("/login") }}
              className="flex items-center gap-3 p-3.5 rounded-xl font-bold text-rose-500 bg-rose-500/10 w-full hover:bg-rose-500/20 transition-colors"
            >
              <Logout color="currentColor" className="w-5 h-5 shrink-0" />
              Sign Out
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button onClick={() => setIsOpen(true)} className="md:hidden p-2 -ml-2 text-primary hover:bg-primary/10 rounded-lg transition-colors">
        <HambergerMenu color="currentColor" className="w-6 h-6" />
      </button>
      {mounted && createPortal(menu, document.body)}
    </>
  );
}
