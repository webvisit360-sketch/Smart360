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

test("reset keeps name and events; everything else leaves the form and is marked for deletion", () => {
  const { data, removed } = resetPackage(filledPackage(), new Set(["accommodationName", "events"]));
  assert.equal(data.accommodationName, "Nindri Indri");
  assert.equal(data.wifiName, "");
  assert.deepEqual(data.contacts, []);
  assert.deepEqual(data.offers, []);
  assert.deepEqual(data.recommendations, []);
  assert.deepEqual(data.events.map((row) => row.id), ["e1", "e2"]);
  assert.equal(data.events[0]!.description, "Tudi 17.–19. 12.");
  // Event entry and its staged image are kept; stay entries leave the form.
  assert.deepEqual(data.canonicalItems!.map((row) => row.id), ["e1"]);
  assert.deepEqual(data.media!.map((row) => row.id), ["s2"]);
  assert.deepEqual(data.staging.stagedMediaIds, ["s2"]);
  assert.deepEqual(data.staging.createdItemIds, []);
  assert.deepEqual(data.staging.createdCategories, []);
  // Guide rows to delete on transfer: guide contact, guide stay entry (not the event, not the created entry).
  assert.deepEqual(data.staging.deleted.contacts, ["k1"]);
  assert.deepEqual(data.staging.deleted.events, []);
  assert.deepEqual(data.staging.deleted.items, ["i1"]);
  // Guide image of a trashed entry stays with it (restorable), not hard-deleted.
  assert.deepEqual(data.staging.deleted.media, []);
  assert.deepEqual(removed.fields, ["wifiName"]);
  assert.equal(removed.contacts, 1);
  assert.equal(removed.offers, 1);
  assert.equal(removed.recommendations, 1);
  assert.equal(removed.events, 0);
  assert.equal(removed.entries, 1);
  assert.equal(removed.newEntries, 1);
  assert.equal(removed.media, 1);
  assert.equal(removed.customCategories, 1);
});

test("reset marks guide places for the trash and keeps nothing when nothing is checked", () => {
  const pkg = filledPackage();
  pkg.staging.baseline.recommendations = [{ id: "p1", categoryId: "food", name: "Stara gostilna" }];
  const { data, removed } = resetPackage(pkg, new Set());
  assert.equal(data.accommodationName, "");
  assert.deepEqual(data.events, []);
  assert.deepEqual(data.staging.deleted.events, ["e1"]);
  assert.deepEqual(data.staging.deleted.recommendations, ["p1"]);
  assert.deepEqual(data.canonicalItems, []);
  assert.deepEqual(data.media, []);
  assert.equal(removed.events, 2);
  assert.ok(removed.fields.includes("accommodationName"));
});

test("kept areas stay exactly as they are", () => {
  const pkg = filledPackage();
  const { data } = resetPackage(pkg, new Set(["accommodationName", "events", "contacts", "offers", "recommendations"]));
  assert.deepEqual(data.contacts, pkg.contacts);
  assert.deepEqual(data.staging.deleted.contacts, ["k1"]);
  assert.deepEqual(data.offers, pkg.offers);
  assert.deepEqual(data.recommendations, pkg.recommendations);
  assert.deepEqual(data.staging.deleted.recommendations, []);
});

test("reset can keep the name, guest phone and guest e-mail only", () => {
  const pkg = filledPackage();
  Object.assign(pkg, { guestPhone: "+386 41 111 222", guestEmail: "info@nindri.si", address: "Obala 1", website: "https://nindri.si" });
  const { data, removed } = resetPackage(pkg, new Set(["accommodationName", "guestPhone", "guestEmail"]));
  assert.equal(data.accommodationName, "Nindri Indri");
  assert.equal(data.guestPhone, "+386 41 111 222");
  assert.equal(data.guestEmail, "info@nindri.si");
  assert.equal(data.address, "");
  assert.equal(data.website, "");
  assert.deepEqual(removed.fields, ["address", "website", "wifiName"]);
  assert.deepEqual(data.events, []);
  assert.deepEqual(data.canonicalItems, []);
  assert.deepEqual(data.media, []);
});
