import assert from "node:assert/strict";
import test from "node:test";

import { onRequest } from "../functions/api/[[path]]";

function database(queries: string[] = []) {
  return {
    prepare(query: string) {
      queries.push(query);
      return {
        bind() {
          return this;
        },
        async first<T>() {
          return null as T | null;
        },
        async all<T>() {
          return { results: [] as T[] };
        },
        async run() {
          return { success: true, meta: { changes: 0 } };
        },
      };
    },
  };
}

const bucket = {
  async get() {
    return null;
  },
  async put() {},
  async delete() {},
};

test("admin submissions require an authenticated account", async () => {
  const response = await onRequest({
    request: new Request("https://ward16.example/api/admin/submissions?status=pending"),
    params: { path: ["admin", "submissions"] },
    env: { DB: database(), PHOTOS: bucket },
  });

  assert.equal(response.status, 401);
});

test("admin JSON requests are accepted without a Content-Length header", async () => {
  const response = await onRequest({
    request: new Request("https://ward16.example/api/auth/login", {
      method: "POST",
      headers: { Origin: "https://ward16.example", "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "a-secure-password" }),
    }),
    params: { path: ["auth", "login"] },
    env: { DB: database(), PHOTOS: bucket, SESSION_SECRET: "a".repeat(32) },
  });

  assert.equal(response.status, 401);
});

test("the public photo feed queries approved submissions only", async () => {
  const queries: string[] = [];
  const response = await onRequest({
    request: new Request("https://ward16.example/api/contributions"),
    params: { path: ["contributions"] },
    env: { DB: database(queries), PHOTOS: bucket },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  assert.match(queries[0], /WHERE status = 'approved'/);
});

test("cross-origin submission requests are rejected", async () => {
  const queries: string[] = [];
  const response = await onRequest({
    request: new Request("https://ward16.example/api/submissions", {
      method: "POST",
      headers: { Origin: "https://attacker.example", "Content-Type": "multipart/form-data; boundary=invalid" },
      body: "invalid",
    }),
    params: { path: ["submissions"] },
    env: { DB: database(queries), PHOTOS: bucket, SESSION_SECRET: "a".repeat(32) },
  });

  assert.equal(response.status, 403);
  assert.deepEqual(queries, []);
});
