import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminPanel from "@/components/AdminPanel";
import { getHeritageList } from "@/lib/content";
import { getDictionary, isLocale } from "@/lib/i18n";
import type { HeritageSite } from "@/types/contribution";

export async function generateMetadata({ params }: PageProps<"/[lang]/admin">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const dict = getDictionary(lang);
  return {
    title: dict.adminPage.title,
    description: dict.adminPage.intro,
    robots: { index: false, follow: false },
    alternates: { languages: { en: "/en/admin/", ne: "/ne/admin/" } },
  };
}

export default async function AdminPage({ params }: PageProps<"/[lang]/admin">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();

  const sites = getHeritageList(lang);
  const siteNames = Object.fromEntries(
    sites.map((heritage) => [heritage.slug, lang === "ne" ? heritage.nameNe : heritage.name]),
  ) satisfies Partial<Record<HeritageSite, string>>;

  return <AdminPanel lang={lang} labels={getDictionary(lang).adminPage} siteNames={siteNames} />;
}
