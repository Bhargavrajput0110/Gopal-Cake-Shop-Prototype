"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Refresh2 } from "iconsax-react";

const LeafletMapInner = dynamic(() => import("./LeafletMapInner"), {
  ssr: false,
  loading: () => (
    <div className="h-[300px] w-full flex items-center justify-center bg-rose-50 text-[var(--brand-deep-rose)] rounded-xl">
      <Refresh2 color="currentColor" className="w-6 h-6 animate-spin" />
    </div>
  ),
});

const BRANCH_PINS = [
  { name: "Uma Char Rasta (Main)", lat: 22.3025, lng: 73.2185 },
  { name: "Khanderao Market", lat: 22.29745, lng: 73.20194 },
  { name: "Factory Warasiya", lat: 22.3245, lng: 73.2115 },
  { name: "Ellora Park", lat: 22.3182, lng: 73.1610 },
];

let googleMapsLoaderPromise: Promise<any> | null = null;

function loadGoogleMapsApi(apiKey: string): Promise<any> {
  if (typeof window === "undefined") return Promise.reject(new Error("SSR"));
  if ((window as any).google?.maps) return Promise.resolve((window as any).google.maps);
  if (googleMapsLoaderPromise) return googleMapsLoaderPromise;

  googleMapsLoaderPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-google-maps-sdk="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve((window as any).google?.maps));
      existing.addEventListener("error", () => reject(new Error("Google Maps script failed")));
      return;
    }

    const script = document.createElement("script");
    script.dataset.googleMapsSdk = "true";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if ((window as any).google?.maps) {
        resolve((window as any).google.maps);
      } else {
        reject(new Error("Google Maps did not initialize"));
      }
    };
    script.onerror = () => reject(new Error("Failed to load Google Maps JS SDK"));
    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}

export default function GoogleMapInner({
  position,
  setPosition,
}: {
  position: { lat: number; lng: number } | null;
  setPosition: (pos: { lat: number; lng: number }) => void;
}) {
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || "";
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const setPositionRef = useRef(setPosition);
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">(apiKey ? "loading" : "fallback");

  useEffect(() => {
    setPositionRef.current = setPosition;
  }, [setPosition]);

  useEffect(() => {
    if (!apiKey) {
      setStatus("fallback");
      return;
    }

    let cancelled = false;
    loadGoogleMapsApi(apiKey)
      .then((gmaps) => {
        if (cancelled || !containerRef.current || !gmaps) return;

        const center = position || { lat: 22.3072, lng: 73.1812 };
        const map = new gmaps.Map(containerRef.current, {
          center,
          zoom: 14,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          clickableIcons: false,
          gestureHandling: "greedy",
        });
        mapRef.current = map;

        // Add gold branch pins for the 4 Gopal Cake Shop branches
        for (const b of BRANCH_PINS) {
          new gmaps.Marker({
            position: { lat: b.lat, lng: b.lng },
            map,
            title: `Gopal Cake Shop — ${b.name}`,
            icon: {
              path: gmaps.SymbolPath.CIRCLE,
              scale: 7,
              fillColor: "#C5A059",
              fillOpacity: 1,
              strokeColor: "#3E2723",
              strokeWeight: 2,
            },
          });
        }

        // Draggable customer delivery pin
        const marker = new gmaps.Marker({
          position: center,
          map,
          draggable: true,
          title: "Delivery Location",
          animation: gmaps.Animation.DROP,
        });
        markerRef.current = marker;

        map.addListener("click", (e: any) => {
          const lat = e.latLng?.lat();
          const lng = e.latLng?.lng();
          if (typeof lat === "number" && typeof lng === "number") {
            marker.setPosition({ lat, lng });
            setPositionRef.current({ lat, lng });
          }
        });

        marker.addListener("dragend", (e: any) => {
          const lat = e.latLng?.lat();
          const lng = e.latLng?.lng();
          if (typeof lat === "number" && typeof lng === "number") {
            setPositionRef.current({ lat, lng });
          }
        });

        setStatus("ready");
      })
      .catch((err) => {
        console.warn("[GoogleMapInner] Falling back to Leaflet:", err);
        if (!cancelled) setStatus("fallback");
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  // Smoothly pan & update marker when search/GPS changes position
  useEffect(() => {
    if (!position || !mapRef.current || !markerRef.current) return;
    markerRef.current.setPosition(position);
    mapRef.current.panTo(position);
  }, [position?.lat, position?.lng]);

  if (status === "fallback") {
    return <LeafletMapInner position={position} setPosition={setPosition} />;
  }

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />
      {status === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center bg-rose-50/90 text-[var(--brand-deep-rose)] z-10">
          <Refresh2 color="currentColor" className="w-6 h-6 animate-spin" />
        </div>
      )}
    </div>
  );
}

