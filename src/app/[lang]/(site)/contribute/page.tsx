import type { Metadata } from "next";
import { notFound } from "next/navigation";

import ContributionForm from "@/components/ContributionForm";
import { getHeritageList } from "@/lib/content";
import { getDictionary, isLocale } from "@/lib/i18n";
export async function generateMetadata({ params }: PageProps<"/[lang]/contribute">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLocale(lang)) return {};
  const dict = getDictionary(lang);
  return {
    title: dict.contributePage.title,
    description: dict.contributePage.intro,
    alternates: { languages: { en: "/en/contribute/", ne: "/ne/contribute/" } },
  };
}

export default async function ContributePage({ params }: PageProps<"/[lang]/contribute">) {
  const { lang } = await params;
  if (!isLocale(lang)) notFound();

  const dict = getDictionary(lang);
  const sites = getHeritageList(lang).map((heritage) => ({
    slug: heritage.slug,
    name: lang === "ne" ? heritage.nameNe : heritage.name,
  }));

  return <ContributionForm lang={lang} sites={sites} labels={dict.contributePage} />;
}
