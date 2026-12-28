import type { Metadata } from "next";

import { WasteView } from "@/components/waste/waste-view";

export const metadata: Metadata = { title: "Waste log" };

export default function WastePage() {
  return <WasteView />;
}