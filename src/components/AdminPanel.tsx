"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import type { Dictionary } from "@/lib/i18n";
import { HERITAGE_SITES, type HeritageSite, type PendingContribution } from "@/types/contribution";
import type { Locale } from "@/types/locale";

interface AdminPanelProps {
  lang: Locale;
  labels: Dictionary["adminPage"];
  siteNames: Partial<Record<HeritageSite, string>>;
}

type Status = "pending" | "approved";

const inputClass = "w-full rounded-lg border border-gold/60 bg-white px-3 py-2 text-ink focus-visible:outline-crimson";

function isContribution(value: unknown): value is PendingContribution {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    HERITAGE_SITES.some((site) => site === item.site) &&
    (item.lang === "en" || item.lang === "ne") &&
    typeof item.description === "string" &&
    typeof item.story === "string" &&
    typeof item.suggestion === "string" &&
    (typeof item.contributor === "string" || item.contributor === null) &&
    typeof item.anonymous === "boolean" &&
    typeof item.createdAt === "number" &&
    typeof item.width === "number" &&
    typeof item.height === "number" &&
    (item.status === "pending" || item.status === "approved")
  );
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  try {
    const data: unknown = await response.json();
    return data !== null && typeof data === "object" ? data as Record<string, unknown> : {};
  } catch (error) {
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}

export default function AdminPanel({ lang, labels, siteNames }: AdminPanelProps) {
  const [email, setEmail] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [status, setStatus] = useState<Status>("pending");
  const [items, setItems] = useState<PendingContribution[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const loadItems = useCallback(async (nextStatus: Status) => {
    setStatus(nextStatus);
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`/api/admin/submissions?status=${nextStatus}`, { cache: "no-store" });
      const data = await responseJson(response);
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice(labels.sessionExpired);
        return;
      }
      if (!response.ok || !Array.isArray(data) || !data.every(isContribution)) {
        setNotice(labels.requestError);
        return;
      }
      setItems(data);
    } catch {
      setNotice(labels.requestError);
    } finally {
      setBusy(false);
    }
  }, [labels.requestError, labels.sessionExpired]);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then(async (response) => ({ response, data: await responseJson(response) }))
      .then(({ response, data }) => {
        if (!active) return;
        if (response.status === 503) {
          setConfigured(false);
          return;
        }
        setConfigured(response.ok);
        if (data.authenticated === true && typeof data.email === "string") {
          setAuthenticated(true);
          setEmail(data.email);
          void loadItems("pending");
        }
      })
      .catch(() => {
        if (active) setConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [loadItems]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const data = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: data.get("email"), password: data.get("password") }),
      });
      const payload = await responseJson(response);
      if (!response.ok || payload.authenticated !== true || typeof payload.email !== "string") {
        setNotice(response.status === 503 ? labels.setupNotice : labels.loginError);
        return;
      }
      setEmail(payload.email);
      setAuthenticated(true);
      void loadItems("pending");
    } catch {
      setNotice(labels.loginError);
    } finally {
      setBusy(false);
    }
  }

  async function review(item: PendingContribution, decision: "approve" | "reject") {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`/api/admin/submissions/${encodeURIComponent(item.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice(labels.sessionExpired);
      } else if (!response.ok) {
        setNotice(labels.requestError);
      } else {
        setNotice(labels.reviewSaved);
        await loadItems(status);
      }
    } catch {
      setNotice(labels.requestError);
    } finally {
      setBusy(false);
    }
  }

  async function updateSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const response = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: data.get("currentPassword"),
          email: data.get("email"),
          confirmEmail: data.get("confirmEmail"),
          newPassword: data.get("newPassword"),
          confirmPassword: data.get("confirmPassword"),
        }),
      });
      const payload = await responseJson(response);
      if (response.status === 401) {
        setAuthenticated(false);
        setNotice(labels.sessionExpired);
      } else if (!response.ok || typeof payload.email !== "string") {
        setNotice(labels.requestError);
      } else {
        form.reset();
        setEmail(payload.email);
        setAuthenticated(false);
        setNotice(labels.settingsSaved);
      }
    } catch {
      setNotice(labels.requestError);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setAuthenticated(false);
      setItems([]);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 @2xl:py-12">
      <h1 className="text-3xl font-bold @2xl:text-4xl">{labels.title}</h1>
      <div aria-hidden="true" className="mt-3 mb-5 h-1 w-16 rounded-full bg-gold" />
      <p className="mb-8 max-w-2xl text-lg">{labels.intro}</p>

      {notice && <p role="status" className="mb-6 rounded-xl bg-sand px-4 py-3 font-medium text-brick">{notice}</p>}
      {configured === false && <p role="alert" className="mb-6 rounded-xl border border-gold/60 bg-sand px-4 py-3">{labels.setupNotice}</p>}

      {!authenticated ? (
        <form onSubmit={signIn} className="max-w-xl space-y-5 rounded-2xl bg-cream p-5 shadow-sm ring-1 ring-gold/50 @2xl:p-8">
          <div>
            <label htmlFor="admin-email" className="mb-1 block font-bold text-brick">{labels.email}</label>
            <input id="admin-email" name="email" type="email" autoComplete="username" required maxLength={254} className={inputClass} />
          </div>
          <div>
            <label htmlFor="admin-password" className="mb-1 block font-bold text-brick">{labels.password}</label>
            <input id="admin-password" name="password" type="password" autoComplete="current-password" required className={inputClass} />
          </div>
          <button type="submit" disabled={busy || configured === false} className="rounded-xl bg-crimson px-5 py-3 font-bold text-white hover:bg-brick disabled:opacity-60">
            {labels.signIn}
          </button>
        </form>
      ) : (
        <div className="space-y-8">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-sand p-4">
            <p className="break-all font-medium">{email}</p>
            <button type="button" disabled={busy} onClick={() => void signOut()} className="rounded-lg border border-crimson px-4 py-2 font-bold text-crimson hover:bg-crimson hover:text-white disabled:opacity-60">
              {labels.signOut}
            </button>
          </div>

          <section aria-labelledby="admin-reviews">
            <h2 id="admin-reviews" className="mb-4 text-2xl font-bold">{labels.title}</h2>
            <div role="tablist" aria-label={labels.title} className="mb-5 flex flex-wrap gap-2">
              {(["pending", "approved"] as const).map((next) => (
                <button key={next} type="button" role="tab" aria-selected={status === next} disabled={busy} onClick={() => void loadItems(next)} className={`rounded-full border px-4 py-2 font-bold ${status === next ? "border-crimson bg-crimson text-white" : "border-gold/60 bg-cream text-brick"}`}>
                  {next === "pending" ? labels.pending : labels.approved}
                </button>
              ))}
            </div>
            {busy && <p role="status" className="mb-4">{labels.pending}…</p>}
            {!busy && items.length === 0 && <p className="rounded-xl bg-cream p-5 ring-1 ring-gold/40">{labels.empty}</p>}
            <ul className="space-y-5">
              {items.map((item) => (
                <li key={item.id} className="grid gap-5 rounded-2xl bg-cream p-4 shadow-sm ring-1 ring-gold/50 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] @2xl:p-6">
                  <div>
                    <Image
                      src={`/api/admin/submissions/${encodeURIComponent(item.id)}/image`}
                      alt={item.description}
                      width={item.width}
                      height={item.height}
                      unoptimized
                      className="max-h-[28rem] w-full rounded-xl bg-sand object-contain"
                    />
                    <p className="mt-3 font-bold text-brick">{labels.site}: {siteNames[item.site] ?? item.site}</p>
                    <p className="mt-1 text-sm">{labels.submitted}: {new Date(item.createdAt * 1000).toLocaleString(lang === "ne" ? "ne-NP" : "en-US")}</p>
                    <p className="mt-1 text-sm">{labels.contributor}: {item.anonymous ? labels.anonymous : item.contributor || labels.anonymous}</p>
                  </div>
                  <div className="space-y-4">
                    <section>
                      <h3 className="font-bold text-brick">{labels.description}</h3>
                      <p className="whitespace-pre-wrap">{item.description}</p>
                    </section>
                    <section>
                      <h3 className="font-bold text-brick">{labels.story}</h3>
                      <p className="whitespace-pre-wrap">{item.story}</p>
                    </section>
                    {item.suggestion && (
                      <section>
                        <h3 className="font-bold text-brick">{labels.suggestion}</h3>
                        <p className="whitespace-pre-wrap">{item.suggestion}</p>
                      </section>
                    )}
                    <p className="text-sm text-brick">{labels.reviewInstructions}</p>
                    <div className="flex flex-wrap gap-3">
                      {status === "pending" && (
                        <button type="button" disabled={busy} onClick={() => void review(item, "approve")} className="rounded-lg bg-crimson px-4 py-2 font-bold text-white hover:bg-brick disabled:opacity-60">
                          {labels.approve}
                        </button>
                      )}
                      <button type="button" disabled={busy} onClick={() => void review(item, "reject")} className="rounded-lg border border-brick px-4 py-2 font-bold text-brick hover:bg-sand disabled:opacity-60">
                        {labels.reject}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="admin-settings" className="max-w-2xl rounded-2xl bg-cream p-5 shadow-sm ring-1 ring-gold/50 @2xl:p-8">
            <h2 id="admin-settings" className="mb-4 text-2xl font-bold">{labels.settings}</h2>
            <form onSubmit={updateSettings} className="space-y-5">
              <div>
                <label htmlFor="admin-new-email" className="mb-1 block font-bold text-brick">{labels.newEmail}</label>
                <input id="admin-new-email" name="email" type="email" autoComplete="email" maxLength={254} placeholder={email} className={inputClass} />
              </div>
              <div>
                <label htmlFor="admin-confirm-email" className="mb-1 block font-bold text-brick">{labels.confirmEmail}</label>
                <input id="admin-confirm-email" name="confirmEmail" type="email" autoComplete="off" maxLength={254} className={inputClass} />
              </div>
              <div>
                <label htmlFor="admin-new-password" className="mb-1 block font-bold text-brick">{labels.newPassword}</label>
                <input id="admin-new-password" name="newPassword" type="password" autoComplete="new-password" minLength={12} maxLength={256} className={inputClass} />
              </div>
              <div>
                <label htmlFor="admin-confirm-password" className="mb-1 block font-bold text-brick">{labels.confirmPassword}</label>
                <input id="admin-confirm-password" name="confirmPassword" type="password" autoComplete="new-password" maxLength={256} className={inputClass} />
              </div>
              <div>
                <label htmlFor="admin-current-password" className="mb-1 block font-bold text-brick">{labels.currentPassword}</label>
                <input id="admin-current-password" name="currentPassword" type="password" autoComplete="current-password" required className={inputClass} />
              </div>
              <button type="submit" disabled={busy} className="rounded-xl bg-crimson px-5 py-3 font-bold text-white hover:bg-brick disabled:opacity-60">
                {labels.saveSettings}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
