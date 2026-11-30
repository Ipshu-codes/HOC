"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { COMMUNITY_IMAGE_MAX_BYTES, COMMUNITY_IMAGE_MAX_EDGE } from "@/lib/community-image";
import type { Dictionary } from "@/lib/i18n";
import type { HeritageSite } from "@/types/contribution";
import type { Locale } from "@/types/locale";

interface ContributionFormProps {
  lang: Locale;
  sites: { slug: HeritageSite; name: string }[];
  labels: Dictionary["contributePage"];
}

const SOURCE_IMAGE_MAX_BYTES = 12 * 1024 * 1024;
const fieldClass = "w-full rounded-lg border border-gold/60 bg-white px-3 py-2 text-ink focus-visible:outline-crimson";

async function preparePhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/") || file.size > SOURCE_IMAGE_MAX_BYTES) {
    throw new Error("invalid-photo");
  }
  const image = await createImageBitmap(file);
  const scale = Math.min(1, COMMUNITY_IMAGE_MAX_EDGE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas-unavailable");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const photo = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/webp", 0.84);
  });
  if (!photo || photo.type !== "image/webp" || photo.size > COMMUNITY_IMAGE_MAX_BYTES) {
    throw new Error("unsupported-photo");
  }
  return photo;
}

export default function ContributionForm({ lang, sites, labels }: ContributionFormProps) {
  const [anonymous, setAnonymous] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<"idle" | "success" | "error">("idle");
  const [photoError, setPhotoError] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult("idle");
    setPhotoError(false);
    setSending(true);

    try {
      const form = event.currentTarget;
      const data = new FormData(form);
      const selectedPhoto = data.get("photo");
      if (!(selectedPhoto instanceof File) || selectedPhoto.size === 0) {
        setPhotoError(true);
        setResult("error");
        return;
      }

      const photo = await preparePhoto(selectedPhoto);
      data.set("photo", photo, "contribution.webp");
      data.set("anonymous", String(anonymous));
      data.set("lang", lang);
      data.set("consent", String(data.get("consent") === "on"));
      const response = await fetch("/api/submissions", { method: "POST", body: data });
      if (!response.ok) {
        setResult("error");
        return;
      }
      form.reset();
      setAnonymous(false);
      setResult("success");
    } catch (error) {
      if (error instanceof Error && (error.message === "invalid-photo" || error.message === "unsupported-photo" || error.message === "canvas-unavailable")) {
        setPhotoError(true);
      }
      setResult("error");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 @2xl:py-12">
      <h1 className="text-3xl font-bold @2xl:text-4xl">{labels.title}</h1>
      <div aria-hidden="true" className="mt-3 mb-5 h-1 w-16 rounded-full bg-gold" />
      <p className="mb-6 max-w-2xl text-lg">{labels.intro}</p>
      <p className="mb-8 rounded-xl border border-gold/50 bg-sand px-4 py-3">{labels.reviewNotice}</p>

      <form className="space-y-6 rounded-2xl bg-cream p-5 shadow-sm ring-1 ring-gold/50 @2xl:p-8" onSubmit={submit}>
        <div>
          <label htmlFor="contribution-site" className="mb-1 block font-bold text-brick">{labels.site}</label>
          <select id="contribution-site" name="site" className={fieldClass} required>
            {sites.map((site) => <option key={site.slug} value={site.slug}>{site.name}</option>)}
          </select>
        </div>

        <div>
          <label htmlFor="contribution-photo" className="mb-1 block font-bold text-brick">{labels.photo}</label>
          <input id="contribution-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" required className={`${fieldClass} file:mr-3 file:rounded-md file:border-0 file:bg-crimson file:px-3 file:py-2 file:font-bold file:text-white`} />
          <p className="mt-2 text-sm">{labels.photoHelp}</p>
        </div>

        <div>
          <label htmlFor="contribution-description" className="mb-1 block font-bold text-brick">{labels.description}</label>
          <textarea id="contribution-description" name="description" rows={3} minLength={8} maxLength={400} required className={fieldClass} />
        </div>

        <div>
          <label htmlFor="contribution-story" className="mb-1 block font-bold text-brick">{labels.story}</label>
          <textarea id="contribution-story" name="story" rows={6} minLength={20} maxLength={3000} required className={fieldClass} />
        </div>

        <div>
          <label htmlFor="contribution-suggestion" className="mb-1 block font-bold text-brick">{labels.suggestion}</label>
          <textarea id="contribution-suggestion" name="suggestion" rows={3} maxLength={1000} className={fieldClass} />
        </div>

        <div>
          <label htmlFor="contribution-name" className="mb-1 block font-bold text-brick">{labels.name}</label>
          <input id="contribution-name" name="name" type="text" maxLength={80} disabled={anonymous} className={fieldClass} />
        </div>

        <label className="flex items-start gap-3">
          <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.currentTarget.checked)} className="mt-1 size-4 accent-crimson" />
          <span>{labels.anonymous}</span>
        </label>

        <label className="flex items-start gap-3">
          <input name="consent" type="checkbox" required className="mt-1 size-4 accent-crimson" />
          <span>{labels.consent}</span>
        </label>

        <div aria-live="polite" className="space-y-3">
          {result === "success" && <p role="status" className="rounded-lg bg-sand px-4 py-3 font-medium text-brick">{labels.success}</p>}
          {result === "error" && (
            <p role="alert" className="rounded-lg bg-sand px-4 py-3 font-medium text-brick">
              {photoError ? labels.photoHelp : labels.error}
            </p>
          )}
        </div>

        <button type="submit" disabled={sending} className="w-full rounded-xl bg-crimson px-5 py-3 font-bold text-white transition-colors hover:bg-brick disabled:cursor-wait disabled:opacity-60 sm:w-auto">
          {sending ? labels.sending : labels.submit}
        </button>
      </form>

      <Link href={`/${lang}/gallery/`} prefetch={false} className="mt-6 inline-block font-bold text-crimson hover:text-brick">
        ← {labels.backToGallery}
      </Link>
    </div>
  );
}
