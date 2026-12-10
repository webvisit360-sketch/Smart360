import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import type { HostOnboardingData } from "@workspace/db";
import { cropImportImage, detectPhotoRegions, prepareImportImage } from "../lib/hostImportVision";
import { planHostImport, type HostImportModelOutput } from "../lib/hostOnboardingImport";

/** A colourful, photo-like tile (smooth gradients plus noise). */
async function photo(width: number, height: number, seed: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let state = seed;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    const noise = (state % 40) - 20;
    const at = (y * width + x) * 3;
    raw[at] = Math.max(0, Math.min(255, 60 + (x * 150) / width + noise));
    raw[at + 1] = Math.max(0, Math.min(255, 140 - (y * 80) / height + noise));
    raw[at + 2] = Math.max(0, Math.min(255, 200 - (x * 90) / width + noise));
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

/** Phone-like screenshot: white page, text lines, a hero photo and a card photo. */
async function screenshot(): Promise<Buffer> {
  const text = Array.from({ length: 6 }, (_, i) => ({
    input: { create: { width: 900, height: 18, channels: 3 as const, background: "#222222" } },
    left: 60, top: 1000 + i * 50,
  }));
  return sharp({ create: { width: 1170, height: 2400, channels: 3, background: "#ffffff" } })
    .composite([
      { input: await photo(1170, 650, 7), left: 0, top: 120 },
      { input: await photo(500, 340, 11), left: 60, top: 1400 },
      ...text,
    ])
    .jpeg({ quality: 90 }).toBuffer();
}

test("detects photo regions in a screenshot and ignores text", async () => {
  const boxes = await detectPhotoRegions(await screenshot());
  assert.equal(boxes.length, 2, JSON.stringify(boxes));
  const [hero, card] = boxes;
  // Per-mille of 1170 × 2400; ±1 grid cell of tolerance.
  assert.ok(hero!.x0 <= 5 && hero!.x1 >= 995, JSON.stringify(hero));
  assert.ok(Math.abs(hero!.y0 - 50) <= 5 && Math.abs(hero!.y1 - 321) <= 5, JSON.stringify(hero));
  assert.ok(Math.abs(card!.x0 - 51) <= 5 && Math.abs(card!.x1 - 479) <= 5, JSON.stringify(card));
  assert.ok(Math.abs(card!.y0 - 583) <= 5 && Math.abs(card!.y1 - 725) <= 5, JSON.stringify(card));
});

test("prepared image outlines candidates for the model and crops at full resolution", async () => {
  const image = await prepareImportImage(await screenshot());
  assert.equal(image.width, 1170);
  assert.deepEqual(image.candidates.map((row) => row.id), ["c1", "c2"]);
  assert.match(image.modelDataUrl, /^data:image\/jpeg;base64,/);
  const cut = await cropImportImage(image, image.candidates[1]!.box, false);
  assert.ok(cut.ok);
  assert.ok(Math.abs(cut.width - 500) <= 12 && Math.abs(cut.height - 340) <= 12, `${cut.width}×${cut.height}`);
  // A model box with white margin is snapped to the photo edge.
  const loose = { x0: 30, y0: 560, x1: 520, y1: 745 };
  const snapped = await cropImportImage(image, loose, true);
  assert.ok(snapped.ok);
  assert.ok(Math.abs(snapped.width - 500) <= 12 && Math.abs(snapped.height - 340) <= 12, `${snapped.width}×${snapped.height}`);
  const tiny = await cropImportImage(image, { x0: 100, y0: 410, x1: 150, y1: 440 }, false);
  assert.equal(tiny.ok, false);
});

const context = {
  data: {
    accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
    checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    contacts: [], offers: [], events: [], recommendations: [], customCategories: [],
    canonicalItems: [{
      id: "pool", gpxRoute: null, categoryId: "cat-pool", categoryKey: "pool", sectionKey: "stay",
      title: "", body: "", price: "", priceUnit: "", phone: "", website: "", mapQuery: "",
      difficulty: "", duration: "", distance: "", noteType: "", noteText: "", bullets: [],
      tint: "", frame: "", isVisible: true, orderEnabled: false, soldOut: false,
      producerName: "", producerNote: "",
    }],
  } as unknown as HostOnboardingData,
  contentSections: [{ key: "stay" as const, categories: [{ id: "cat-pool", key: "pool", label: "Bazen" }] }],
  recommendationCategories: [],
};

const empty: HostImportModelOutput = {
  fields: {
    accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
    checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
  },
  contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
};

test("plan: photos, screenshot crops, general photos and invalid crops", () => {
  const out: HostImportModelOutput = {
    ...empty,
    images: [
      { filename: "a.jpg", kind: "photo", target: "accommodation", reason: "Zunanjost.", crops: [] },
      {
        filename: "zaslon.png", kind: "screenshot", target: "", reason: "Oglas.",
        crops: [
          { candidate: "c1", x0: 0, y0: 0, x1: 0, y1: 0, target: "pool", reason: "Bazen." },
          { candidate: "", x0: 100, y0: 600, x1: 480, y1: 720, target: "accommodation", reason: "Soba." },
          { candidate: "", x0: 5, y0: 5, x1: 10, y1: 10, target: "pool", reason: "Premajhno." },
          { candidate: "c2", x0: 0, y0: 0, x1: 0, y1: 0, target: "", reason: "Nova restavracija." },
        ],
      },
      { filename: "video.mp4", kind: "screenshot", target: "pool", reason: "Bazen.", crops: [] },
    ],
  };
  const plan = planHostImport(
    context, out, ["a.jpg", "zaslon.png", "video.mp4", "brez.jpg"],
    { "zaslon.png": [{ id: "c1", box: { x0: 0, y0: 50, x1: 1000, y1: 320 } }, { id: "c2", box: { x0: 50, y0: 580, x1: 480, y1: 725 } }] },
    new Set(["video.mp4"]),
  );
  assert.deepEqual(plan.images.map((row) => [row.filename, row.source, row.general, row.itemId, row.crop?.snap ?? null]), [
    ["a.jpg", "a.jpg", true, null, null],
    ["zaslon.png — izrez 1", "zaslon.png", false, "pool", false],
    ["zaslon.png — izrez 2", "zaslon.png", true, null, true],
    ["video.mp4", "video.mp4", false, "pool", null],
  ]);
  assert.deepEqual(plan.images[1]!.crop!.box, { x0: 0, y0: 50, x1: 1000, y1: 320 });
  assert.equal(plan.images[1]!.where, "Vnos »Bazen (brez naslova)«");
  assert.deepEqual(plan.screenshots, [{ filename: "zaslon.png", crops: 2 }]);
  assert.deepEqual(plan.unassignedImages.map((row) => row.what), [
    "zaslon.png — izrez 3", "zaslon.png — izrez 4", "brez.jpg",
  ]);
});
