import type { Metadata } from "next";

import { PurchaseOrdersView } from "@/components/procurement/purchase-orders-view";

export const metadata: Metadata = { title: "Purchase orders" };

export default function PurchaseOrdersPage() {
  return <PurchaseOrdersView />;
}