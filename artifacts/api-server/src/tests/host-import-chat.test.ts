import assert from "node:assert/strict";
import test from "node:test";
import type { HostOnboardingData } from "@workspace/db";
import { buildChatSystemPrompt, buildFormOverview, parseChatMessages, parseChatOutput } from "../lib/hostImportChat";

const item = (id: string, categoryId: string, categoryKey: string, sectionKey: string, title: string, body = "", gpxRoute: unknown = null) => ({
  id, gpxRoute, categoryId, categoryKey, sectionKey, title, body, price: "", priceUnit: "", phone: "", website: "",
  mapQuery: "", difficulty: "", duration: "", distance: "", noteType: "", noteText: "", bullets: [], tint: "", frame: "",
  isVisible: true, orderEnabled: false, soldOut: false, producerName: "", producerNote: "",
});

const data = {
  accommodationName: "Lavanda", address: "", guestPhone: "+386 41 000 000", guestEmail: "", website: "",
  checkInFrom: "14:00", checkOutUntil: "", wifiName: "Lavanda", wifiPassword: "", houseRulesParking: "",
  contacts: [{ id: "c1", name: "Ana", phone: "" }],
  offers: [{ id: "o1", name: "Kolo", price: "", categoryId: "cat-rent" }],
  recommendations: [{ id: "r1", categoryId: "food", name: "Bujol" }],
  customCategories: [],
  events: [{ id: "e1", name: "Ledeni otok", date: "2026-12-04", time: "" }],
  media: [
    { id: "m1", itemId: "pool", kind: "image", url: "", alt: "", position: 0, posterUrl: null, durationSec: null },
    { id: "m2", itemId: null, kind: "video", url: "", alt: "", position: 0, posterUrl: null, durationSec: null },
  ],
  canonicalItems: [
    item("pool", "cat-pool", "pool", "stay", "Bazen", "<p>Odprt poleti.</p>"),
    item("room", "cat-rooms", "rooms", "stay", ""),
    item("parenzana", "cat-bike", "bike", "explore", "Parenzana"),
  ],
} as unknown as HostOnboardingData;

const overview = buildFormOverview({
  data,
  contentSections: [
    { key: "stay", title: "Nastanitev", categories: [
      { id: "cat-pool", key: "pool", label: "Bazen" },
      { id: "cat-rooms", key: "rooms", label: "Sobe" },
      { id: "cat-garden", key: "garden", label: "Vrt" },
    ] },
    { key: "offer", categories: [{ id: "cat-rent", key: "rent", label: "Najem" }] },
  ],
  recommendationCategories: [{ key: "food", label: "Kulinarika" }, { key: "bike", label: "Kolesarjenje" }, { key: "beach", label: "Plaže" }],
  generalPhotos: 0,
});

const pages = overview.strani;

test("overview: form pages in order with explicit gaps", () => {
  assert.deepEqual(pages.map((page) => page.stran), [
    "1 Osnovni podatki", "2 Wi-Fi", "3 Hišni red, parkiranje, posebnosti", "4 Nastanitev", "5 Ponudba",
    "6 Kaj priporočate v okolici", "7 Splošne fotografije",
  ]);
  const basics = pages[0] as { polja: Array<{ polje: string; izpolnjeno: boolean }>; kontaktneOsebe: unknown[] };
  assert.deepEqual(basics.polja.filter((f) => !f.izpolnjeno).map((f) => f.polje),
    ["Naslov", "E-pošta za goste", "Spletna stran", "Odjava do"]);
  assert.deepEqual(basics.kontaktneOsebe, [{ ime: "Ana", telefon: false }]);
  const stay = pages[3] as { kategorije: unknown[] };
  assert.deepEqual(stay.kategorije, [
    { kategorija: "Bazen", prazna: false, vnosi: [{ naslov: "Bazen", manjka: [], fotografij: 1 }] },
    { kategorija: "Sobe", prazna: false, vnosi: [{ naslov: "(brez naslova)", manjka: ["naslov", "besedilo", "fotografije"], fotografij: 0 }] },
    { kategorija: "Vrt", prazna: true, vnosi: [] },
  ]);
  const offer = pages[4] as { kategorije: unknown[] };
  assert.deepEqual(offer.kategorije, [{ kategorija: "Najem", prazna: false, ponudbe: [{ ime: "Kolo", manjka: ["cena"] }], vnosi: [] }]);
  const around = pages[5] as { kategorije: unknown[]; dogodkiObrazca: unknown[] };
  assert.deepEqual(around.kategorije, [
    { kategorija: "Kulinarika", prazna: false, priporocila: ["Bujol"], vnosiVodnika: [] },
    { kategorija: "Kolesarjenje", prazna: false, priporocila: [], vnosiVodnika: [{ naslov: "Parenzana", manjka: ["besedilo", "fotografije", "GPX"], fotografij: 0 }] },
    { kategorija: "Plaže", prazna: true, priporocila: [], vnosiVodnika: [] },
  ]);
  assert.deepEqual(around.dogodkiObrazca, [{ ime: "Ledeni otok", datum: "2026-12-04", ura: null, manjka: ["ura"] }]);
  assert.deepEqual(overview.povzetek, {
    praznaPolja: 6, prazneKategorije: 2, vnosiBrezBesedila: 2, vnosiBrezFotografij: 2,
    potiBrezGpx: 1, dogodkiBrezDatumaAliUre: 1, ponudbeBrezCene: 1,
  });
  assert.deepEqual(pages[6], { stran: "7 Splošne fotografije", naslovnaFotografija: false, splosnihFotografij: 0, videov: 1 });
});

test("system prompt carries the overview and optional last import report", () => {
  const prompt = buildChatSystemPrompt(overview, { status: "draft", lastImport: "{\"placed\":[]}" });
  assert.match(prompt, /<form_state>\n\{"strani":\[\{"stran":"1 Osnovni podatki"/);
  assert.match(prompt, /<last_import_report>\n\{"placed":\[\]\}/);
  assert.doesNotMatch(buildChatSystemPrompt(overview, { status: "submitted" }), /last_import_report/);
});

test("chat messages: user/assistant roles only, last one a question, bounded", () => {
  assert.deepEqual(parseChatMessages([{ role: "user", content: " Kaj manjka? " }]), [{ role: "user", content: "Kaj manjka?" }]);
  assert.equal(parseChatMessages([]), null);
  assert.equal(parseChatMessages([{ role: "assistant", content: "x" }]), null);
  assert.equal(parseChatMessages([{ role: "system", content: "x" }]), null);
  assert.equal(parseChatMessages([{ role: "user", content: "x".repeat(4001) }]), null);
  assert.equal(parseChatMessages(Array.from({ length: 25 }, () => ({ role: "user", content: "x" }))), null);
});

test("chat output: a clearing command is only accepted as a known keep list with an answer", () => {
  assert.deepEqual(parseChatOutput(JSON.stringify({ answer: "Ohranim ime, telefon in e-pošto.", resetKeep: ["accommodationName", "guestPhone", "guestEmail"] })),
    { answer: "Ohranim ime, telefon in e-pošto.", resetKeep: ["accommodationName", "guestPhone", "guestEmail"], lesson: null });
  assert.deepEqual(parseChatOutput(JSON.stringify({ answer: "Vse izbrišem.", resetKeep: [] })), { answer: "Vse izbrišem.", resetKeep: [], lesson: null });
  assert.deepEqual(parseChatOutput(JSON.stringify({ answer: "x", resetKeep: ["wifiName"] })), { answer: "x", resetKeep: null, lesson: null });
  assert.deepEqual(parseChatOutput(JSON.stringify({ answer: "", resetKeep: [] })), { answer: "", resetKeep: null, lesson: null });
  assert.deepEqual(parseChatOutput("ni json"), { answer: "", resetKeep: null, lesson: null });
});

test("chat output: a taught placement rule is a proposal only when well-formed", () => {
  const lesson = { subject: "  terme ", sectionKey: "explore", categoryLabel: "Wellness", note: "" };
  assert.deepEqual(parseChatOutput(JSON.stringify({ answer: "Zapomnim si ob potrditvi.", resetKeep: null, lesson })).lesson,
    { subject: "terme", sectionKey: "explore", categoryLabel: "Wellness", note: "" });
  assert.equal(parseChatOutput(JSON.stringify({ answer: "x", resetKeep: null, lesson: { ...lesson, sectionKey: "guide" } })).lesson, null);
  assert.equal(parseChatOutput(JSON.stringify({ answer: "", resetKeep: null, lesson })).lesson, null, "no answer, no lesson");
  const prompt = buildChatSystemPrompt(buildFormOverview({ data: data as never, contentSections: [], recommendationCategories: [], generalPhotos: 0 }),
    { status: "draft", lessons: [{ subject: "terme", category: "Wellness" }] });
  assert.match(prompt, /<lessons>\n\[\{"subject":"terme","category":"Wellness"\}\]\n<\/lessons>/);
});
