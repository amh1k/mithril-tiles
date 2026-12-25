import { MapPlaceMarker } from "@/components/map/use-map-place";
import { Banner } from "@/components/ui/banner";
import { SealLink } from "@/components/ui/seal-button";

export default function NotFound() {
  return (
    <main className="screen">
      <MapPlaceMarker place="erebor" />
      <Banner logo>
        <h1 className="banner__title display">This place is not on the map</h1>
        <p className="banner__text">
          The address may be mistyped. Room codes have 4 to 12 letters and
          numbers.
        </p>
        <SealLink href="/">Go to the start</SealLink>
      </Banner>
    </main>
  );
}
