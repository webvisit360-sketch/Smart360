import test from "node:test";
import assert from "node:assert/strict";
import { coverPatchSideEffects, validateCoverPatch } from "../lib/tenantCover";

const before = { coverPhotos: ["/api/storage/img/t/a.jpg", "/api/storage/img/t/b.jpg"], coverVideoUrl: "/api/storage/video/t/v.mp4" };

test("cover mode accepts known modes and null only", () => {
  for (const coverMode of ["tour", "video", "photos", null]) assert.equal(validateCoverPatch({ coverMode }, before), null);
  assert.match(validateCoverPatch({ coverMode: "slides" }, before) ?? "", /Neveljaven/);
});

test("cover photos may only be reordered or removed", () => {
  assert.equal(validateCoverPatch({ coverPhotos: ["/api/storage/img/t/b.jpg", "/api/storage/img/t/a.jpg"] }, before), null);
  assert.equal(validateCoverPatch({ coverPhotos: [] }, before), null);
  assert.ok(validateCoverPatch({ coverPhotos: ["https://evil.example/x.jpg"] }, before));
  assert.ok(validateCoverPatch({ coverPhotos: ["/api/storage/img/t/a.jpg", "/api/storage/img/t/a.jpg"] }, before));
  assert.ok(validateCoverPatch({ coverPhotos: "x" }, before));
});

test("cover video may only be removed or left unchanged; removal clears the poster", () => {
  assert.equal(validateCoverPatch({ coverVideoUrl: null }, before), null);
  assert.equal(validateCoverPatch({ coverVideoUrl: before.coverVideoUrl }, before), null);
  assert.ok(validateCoverPatch({ coverVideoUrl: "/api/storage/video/t/other.mp4" }, before));
  assert.deepEqual(coverPatchSideEffects({ coverVideoUrl: null }), { coverVideoPosterUrl: null });
  assert.deepEqual(coverPatchSideEffects({ coverMode: "photos" }), {});
});
