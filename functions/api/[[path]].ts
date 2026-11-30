import { COMMUNITY_IMAGE_MAX_BYTES, inspectWebp } from "../../src/lib/community-image";
import { HERITAGE_SITES, type HeritageSite, type PendingContribution, type PublishedContribution } from "../../src/types/contribution";
import type { Locale } from "../../src/types/locale";

interface DatabaseResult {
  success: boolean;
  meta: { changes: number };
}

interface PreparedStatement {
  bind(...values: (string | number | null | Uint8Array)[]): PreparedStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<DatabaseResult>;
}

interface Database {
  prepare(query: string): PreparedStatement;
}

interface StoredObject {
  body: ReadableStream;
  httpMetadata?: { contentType?: string };
}

interface ObjectBucket {
  get(key: string): Promise<StoredObject | null>;
  put(key: string, value: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
  delete(key: string): Promise<void>;
}

interface Environment {
  DB?: Database;
  PHOTOS?: ObjectBucket;
  ADMIN_EMAIL?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
}

interface RequestContext {
  request: Request;
  env: Environment;
  params: Record<string, string | string[]>;
}

interface AdminRecord {
  email: string;
  password_hash: string;
  session_version: string;
}

interface SubmissionRecord {
  id: string;
  site: HeritageSite;
  lang: Locale;
  description: string;
  story: string;
  suggestion: string;
  contributor: string | null;
  anonymous: number;
  object_key: string;
  image_width: number;
  image_height: number;
  status: "pending" | "approved" | "rejected";
  created_at: number;
}

const SESSION_COOKIE = "ward16_admin";
const SESSION_SECONDS = 8 * 60 * 60;
const LOGIN_WINDOW_SECONDS = 15 * 60;
const SUBMISSION_WINDOW_SECONDS = 24 * 60 * 60;
const MAX_UPLOAD_REQUEST_BYTES = COMMUNITY_IMAGE_MAX_BYTES + 100_000;
const PASSWORD_ITERATIONS = 310_000;

function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

function failure(message: string, status: number): Response {
  return json({ error: message }, status);
}

function requireDatabase(env: Environment): Database | null {
  return env.DB ?? null;
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.length);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function base64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  try {
    return fromBase64(padded);
  } catch (error) {
    if (error instanceof DOMException || error instanceof TypeError) return null;
    throw error;
  }
}

async function hmac(secret: string, value: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", arrayBuffer(utf8(secret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, arrayBuffer(utf8(value))));
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", arrayBuffer(utf8(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: arrayBuffer(salt), iterations: PASSWORD_ITERATIONS }, key, 256);
  return `pbkdf2$${PASSWORD_ITERATIONS}$${toBase64(salt)}$${toBase64(new Uint8Array(bits))}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algorithm, iterationsText, saltText, expectedText] = stored.split("$");
  const iterations = Number(iterationsText);
  if (algorithm !== "pbkdf2" || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) return false;
  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = fromBase64(saltText);
    expected = fromBase64(expectedText);
  } catch (error) {
    if (error instanceof DOMException || error instanceof TypeError) return false;
    throw error;
  }
  const key = await crypto.subtle.importKey("raw", arrayBuffer(utf8(password)), "PBKDF2", false, ["deriveBits"]);
  const actual = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: arrayBuffer(salt), iterations }, key, expected.length * 8));
  if (actual.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < actual.length; index += 1) difference |= actual[index] ^ expected[index];
  return difference === 0;
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index];
  return difference === 0;
}

async function bootstrapAdmin(db: Database, env: Environment): Promise<AdminRecord | null> {
  const existing = await db.prepare("SELECT email, password_hash, session_version FROM admins WHERE id = 1").first<AdminRecord>();
  if (existing) return existing;
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  if (!email || !password || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 12 || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
    return null;
  }
  const passwordHash = await hashPassword(password);
  await db
    .prepare("INSERT OR IGNORE INTO admins (id, email, password_hash, session_version) VALUES (1, ?, ?, ?)")
    .bind(email, passwordHash, crypto.randomUUID())
    .run();
  return db.prepare("SELECT email, password_hash, session_version FROM admins WHERE id = 1").first<AdminRecord>();
}

function cookieValue(request: Request): string | null {
  const entry = request.headers.get("Cookie")?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return entry ? entry.slice(SESSION_COOKIE.length + 1) : null;
}

async function validSession(request: Request, env: Environment, admin: AdminRecord): Promise<boolean> {
  const secret = env.SESSION_SECRET;
  const token = cookieValue(request);
  if (!secret || secret.length < 32 || !token) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return false;
  const payloadBytes = decodeBase64Url(payload);
  const givenSignature = decodeBase64Url(signature);
  if (!payloadBytes || !givenSignature) return false;
  const expectedSignature = await hmac(secret, payload);
  if (!constantTimeEqual(givenSignature, expectedSignature)) return false;
  const fields = new TextDecoder().decode(payloadBytes).split("|");
  const expiry = Number(fields[1]);
  return fields.length === 3 && fields[0] === "v1" && fields[2] === admin.session_version && Number.isInteger(expiry) && expiry > Date.now() / 1000;
}

async function issueSession(admin: AdminRecord, secret: string): Promise<string> {
  const expiry = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = base64Url(utf8(`v1|${expiry}|${admin.session_version}`));
  const signature = base64Url(await hmac(secret, payload));
  return `${SESSION_COOKIE}=${payload}.${signature}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  return origin === new URL(request.url).origin && (fetchSite === null || fetchSite === "same-origin");
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return null;
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && (!Number.isInteger(Number(contentLength)) || Number(contentLength) < 1 || Number(contentLength) > 8_192)) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > 8_192) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  if (total === 0) return null;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return null;
    throw error;
  }
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

async function requestKey(secret: string, request: Request, purpose: string): Promise<string> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "unknown";
  return base64Url(await hmac(secret, `${purpose}:${ip}`));
}

async function isRateLimited(db: Database, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare("SELECT count, window_start FROM request_limits WHERE key = ?").bind(key).first<{ count: number; window_start: number }>();
  return Boolean(row && row.window_start + windowSeconds > now && row.count >= limit);
}

async function recordAttempt(db: Database, key: string, windowSeconds: number): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("DELETE FROM request_limits WHERE window_start < ?").bind(now - SUBMISSION_WINDOW_SECONDS).run();
  const row = await db.prepare("SELECT count, window_start FROM request_limits WHERE key = ?").bind(key).first<{ count: number; window_start: number }>();
  if (!row || row.window_start + windowSeconds <= now) {
    await db.prepare("INSERT OR REPLACE INTO request_limits (key, count, window_start) VALUES (?, 1, ?)").bind(key, now).run();
  } else {
    await db.prepare("UPDATE request_limits SET count = count + 1 WHERE key = ?").bind(key).run();
  }
}

async function requireAdmin(request: Request, env: Environment, db: Database): Promise<AdminRecord | null> {
  const admin = await bootstrapAdmin(db, env);
  if (!admin || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return null;
  return (await validSession(request, env, admin)) ? admin : null;
}

function publishedPayload(row: SubmissionRecord): PublishedContribution {
  return {
    id: row.id,
    site: row.site,
    description: row.description,
    story: row.story,
    lang: row.lang,
    contributor: row.contributor,
    createdAt: row.created_at,
    width: row.image_width,
    height: row.image_height,
  };
}

function pendingPayload(row: SubmissionRecord): PendingContribution {
  return {
    ...publishedPayload(row),
    suggestion: row.suggestion,
    anonymous: row.anonymous === 1,
    status: row.status === "approved" ? "approved" : "pending",
  };
}

async function serveImage(bucket: ObjectBucket | undefined, key: string, cache: string): Promise<Response> {
  if (!bucket) return failure("Photo storage is not configured.", 503);
  const image = await bucket.get(key);
  if (!image) return failure("Photo not found.", 404);
  return new Response(image.body, {
    headers: {
      "Content-Type": image.httpMetadata?.contentType ?? "image/webp",
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}

async function handleLogin(request: Request, env: Environment, db: Database): Promise<Response> {
  if (!sameOrigin(request)) return failure("Request origin was not accepted.", 403);
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return failure("Admin authentication is not configured.", 503);
  const data = await readJson(request);
  if (typeof data?.email !== "string" || typeof data.password !== "string" || data.email.length > 254 || data.password.length > 256) return failure("Enter your admin email and password.", 400);
  const key = await requestKey(env.SESSION_SECRET, request, "login");
  if (await isRateLimited(db, key, 5, LOGIN_WINDOW_SECONDS)) return failure("Too many sign-in attempts. Try again later.", 429);

  const admin = await bootstrapAdmin(db, env);
  const email = data.email.trim().toLowerCase();
  const accepted = admin ? await verifyPassword(data.password, admin.password_hash) : false;
  if (!admin || email !== admin.email || !accepted) {
    await recordAttempt(db, key, LOGIN_WINDOW_SECONDS);
    return failure("The email or password is not correct.", 401);
  }

  await db.prepare("DELETE FROM request_limits WHERE key = ?").bind(key).run();
  return json({ authenticated: true, email: admin.email }, 200, { "Set-Cookie": await issueSession(admin, env.SESSION_SECRET) });
}

async function handleSubmission(request: Request, env: Environment, db: Database): Promise<Response> {
  const secret = env.SESSION_SECRET;
  if (!secret || secret.length < 32) return failure("Submissions are not configured yet.", 503);
  if (!sameOrigin(request)) return failure("Request origin was not accepted.", 403);
  const length = Number(request.headers.get("Content-Length"));
  if (!Number.isInteger(length) || length < 1 || length > MAX_UPLOAD_REQUEST_BYTES) return failure("The upload is too large.", 413);
  const key = await requestKey(secret, request, "submission");
  if (await isRateLimited(db, key, 3, SUBMISSION_WINDOW_SECONDS)) return failure("You have reached the daily submission limit.", 429);
  await recordAttempt(db, key, SUBMISSION_WINDOW_SECONDS);

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    if (error instanceof TypeError || error instanceof DOMException) return failure("The submission form could not be read.", 400);
    throw error;
  }
  const site = form.get("site");
  const lang = form.get("lang");
  const description = form.get("description");
  const story = form.get("story");
  const suggestion = form.get("suggestion");
  const name = form.get("name");
  const anonymous = form.get("anonymous");
  const consent = form.get("consent");
  const photo = form.get("photo");

  if (
    typeof site !== "string" ||
    !HERITAGE_SITES.some((heritageSite) => heritageSite === site) ||
    (lang !== "en" && lang !== "ne") ||
    typeof description !== "string" ||
    description.trim().length < 8 ||
    description.length > 400 ||
    typeof story !== "string" ||
    story.trim().length < 20 ||
    story.length > 3_000 ||
    typeof suggestion !== "string" ||
    suggestion.length > 1_000 ||
    typeof name !== "string" ||
    name.length > 80 ||
    (anonymous !== "true" && anonymous !== "false") ||
    consent !== "true" ||
    !(photo instanceof File) ||
    photo.size > COMMUNITY_IMAGE_MAX_BYTES ||
    photo.type !== "image/webp"
  ) {
    return failure("Check the photo, description and required consent fields.", 400);
  }

  const imageBytes = new Uint8Array(await photo.arrayBuffer());
  const dimensions = inspectWebp(imageBytes);
  if (!dimensions) return failure("The photo must be a clean WebP image no larger than 1920 pixels per side.", 400);

  const id = crypto.randomUUID();
  const objectKey = `submissions/${id}.webp`;
  const isAnonymous = anonymous === "true" || name.trim().length === 0;
  if (!env.PHOTOS) return failure("Photo storage is not configured.", 503);
  await env.PHOTOS.put(objectKey, imageBytes, { httpMetadata: { contentType: "image/webp" } });
  try {
    await db
      .prepare(
        `INSERT INTO submissions
         (id, site, lang, description, story, suggestion, contributor, anonymous, object_key, image_width, image_height, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(
        id,
        site,
        lang,
        description.trim(),
        story.trim(),
        suggestion.trim(),
        isAnonymous ? null : name.trim(),
        isAnonymous ? 1 : 0,
        objectKey,
        dimensions.width,
        dimensions.height,
        Math.floor(Date.now() / 1000),
      )
      .run();
  } catch (error) {
    await env.PHOTOS.delete(objectKey);
    throw error;
  }
  return json({ submitted: true }, 201);
}

async function handleReview(request: Request, env: Environment, db: Database, id: string): Promise<Response> {
  if (!sameOrigin(request)) return failure("Request origin was not accepted.", 403);
  if (!(await requireAdmin(request, env, db))) return failure("Sign in to review submissions.", 401);
  const data = await readJson(request);
  if (data?.decision !== "approve" && data?.decision !== "reject") return failure("Choose approve or reject.", 400);
  const row = await db.prepare("SELECT object_key, status FROM submissions WHERE id = ?").bind(id).first<{ object_key: string; status: string }>();
  if (!row || row.status === "rejected") return failure("This submission is no longer available.", 404);

  if (data.decision === "approve") {
    const result = await db
      .prepare("UPDATE submissions SET status = 'approved', reviewed_at = ? WHERE id = ? AND status = 'pending'")
      .bind(Math.floor(Date.now() / 1000), id)
      .run();
    if (result.meta.changes !== 1) return failure("This submission has already been reviewed.", 409);
    return json({ reviewed: true });
  }

  await db
    .prepare("UPDATE submissions SET status = 'rejected', reviewed_at = ? WHERE id = ? AND status IN ('pending', 'approved')")
    .bind(Math.floor(Date.now() / 1000), id)
    .run();
  if (!env.PHOTOS) return failure("The submission was hidden, but photo storage is not configured for cleanup.", 503);
  await env.PHOTOS.delete(row.object_key);
  return json({ reviewed: true });
}

async function handleSettings(request: Request, env: Environment, db: Database, current: AdminRecord): Promise<Response> {
  if (!sameOrigin(request)) return failure("Request origin was not accepted.", 403);
  const data = await readJson(request);
  if (typeof data?.currentPassword !== "string" || data.currentPassword.length > 256) return failure("Enter your current password to confirm changes.", 400);
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  const confirmEmail = typeof data.confirmEmail === "string" ? data.confirmEmail.trim().toLowerCase() : "";
  const newPassword = typeof data.newPassword === "string" ? data.newPassword : "";
  const confirmPassword = typeof data.confirmPassword === "string" ? data.confirmPassword : "";
  if (!email && !newPassword) return failure("Enter a new email address or password.", 400);
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return failure("Enter a valid email address.", 400);
  if (email && email !== confirmEmail) return failure("The new email addresses do not match.", 400);
  if (newPassword && (newPassword.length < 12 || newPassword.length > 256)) return failure("The new password must be at least 12 characters.", 400);
  if (newPassword && newPassword !== confirmPassword) return failure("The new passwords do not match.", 400);
  if (!(await verifyPassword(data.currentPassword, current.password_hash))) return failure("Your current password is not correct.", 401);

  const nextEmail = email || current.email;
  const nextHash = newPassword ? await hashPassword(newPassword) : current.password_hash;
  const nextVersion = crypto.randomUUID();
  try {
    await db
      .prepare("UPDATE admins SET email = ?, password_hash = ?, session_version = ? WHERE id = 1")
      .bind(nextEmail, nextHash, nextVersion)
      .run();
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes("unique")) return failure("That email address is already in use.", 409);
    throw error;
  }
  return json({ updated: true, email: nextEmail }, 200, { "Set-Cookie": clearSessionCookie() });
}

export async function onRequest(context: RequestContext): Promise<Response> {
  const db = requireDatabase(context.env);
  if (!db) return failure("The contribution database is not configured.", 503);
  const parts = context.params.path;
  const path = Array.isArray(parts) ? parts : parts ? [parts] : [];
  const method = context.request.method;

  if (path.length === 2 && path[0] === "auth" && path[1] === "login" && method === "POST") {
    if (!context.env.PHOTOS) return failure("Photo storage is not configured.", 503);
    return handleLogin(context.request, context.env, db);
  }
  if (path.length === 2 && path[0] === "auth" && path[1] === "logout" && method === "POST") {
    if (!sameOrigin(context.request)) return failure("Request origin was not accepted.", 403);
    return json({ loggedOut: true }, 200, { "Set-Cookie": clearSessionCookie() });
  }
  if (path.length === 2 && path[0] === "auth" && path[1] === "session" && method === "GET") {
    if (!context.env.PHOTOS || !context.env.SESSION_SECRET || context.env.SESSION_SECRET.length < 32) {
      return failure("Admin authentication and photo storage are not configured.", 503);
    }
    const admin = await bootstrapAdmin(db, context.env);
    if (!admin) return failure("The initial admin account is not configured.", 503);
    const authenticated = await validSession(context.request, context.env, admin);
    return json({ authenticated, email: authenticated ? admin?.email : null });
  }
  if (path.length === 1 && path[0] === "submissions" && method === "POST") {
    return handleSubmission(context.request, context.env, db);
  }
  if (path.length === 1 && path[0] === "contributions" && method === "GET") {
    if (!context.env.PHOTOS) return failure("Photo storage is not configured.", 503);
    const rows = await db
      .prepare(
        `SELECT id, site, lang, description, story, suggestion, contributor, anonymous, object_key,
                image_width, image_height, status, created_at
         FROM submissions WHERE status = 'approved' ORDER BY created_at ASC`,
      )
      .all<SubmissionRecord>();
    return json(rows.results.map(publishedPayload));
  }
  if (path.length === 3 && path[0] === "contributions" && path[2] === "image" && method === "GET") {
    const row = await db
      .prepare("SELECT object_key FROM submissions WHERE id = ? AND status = 'approved'")
      .bind(path[1])
      .first<{ object_key: string }>();
    if (!row) return failure("Photo not found.", 404);
    return serveImage(context.env.PHOTOS, row.object_key, "public, max-age=3600");
  }
  if (path.length === 2 && path[0] === "admin" && path[1] === "submissions" && method === "GET") {
    const admin = await requireAdmin(context.request, context.env, db);
    if (!admin) return failure("Sign in to review submissions.", 401);
    const status = new URL(context.request.url).searchParams.get("status");
    if (status !== "pending" && status !== "approved") return failure("Choose pending or approved submissions.", 400);
    const rows = await db
      .prepare(
        `SELECT id, site, lang, description, story, suggestion, contributor, anonymous, object_key,
                image_width, image_height, status, created_at
         FROM submissions WHERE status = ? ORDER BY created_at DESC LIMIT 100`,
      )
      .bind(status)
      .all<SubmissionRecord>();
    return json(rows.results.map(pendingPayload));
  }
  if (path.length === 4 && path[0] === "admin" && path[1] === "submissions" && path[3] === "image" && method === "GET") {
    if (!(await requireAdmin(context.request, context.env, db))) return failure("Sign in to review submissions.", 401);
    const row = await db.prepare("SELECT object_key FROM submissions WHERE id = ? AND status IN ('pending', 'approved')").bind(path[2]).first<{ object_key: string }>();
    if (!row) return failure("Photo not found.", 404);
    return serveImage(context.env.PHOTOS, row.object_key, "private, no-store");
  }
  if (path.length === 3 && path[0] === "admin" && path[1] === "submissions" && path[2] && method === "POST") {
    return handleReview(context.request, context.env, db, path[2]);
  }
  if (path.length === 2 && path[0] === "admin" && path[1] === "settings" && method === "POST") {
    const admin = await requireAdmin(context.request, context.env, db);
    if (!admin) return failure("Sign in to update admin settings.", 401);
    return handleSettings(context.request, context.env, db, admin);
  }

  return failure("Not found.", 404);
}
