import type { Metadata } from "next";

import { BatchesView } from "@/components/inventory/batches-view";

export const metadata: Metadata = { title: "Batches" };

export default function BatchesPage() {
  return <BatchesView />;
}
