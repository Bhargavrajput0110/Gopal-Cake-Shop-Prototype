"use client";

import * as React from "react";
import { SearchNormal1, CloseSquare, ArrowDown2 } from "iconsax-react";
import { ALL_FLAVOURS } from "@/lib/flavours";

interface SearchableFlavourPickerProps {
  value: string;
  onChange: (flavourName: string) => void;
  placeholder?: string;
  hasError?: boolean;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export function SearchableFlavourPicker({
  value,
  onChange,
  placeholder = "Search or select flavour (e.g. Swiss, Truffle)...",
  hasError = false,
  allowEmpty = false,
  emptyLabel = "Standard Flavor",
}: SearchableFlavourPickerProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const containerRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  React.useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 30);
    } else {
      setQuery("");
    }
  }, [open]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_FLAVOURS;
    return ALL_FLAVOURS.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        (f.category && f.category.toLowerCase().includes(q)) ||
        (f.id && f.id.toLowerCase().includes(q))
    );
  }, [query]);

  const selectedObj = React.useMemo(
    () => ALL_FLAVOURS.find((f) => f.name.toLowerCase() === (value || "").toLowerCase()),
    [value]
  );

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 bg-background border rounded-lg text-sm text-left transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/40 ${
          hasError
            ? "border-rose-500 ring-2 ring-rose-500/20"
            : open
            ? "border-primary ring-2 ring-primary/20"
            : "border-input"
        }`}
      >
        <span className={`truncate ${value ? "font-bold text-foreground" : "text-muted-foreground"}`}>
          {value
            ? `${value}${selectedObj?.surchargePerHalfKg ? ` (+₹${selectedObj.surchargePerHalfKg}/500g)` : ""}`
            : allowEmpty
            ? emptyLabel
            : "Select a Flavor (Required)"}
        </span>
        <ArrowDown2
          size={16}
          color="currentColor"
          className={`shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1.5 z-[120] bg-white dark:bg-zinc-900 border border-border rounded-xl shadow-2xl overflow-hidden">
          {/* Search Input */}
          <div className="p-2 border-b border-border bg-muted/30 flex items-center gap-2">
            <SearchNormal1 size={16} color="currentColor" className="text-muted-foreground shrink-0 ml-1" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-muted-foreground/70"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
                aria-label="Clear flavour search"
              >
                <CloseSquare size={16} color="currentColor" />
              </button>
            )}
          </div>

          {/* Filtered List */}
          <div className="max-h-56 overflow-y-auto divide-y divide-border/40" data-lenis-prevent>
            {allowEmpty && !query && (
              <button
                type="button"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
                className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between hover:bg-amber-50/70 transition-colors cursor-pointer ${
                  !value ? "bg-primary/10 text-primary" : "text-muted-foreground"
                }`}
              >
                <span>{emptyLabel}</span>
              </button>
            )}

            {filtered.length === 0 ? (
              <div className="p-4 text-center text-xs text-muted-foreground space-y-2">
                <p>No flavour matching &quot;{query}&quot;</p>
                <button
                  type="button"
                  onClick={() => {
                    onChange(query.trim());
                    setOpen(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-bold cursor-pointer"
                >
                  Use &quot;{query.trim()}&quot;
                </button>
              </div>
            ) : (
              filtered.map((f, i) => {
                const isSelected = value.toLowerCase() === f.name.toLowerCase();
                return (
                  <button
                    key={`${f.id}-${i}`}
                    type="button"
                    onClick={() => {
                      onChange(f.name);
                      setOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-sm flex items-center justify-between gap-2 hover:bg-amber-50/80 transition-colors cursor-pointer ${
                      isSelected ? "bg-primary/10 text-primary font-black" : "text-foreground font-medium"
                    }`}
                  >
                    <span className="truncate">{f.name}</span>
                    {f.surchargePerHalfKg ? (
                      <span className="text-[11px] font-bold text-amber-700 bg-amber-100/80 px-2 py-0.5 rounded-full shrink-0">
                        +₹{f.surchargePerHalfKg}/500g
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

