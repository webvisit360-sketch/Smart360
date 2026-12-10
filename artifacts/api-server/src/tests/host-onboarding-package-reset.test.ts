import assert from "node:assert/strict";
import test from "node:test";
import type { HostOnboardingCanonicalItem, HostOnboardingData, HostOnboardingMedia } from "@workspace/db";
import { emptyStaging, resetPackage, type PackageData } from "../lib/hostOnboardingPackage";

const item = (id: string, title: string, body: string, categoryKey = "general"): HostOnboardingCanonicalItem => ({
  id, gpxRoute: null, categoryId: `c-${categoryKey}`, categoryKey, sectionKey: "stay",
  title, body, price: "", priceUnit: "", phone: "", website: "", mapQuery: "",
  difficulty: "", duration: "", distance: "", noteType: "", noteText: "", bullets: [],
  tint: "", frame: "", isVisible: true, orderEnabled: false, soldOut: false,
  producerName: "", producerNote: "",
});
const media = (id: string, itemId: string): HostOnboardingMedia => ({
  id, itemId, kind: "image", url: `/m/${id}`, alt: "", position: 0, focusX: null, focusY: null,
} as unknown as HostOnboardingMedia);

const baseline: HostOnboardingData = {
  accommodationName: "Stara", address: "", guestPhone: "", guestEmail: "", website: "",
  checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
  contacts: [{ id: "k1", name: "Ana", phone: "1" }],
  offers: [], recommendations: [], customCategories: [],
  events: [{ id: "e1", name: "Tržnica", date: "2026-12-12", time: "15:00" }],
  canonicalItems: [item("i1", "Dobrodošli", "<p>Vodnik</p>"), item("e1", "Tržnica", "<p>Opis</p>", "events")],
  media: [media("g1", "i1")],
} as HostOnboardingData;

function filledPackage(): PackageData {
  const staging = emptyStaging(baseline);
  staging.createdItemIds = ["n1"];
  staging.stagedMediaIds = ["s1", "s2"];
  staging.deleted = { contacts: ["k1"], offers: [], events: [], media: ["g1"] };
  staging.createdCategories = [{ id: "cc1", key: "cc1", label: "Moja", sectionKey: "stay" } as never];
  return {
    ...structuredClone(baseline),
    accommodationName: "Nindri Indri",
    wifiName: "Gost",
    contacts: [{ id: "k2", name: "Bojan", phone: "2" }],
    offers: [{ id: "o1", name: "Zajtrk", price: "10 EUR" }],
    recommendations: [{ id: "r1", categoryId: "food", name: "Gostilna" }],
    events: [
      { id: "e1", name: "Tržnica", date: "2026-12-12", time: "15:00", description: "Tudi 17.–19. 12." },
      { id: "e2", name: "Silvestrovanje", date: "2026-12-31", time: "21:00" },
    ],
    canonicalItems: [
      item("i1", "Dobrodošli", "<p>Novo besedilo</p>"),
      item("e1", "Tržnica", "<p>Opis</p><p>Tudi 17.–19. 12.</p>", "events"),
      item("n1", "Nov vnos", "<p>x</p>"),
    ],
    media: [media("s1", "i1"), media("s2", "e2")],
    staging,
  };
}

test("reset keeps name and events, returns everything else to the guide baseline", () => {
  const { data, removed } = resetPackage(filledPackage(), new Set(["accommodationName", "events"]));
  assert.equal(data.accommodationName, "Nindri Indri");
  assert.equal(data.wifiName, "");
  assert.deepEqual(data.contacts, baseline.contacts);
  assert.deepEqual(data.offers, []);
  assert.deepEqual(data.recommendations, []);
  assert.deepEqual(data.events.map((row) => row.id), ["e1", "e2"]);
  assert.equal(data.events[0]!.description, "Tudi 17.–19. 12.");
  // Event entry body stays as edited; other entries return to the guide; created entry is gone.
  assert.deepEqual(data.canonicalItems!.map((row) => [row.id, row.body]), [
    ["i1", "<p>Vodnik</p>"],
    ["e1", "<p>Opis</p><p>Tudi 17.–19. 12.</p>"],
  ]);
  // Guide media restored; only the event's staged image is kept.
  assert.deepEqual(data.media!.map((row) => row.id), ["g1", "s2"]);
  assert.deepEqual(data.staging.stagedMediaIds, ["s2"]);
  assert.deepEqual(data.staging.createdItemIds, []);
  assert.deepEqual(data.staging.createdCategories, []);
  assert.deepEqual(data.staging.deleted, { contacts: [], offers: [], events: [], media: [] });
  assert.deepEqual(removed.fields, ["wifiName"]);
  assert.equal(removed.contacts, 2);
  assert.equal(removed.offers, 1);
  assert.equal(removed.recommendations, 1);
  assert.equal(removed.events, 0);
  assert.equal(removed.entries, 1);
  assert.equal(removed.newEntries, 1);
  assert.equal(removed.media, 2);
  assert.equal(removed.customCategories, 1);
});

test("reset without keeping events restores the guide events and their bodies", () => {
  const { data, removed } = resetPackage(filledPackage(), new Set());
  assert.equal(data.accommodationName, "Stara");
  assert.deepEqual(data.events, baseline.events);
  assert.equal(data.canonicalItems!.find((row) => row.id === "e1")!.body, "<p>Opis</p>");
  assert.deepEqual(data.media!.map((row) => row.id), ["g1"]);
  assert.equal(removed.events, 2);
  assert.ok(removed.fields.includes("accommodationName"));
});

test("reset of an unchanged package reports nothing", () => {
  const pkg: PackageData = { ...structuredClone(baseline), staging: emptyStaging(baseline) };
  const { removed } = resetPackage(pkg, new Set());
  assert.deepEqual(removed, {
    fields: [], contacts: 0, offers: 0, events: 0, recommendations: 0,
    entries: 0, newEntries: 0, media: 0, customCategories: 0,
  });
});
