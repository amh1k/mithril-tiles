"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

import { createMapCamera, type MapCamera } from "./map-camera";
import { MAP_HEIGHT, MAP_WIDTH } from "./map-places";
import { getMapPlace, subscribeToMapPlace } from "./use-map-place";

export { useMapPlace } from "./use-map-place";

/** The map behind every page. Mounted once, so it survives navigation. */
export function MapStage() {
  const planeRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let camera: MapCamera | null = null;

    // One frame later the page has named its place, so a page opened directly
    // starts there instead of flying in from home.
    const start = requestAnimationFrame(() => {
      if (
        planeRef.current &&
        imageRef.current &&
        canvasRef.current &&
        dimRef.current
      ) {
        camera = createMapCamera(
          {
            plane: planeRef.current,
            image: imageRef.current,
            canvas: canvasRef.current,
            dim: dimRef.current,
          },
          getMapPlace() ?? "home",
        );
      }
    });
    const unsubscribe = subscribeToMapPlace((place) => camera?.flyTo(place));

    return () => {
      cancelAnimationFrame(start);
      unsubscribe();
      camera?.destroy();
    };
  }, []);

  return (
    <div aria-hidden="true" className="map-stage">
      <div className="map-plane" ref={planeRef}>
        <Image
          alt=""
          className="map-img"
          draggable={false}
          height={MAP_HEIGHT}
          preload
          ref={imageRef}
          src="/images/middle-earth-map.jpg"
          unoptimized
          width={MAP_WIDTH}
        />
        <canvas className="map-ink" ref={canvasRef} />
      </div>
      <div className="map-dim" ref={dimRef} />
    </div>
  );
}
