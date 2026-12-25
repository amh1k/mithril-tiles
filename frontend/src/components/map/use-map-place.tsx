"use client";

import { useEffect } from "react";

import type { MapPlace } from "./map-places";

type Listener = (place: MapPlace) => void;

// The stage lives in the root layout and the screens below it, on the other
// side of server components, so they meet in this module. Client only.
let currentPlace: MapPlace | null = null;
const listeners = new Set<Listener>();

/** Tells the map behind the page which place this screen belongs to. */
export function useMapPlace(place: MapPlace) {
  useEffect(() => {
    currentPlace = place;
    listeners.forEach((listener) => listener(place));
  }, [place]);
}

/** The same for screens rendered on the server. */
export function MapPlaceMarker({ place }: { place: MapPlace }) {
  useMapPlace(place);
  return null;
}

export function getMapPlace(): MapPlace | null {
  return currentPlace;
}

export function subscribeToMapPlace(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
