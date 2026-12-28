import type { Metadata } from "next";

import { LocationsView } from "@/components/admin/locations-view";

export const metadata: Metadata = { title: "Storage locations" };

export default function LocationsPage() {
  return <LocationsView />;
}