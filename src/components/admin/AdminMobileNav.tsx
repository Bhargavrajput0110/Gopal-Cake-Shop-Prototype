"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { HambergerMenu, CloseSquare, Logout, Home2 } from "iconsax-react";
import { motion, AnimatePresence } from "framer-motion";
import { signOut } from "next-auth/react";
import { authSignOut } from "@/lib/authUtils";
import { ADMIN_NAV_CONFIG } from "@/components/navigation/nav-configs";

export function AdminMobileNav() {
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const navItems = ADMIN_NAV_CONFIG.nav[0].items;

  return (
    <>
      <button onClick={() => setIsOpen(true)} className="md:hidden p-2 -ml-2 text-primary hover:bg-primary/10 rounded-lg transition-colors">
        <HambergerMenu color="currentColor" className="w-6 h-6" />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, x: -300 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -300 }}
            transition={{ type: "spring", bounce: 0, duration: 0.4 }}
            className="fixed inset-0 z-[9999] bg-[#FCF9F2] dark:bg-[#2D1E17] flex flex-col md:hidden"
          >
            <div className="p-4 border-b border-border flex justify-between items-center bg-secondary/20">
              <div>
                <p className="text-xs font-black text-primary uppercase tracking-[0.2em]">Command Centre</p>
                <p className="text-sm font-bold text-foreground mt-1 tracking-wide">Owner / Admin</p>
              </div>
              <button onClick={() => setIsOpen(false)} className="p-2 text-foreground hover:text-rose-500">
                <CloseSquare color="currentColor" className="w-6 h-6" />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto py-6 px-4 space-y-2">
              {navItems.map((item) => {
                const isActive = pathname === item.href || (item.href !== "/admin" && pathname?.startsWith(item.href));
                return (
                  <Link 
                    key={item.href} 
                    href={item.href}
                    onClick={() => setIsOpen(false)}
                    className={`flex items-center gap-3 p-3.5 rounded-xl font-bold transition-all duration-300 ${
                      isActive 
                        ? "bg-primary text-primary-foreground shadow-md" 
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <item.icon className="w-5 h-5 shrink-0" />
                    <span className="tracking-wide">{item.name}</span>
                    {item.badge && (
                      <span className={`ml-auto px-2 py-0.5 rounded-full text-[10px] font-black shadow-sm ${isActive ? "bg-white text-primary" : "bg-primary/10 text-primary"}`}>
                        {item.badge}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>

            <div className="p-6 border-t border-border space-y-3 bg-secondary/10">
              <Link 
                href="/" 
                className="flex items-center gap-3 p-3.5 rounded-xl font-bold text-primary bg-primary/10 hover:bg-primary/20 transition-colors"
              >
                <Home2 color="currentColor" className="w-5 h-5 shrink-0" />
                Back to Website
              </Link>
              <button 
                onClick={async () => {
                  await authSignOut("/login");
                }}
                className="flex items-center gap-3 p-3.5 rounded-xl font-bold text-rose-500 bg-rose-500/10 w-full hover:bg-rose-500/20 transition-colors cursor-pointer"
              >
                <Logout color="currentColor" className="w-5 h-5 shrink-0" />
                Sign Out
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
