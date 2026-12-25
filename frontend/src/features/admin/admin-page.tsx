import Link from "next/link";
import type { ReactNode } from "react";

import { MapPlaceMarker } from "@/components/map/use-map-place";

type AdminPageProps = {
  title: string;
  description: string;
  back: { href: string; label: string };
  children: ReactNode;
};

/** The sheet all admin pages are written on. */
export function AdminPage({
  back,
  children,
  description,
  title,
}: AdminPageProps) {
  return (
    <main className="screen admin">
      <MapPlaceMarker place="erebor" />
      <div className="panel admin__sheet">
        <header>
          <Link className="text-link" href={back.href}>
            {back.label}
          </Link>
          <h1 className="admin__title display">{title}</h1>
          <p className="muted">{description}</p>
        </header>
        {children}
      </div>
    </main>
  );
}
