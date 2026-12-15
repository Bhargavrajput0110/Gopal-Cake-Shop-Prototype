"use client";

import { useState, useEffect, useMemo } from "react";
import { getActiveFlavours, type Flavour } from "@/lib/flavours";

export interface PublicStoreSettings {
  maintenance_mode: boolean;
  mango_fusion_active: boolean;
  strawberry_fusion_active: boolean;
  delivery_radius_km: number;
  flat_delivery_fee: number;
  free_delivery_threshold: number;
  accept_cod: boolean;
  advance_payment_percentage: number;
  couponEnabled: boolean;
}

const DEFAULT_SETTINGS: PublicStoreSettings = {
  maintenance_mode: false,
  mango_fusion_active: false,
  strawberry_fusion_active: false,
  delivery_radius_km: 20,
  flat_delivery_fee: 100,
  free_delivery_threshold: 0,
  accept_cod: false,
  advance_payment_percentage: 50,
  couponEnabled: true,
};

let cachedSettings: PublicStoreSettings | null = null;
let cachedAt = 0;
let inFlightPromise: Promise<PublicStoreSettings> | null = null;
const CACHE_TTL_MS = 30_000;

async function fetchPublicSettings(): Promise<PublicStoreSettings> {
  const now = Date.now();
  if (cachedSettings && now - cachedAt < CACHE_TTL_MS) {
    return cachedSettings;
  }
  if (!inFlightPromise) {
    inFlightPromise = fetch("/api/v1/public/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const next: PublicStoreSettings = {
          ...DEFAULT_SETTINGS,
          ...(json?.data || {}),
        };
        cachedSettings = next;
        cachedAt = Date.now();
        return next;
      })
      .catch(() => cachedSettings || DEFAULT_SETTINGS)
      .finally(() => {
        inFlightPromise = null;
      });
  }
  return inFlightPromise;
}

export function usePublicStoreSettings(): PublicStoreSettings {
  const [settings, setSettings] = useState<PublicStoreSettings>(cachedSettings || DEFAULT_SETTINGS);

  useEffect(() => {
    let active = true;
    fetchPublicSettings().then((s) => {
      if (active) setSettings(s);
    });
    return () => {
      active = false;
    };
  }, []);

  return settings;
}

export function useActiveFlavours(): Flavour[] {
  const settings = usePublicStoreSettings();
  return useMemo(
    () =>
      getActiveFlavours({
        mangoFusionActive: settings.mango_fusion_active,
        strawberryFusionActive: settings.strawberry_fusion_active,
      }),
    [settings.mango_fusion_active, settings.strawberry_fusion_active]
  );
}

