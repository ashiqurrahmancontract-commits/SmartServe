import type { Metadata } from "next";

import { SuppliersView } from "@/components/procurement/suppliers-view";

export const metadata: Metadata = { title: "Suppliers" };

export default function SuppliersPage() {
  return <SuppliersView />;
}