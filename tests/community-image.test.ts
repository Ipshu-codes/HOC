import assert from "node:assert/strict";
import test from "node:test";

import { inspectWebp } from "../src/lib/community-image";

function webp(chunks: { type: string; data: number[] }[]): Uint8Array {
  const body: number[] = [];
  for (const chunk of chunks) {
    const bytes = [...chunk.type].map((character) => character.charCodeAt(0));
    body.push(...bytes, chunk.data.length & 0xff, (chunk.data.length >> 8) & 0xff, 0, 0, ...chunk.data);
    if (chunk.data.length % 2) body.push(0);
  }
  const bytes = new Uint8Array(12 + body.length);
  const riffSize = body.length + 4;
  bytes.set([...Buffer.from("RIFF"), riffSize & 0xff, (riffSize >> 8) & 0xff, 0, 0, ...Buffer.from("WEBP"), ...body]);
  return bytes;
}

function webpChunks(width: number, height: number) {
  const w = width - 1;
  const h = height - 1;
  return [
    { type: "VP8X", data: [0, 0, 0, 0, w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff] },
    { type: "VP8 ", data: [0, 0, 0, 0x9d, 0x01, 0x2a, width & 0xff, (width >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff] },
  ];
}

test("reads dimensions from a clean WebP", () => {
  assert.deepEqual(inspectWebp(webp(webpChunks(640, 480))), { width: 640, height: 480 });
});

test("rejects images with embedded metadata", () => {
  assert.equal(inspectWebp(webp([...webpChunks(640, 480), { type: "EXIF", data: [1, 2] }])), null);
});

test("rejects malformed, oversized, and animated images", () => {
  assert.equal(inspectWebp(new Uint8Array([1, 2, 3])), null);
  assert.equal(inspectWebp(webp(webpChunks(1921, 480))), null);
  assert.equal(inspectWebp(webp([...webpChunks(640, 480), { type: "ANIM", data: [] }])), null);
});
