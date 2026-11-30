import type { Locale } from "@/types/locale";

export const HERITAGE_SITES = ["mhepi-ajima", "nanak-math"] as const;
export type HeritageSite = (typeof HERITAGE_SITES)[number];

export interface PublishedContribution {
  id: string;
  site: HeritageSite;
  description: string;
  story: string;
  lang: Locale;
  contributor: string | null;
  createdAt: number;
  width: number;
  height: number;
}

export interface PendingContribution extends PublishedContribution {
  suggestion: string;
  anonymous: boolean;
  status: "pending" | "approved";
}
