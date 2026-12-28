"use client";

/**
 * Maps nav icon keys to the inline SVG components. Kept separate from
 * `nav-config.ts` so the config stays a plain data module.
 */

import type { ComponentProps } from "react";

import {
  IconBell,
  IconBox,
  IconBuilding,
  IconChart,
  IconDocument,
  IconFlame,
  IconLayers,
  IconMapPin,
  IconSettings,
  IconTruck,
  IconUsers,
  IconArrowLeftRight,
  IconDashboard,
} from "@/components/ui/icons";

const ICONS: Record<string, (props: ComponentProps<"svg">) => React.ReactElement> = {
  dashboard: IconDashboard,
  box: IconBox,
  layers: IconLayers,
  truck: IconTruck,
  document: IconDocument,
  chart: IconChart,
  users: IconUsers,
  settings: IconSettings,
  bell: IconBell,
  building: IconBuilding,
  mapPin: IconMapPin,
  flame: IconFlame,
  arrowLeftRight: IconArrowLeftRight,
};

export function NavIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? IconBox;
  return <Icon className={className} />;
}