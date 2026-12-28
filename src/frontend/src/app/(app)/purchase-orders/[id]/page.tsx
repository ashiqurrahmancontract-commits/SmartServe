import type { Metadata } from "next";

import { PoDetailView } from "@/components/procurement/po-detail-view";

export const metadata: Metadata = { title: "Purchase order" };

/**
 * This route is dynamic (`[id]`) with no `generateStaticParams`, and the auth
 * guard reads `usePathname()` — a client hook that is only available at
 * runtime. Declaring the route non-instant tells Next to render it on demand
 * instead of attempting to prerender it.
 */
export const instant = false;

/**
 * `params` is a Promise in Next.js 16 App Router. Typed structurally rather
 * than via the generated `PageProps<...>` helper so this file typechecks
 * independently of the `.next/types` build artifacts being up to date.
 */
export default async function PurchaseOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PoDetailView poId={id} />;
}