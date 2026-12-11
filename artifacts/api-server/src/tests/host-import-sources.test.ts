import assert from "node:assert/strict";
import test from "node:test";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import type { HostOnboardingData } from "@workspace/db";
import { extractWebPage, gpxSummary, parseImportUrls, readPdf, urlsInText } from "../lib/hostImportSources";
import { buildHostImportPrompt, planHostImport, samePlaceName, type HostImportModelOutput } from "../lib/hostOnboardingImport";

async function noisePhoto(width: number, height: number): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 3);
  let state = 7;
  for (let i = 0; i < raw.length; i += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    raw[i] = 80 + (state % 120);
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg().toBuffer();
}

function pdf(build: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("assets/Archivo.ttf");
    build(doc);
    doc.end();
  });
}

test("pdf: text layer, page pictures and embedded photographs (icons dropped)", async () => {
  const photo = await noisePhoto(900, 600);
  const icon = await noisePhoto(64, 64);
  const buffer = await pdf((doc) => {
    doc.fontSize(14).text("Prijava od 14:00, parkiranje je brezplačno na dvorišču.");
    doc.image(photo, 50, 200, { width: 300 });
    doc.image(icon, 400, 200, { width: 30 });
    doc.addPage().text("Cenik: kolo 15 EUR na dan.");
  });
  const out = await readPdf("brosura.pdf", buffer);
  assert.equal(out.texts.length, 1);
  assert.match(out.texts[0]!, /parkiranje je brezplačno na dvorišču/);
  assert.match(out.texts[0]!, /Cenik: kolo 15 EUR/);
  assert.deepEqual(out.visuals.map((row) => [row.name, row.role]), [
    ["brosura.pdf — stran 1", "pdf-page"],
    ["brosura.pdf — stran 2", "pdf-page"],
    ["brosura.pdf — fotografija 1", "pdf-image"],
  ]);
  const meta = await sharp(out.visuals[2]!.buffer).metadata();
  assert.deepEqual([meta.width, meta.height], [900, 600]);
  assert.match(out.read[0]!.where, /strani: 2 · besedilo prebrano · vdelanih fotografij: 1/);
});

test("pdf: a broken file is reported, not thrown", async () => {
  const out = await readPdf("pokvarjen.pdf", Buffer.from("%PDF-1.4 not really"));
  assert.equal(out.visuals.length, 0);
  assert.equal(out.skipped.length, 1);
});

test("urls: https only, http upgraded, bare domains accepted, duplicates removed", () => {
  const { urls, invalid } = parseImportUrls(
    "http://primer.si/a#x\nprimer.si/a\nftp://primer.si\nhttps://user:pw@primer.si\n  https://primer.si/b ",
  );
  assert.deepEqual(urls, ["https://primer.si/a", "https://primer.si/b"]);
  assert.equal(invalid.length, 2);
});

test("web page: text without chrome, metadata, photos, linked PDF and GPX", () => {
  const html = `<!doctype html><html><head><title>Apartmaji Lavanda</title>
    <meta name="description" content="Apartmaji ob morju v Izoli.">
    <meta property="og:image" content="/img/hero.jpg">
    <script type="application/ld+json">{"@type":"LodgingBusiness","telephone":"+386 41 000 000","checkinTime":"14:00"}</script>
    <style>.x{}</style></head><body>
    <nav><a href="/">Domov</a></nav>
    <h1>Dobrodošli</h1><p>Parkiranje je brezplačno.</p>
    <img src="/img/logo.png" alt="logo"><img src="/img/icon-wifi.svg">
    <img srcset="/img/soba-400.jpg 400w, /img/soba-1600.jpg 1600w" alt="Spalnica">
    <figure><img data-src="/img/plaza.jpg"><figcaption>Plaža Simonov zaliv</figcaption></figure>
    <a href="tel:+38641000000">Pokličite</a>
    <a href="/docs/brosura.pdf">Brošura</a><a href="/docs/splosni-pogoji.pdf">Pogoji</a>
    <a href="https://cdn.primer.si/parenzana.gpx">Parenzana GPX</a>
    <script>console.log("skrito")</script></body></html>`;
  const page = extractWebPage(html, "https://lavanda.si/");
  assert.match(page.text, /Naslov strani: Apartmaji Lavanda/);
  assert.match(page.text, /Opis: Apartmaji ob morju v Izoli\./);
  assert.match(page.text, /"checkinTime":"14:00"/);
  assert.match(page.text, /Kontaktne povezave: \+38641000000/);
  assert.match(page.text, /Parkiranje je brezplačno\./);
  assert.doesNotMatch(page.text, /skrito|\.x\{\}/);
  assert.deepEqual(page.images, [
    { url: "https://lavanda.si/img/hero.jpg", hint: "" },
    { url: "https://lavanda.si/img/soba-1600.jpg", hint: "Spalnica" },
    { url: "https://lavanda.si/img/plaza.jpg", hint: "Plaža Simonov zaliv" },
  ]);
  assert.deepEqual(page.pdfs, ["https://lavanda.si/docs/brosura.pdf"]);
  assert.deepEqual(page.gpx, ["https://cdn.primer.si/parenzana.gpx"]);
});

const GPX = `<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>Parenzana</name><trkseg>
<trkpt lat="45.5390" lon="13.6600"><ele>5</ele></trkpt>
<trkpt lat="45.5450" lon="13.6800"><ele>40</ele></trkpt>
<trkpt lat="45.5480" lon="13.7200"><ele>20</ele></trkpt>
</trkseg></trk></gpx>`;

test("gpx: summary for the model, invalid files rejected", () => {
  assert.match(gpxSummary(Buffer.from(GPX))!, /^ime »Parenzana«, \d+\.\d km, vzpon 35 m, začetek 45\.5390, 13\.6600$/);
  assert.equal(gpxSummary(Buffer.from("<gpx></gpx>")), null);
});

const item = (id: string, title: string, gpxRoute: unknown = null) => ({
  id, gpxRoute, categoryId: "cat-bike", categoryKey: "bike", sectionKey: "explore",
  title, body: "", price: "", priceUnit: "", phone: "", website: "", mapQuery: "",
  difficulty: "", duration: "", distance: "", noteType: "", noteText: "", bullets: [],
  tint: "", frame: "", isVisible: true, orderEnabled: false, soldOut: false, producerName: "", producerNote: "",
});

test("plan: GPX goes only to an existing route entry without a track", () => {
  const context = {
    data: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
      contacts: [], offers: [], events: [], recommendations: [], customCategories: [],
      canonicalItems: [item("parenzana", "Parenzana"), item("ima", "Krožna tura", { id: "x" })],
    } as unknown as HostOnboardingData,
    contentSections: [],
    recommendationCategories: [],
  };
  const out: HostImportModelOutput = {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], recommendations: [], entryTexts: [], newEntries: [], images: [], unplaced: [],
    gpx: [
      { filename: "parenzana.gpx", target: "parenzana", activity: "cycling", reason: "Ime se ujema." },
      { filename: "druga.gpx", target: "parenzana", activity: "cycling", reason: "Dvojnik." },
      { filename: "krog.gpx", target: "ima", activity: "hiking", reason: "Krog." },
      { filename: "neznana.gpx", target: "", activity: "", reason: "Ni ustreznega vnosa." },
    ],
  };
  const plan = planHostImport(context, out, [], {}, new Set(), ["parenzana.gpx", "druga.gpx", "krog.gpx", "neznana.gpx", "manjka.gpx"]);
  assert.deepEqual(plan.gpx, [
    { filename: "parenzana.gpx", itemId: "parenzana", activity: "cycling", where: "Pot GPX → vnos »Parenzana«" },
  ]);
  assert.deepEqual(plan.unassignedImages.map((row) => row.what), ["druga.gpx", "krog.gpx", "neznana.gpx", "manjka.gpx"]);
  const prompt = buildHostImportPrompt(context, "x", [], [{ filename: "parenzana.gpx", summary: "12 km" }]);
  assert.match(prompt.user, /<gpx_files>\n\[\{"filename":"parenzana.gpx","summary":"12 km"\}\]/);
  assert.match(prompt.user, /"hasGpx":false/);
});

test("links pasted into the text box are found without trailing punctuation", () => {
  assert.deepEqual(
    urlsInText("Poti: https://www.visitmoravsketoplice.com/si/vsebina/523/Pohodne-poti\nKolo (https://example.si/kolo), hrana: http://example.si/a?b=1. Brez povezave www.x.si"),
    ["https://www.visitmoravsketoplice.com/si/vsebina/523/Pohodne-poti", "https://example.si/kolo", "http://example.si/a?b=1"],
  );
  assert.deepEqual(urlsInText("brez povezav"), []);
});

test("web listing: picture-card detail links found, menus ignored; subpage reads only its article", () => {
  const card = (id: number, name: string) =>
    `<div class="card"><a href="/si/S/${id}/${name}"><img src="/pics/${name}_thumb.jpg" alt="${name}"></a><h3>${name}</h3><a href="/si/S/${id}/${name}">več</a></div>`;
  const listing = extractWebPage(`<html><body>
    <nav><a href="/si/vsebina/1/A"><img src="/m1.jpg"></a><a href="/si/vsebina/2/B"><img src="/m2.jpg"></a><a href="/si/vsebina/3/C"><img src="/m3.jpg"></a></nav>
    <section id="List">${card(158, "Strkon")}${card(159, "Golobica")}${card(160, "Prvak")}</section>
    <a href="/si/novice/1/x">novica</a>
  </body></html>`, "https://www.visitmoravsketoplice.com/si/vsebina/522/Kolesarske-poti");
  assert.deepEqual(listing.linkGroups, [{
    pattern: "si/S/#",
    urls: [
      "https://www.visitmoravsketoplice.com/si/S/158/Strkon",
      "https://www.visitmoravsketoplice.com/si/S/159/Golobica",
      "https://www.visitmoravsketoplice.com/si/S/160/Prvak",
    ],
  }]);

  const long = "Spoznajte življenje na pomurski ravnici ter prostrana, skrbno obdelana polja. ".repeat(10);
  const detail = extractWebPage(`<html><head><meta property="og:image" content="/pics/providers/Strkon.jpg"></head><body>
    <aside><img src="/pics/novica.jpg" alt="Novica"><p>Božična tržnica v centru</p></aside>
    <div class="post"><img src="/pics/providers/Strkon.jpg" alt="K štrkon na obisk"><h1>K štrkon na obisk-2</h1>
      <p>Dolžina: 8 km</p><p>${long}</p>
      <p><a href="https://maps.netmedia.si/mapsi-route/gpx-download/de714295">Prenesi GPX</a></p></div>
  </body></html>`, "https://www.visitmoravsketoplice.com/si/S/158/Strkon", { mainOnly: true });
  assert.equal(detail.title, "K štrkon na obisk-2");
  assert.match(detail.text, /Dolžina: 8 km/);
  assert.doesNotMatch(detail.text, /Božična tržnica/);
  assert.deepEqual(detail.images.map((row) => row.url), ["https://www.visitmoravsketoplice.com/pics/providers/Strkon.jpg"]);
  assert.deepEqual(detail.gpx, ["https://maps.netmedia.si/mapsi-route/gpx-download/de714295"]);
});

test("plan: described tours become new Okolica entries with their photo and GPX", () => {
  const bike = { id: "cat-bike", key: "bike", label: "Kolesarjenje", sectionKey: "explore" };
  const context = {
    data: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
      contacts: [], offers: [], events: [], customCategories: [],
      recommendations: [{ id: "r1", categoryId: "bike", name: "Rotunda-8" }],
      canonicalItems: [],
    } as unknown as HostOnboardingData,
    contentSections: [],
    recommendationCategories: [{ key: "bike", label: "Kolesarjenje" }],
    placeCategories: [bike],
  };
  const out: HostImportModelOutput = {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], entryTexts: [], newEntries: [], unplaced: [],
    recommendations: [{ categoryKey: "bike", name: "K štrkon na obisk-2" }, { categoryKey: "bike", name: "Gostilna" }],
    newPlaces: [
      { ref: "p1", categoryKey: "bike", title: "K štrkon na obisk-2", body: "Dolžina 8 km.\n\nPrimerna za družine.", difficulty: "lahka (T1)", duration: "" },
      { ref: "p2", categoryKey: "bike", title: "Rotunda-8", body: "x", difficulty: "", duration: "" },
      { ref: "p3", categoryKey: "sup", title: "Sup", body: "x", difficulty: "", duration: "" },
    ],
    images: [{ filename: "strkon.jpg", kind: "photo", target: "p1", reason: "Podstran." }],
    gpx: [{ filename: "K štrkon na obisk.gpx", target: "p1", activity: "cycling", reason: "Vir je podstran." }],
  };
  const plan = planHostImport(context, out, ["strkon.jpg"], {}, new Set(), ["K štrkon na obisk.gpx"]);
  assert.equal(plan.newPlaces.length, 2);
  const place = plan.newPlaces[0]!;
  assert.equal(place.item.sectionKey, "explore");
  assert.equal(place.item.categoryId, "cat-bike");
  assert.equal(place.item.difficulty, "lahka (T1)");
  assert.equal(place.item.distance, "");
  assert.equal(place.item.body, "<p>Dolžina 8 km.</p><p>Primerna za družine.</p>");
  assert.deepEqual(place.recommendation, { id: place.item.id, categoryId: "bike", name: "K štrkon na obisk-2" });
  // The same name as a plain recommendation is dropped; other names stay.
  assert.deepEqual(plan.patch.recommendations?.map((row) => row.name), ["Rotunda-8", "Gostilna"]);
  assert.deepEqual(plan.images.map((row) => row.itemId), [place.item.id]);
  assert.deepEqual(plan.gpx.map((row) => row.itemId), [place.item.id]);
  // A name-only recommendation of the same place is upgraded, keeping its name.
  assert.deepEqual(plan.newPlaces[1]!.recommendation.name, "Rotunda-8");
  assert.equal(plan.newPlaces[1]!.replaces, "r1");
  assert.deepEqual(plan.skipped.map((row) => row.what), ["Sup"]);
});

test("place names: re-import spelling noise matches, different tours do not", () => {
  const same: Array<[string, string]> = [
    ["K štrkon na obisk", "K štrkon na obisk (K štorkljam na obisk)"],
    ["Neman časa pa nej volej", "Neman časa pa nej vole (Nimam časa in ne volje)"],
    ["EuroVelo 13", "EuroVelo 13 – Slovenia"],
    ["Po poti reformacije", "Po poti reformacije v Prekmurju"],
    ["Rotunda-8", "Rotunda"],
    ["Energijska pot GardEN", "Energijska pot GARDEN"],
  ];
  for (const [a, b] of same) assert.equal(samePlaceName(a, b), true, `${a} ~ ${b}`);
  const different: Array<[string, string]> = [
    ["Pot užitka", "Pot vinotočev"],
    ["Pout svetovnoga prvaka", "Pout svetovnoga rekorda"],
    ["Rotunda", "Rotunda - Vidov brejg"],
    ["Slovenia Green Pannonian Route", "Slovenia Green Wellness Route"],
  ];
  for (const [a, b] of different) assert.equal(samePlaceName(a, b), false, `${a} ≁ ${b}`);
});

test("plan: re-importing the same listing duplicates nothing and adds only a missing GPX", () => {
  const bike = { id: "cat-bike", key: "bike", label: "Kolesarjenje", sectionKey: "explore" };
  const existing = {
    id: "item-1", categoryId: "cat-bike", categoryKey: "bike", sectionKey: "explore",
    title: "K štrkon na obisk (K štorkljam na obisk)", body: "<p>x</p>", gpxRoute: null,
  };
  const context = {
    data: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
      contacts: [], offers: [], events: [], customCategories: [],
      recommendations: [{ id: "item-1", categoryId: "bike", name: existing.title }],
      canonicalItems: [existing],
      media: [{ id: "m1", itemId: "item-1", kind: "image", url: "u", alt: "", position: 0, posterUrl: null }],
    } as unknown as HostOnboardingData,
    contentSections: [],
    recommendationCategories: [{ key: "bike", label: "Kolesarjenje" }],
    placeCategories: [bike],
  };
  const out: HostImportModelOutput = {
    fields: {
      accommodationName: "", address: "", guestPhone: "", guestEmail: "", website: "",
      checkInFrom: "", checkOutUntil: "", wifiName: "", wifiPassword: "", houseRulesParking: "",
    },
    contacts: [], offers: [], events: [], entryTexts: [], newEntries: [], unplaced: [],
    recommendations: [{ categoryKey: "bike", name: "K štrkon na obisk" }],
    newPlaces: [
      { ref: "p1", categoryKey: "bike", title: "K štrkon na obisk-2", body: "x", difficulty: "", duration: "" },
      { ref: "p2", categoryKey: "bike", title: "Rotunda", body: "x", difficulty: "", duration: "" },
      { ref: "p3", categoryKey: "bike", title: "Rotunda-8", body: "x", difficulty: "", duration: "" },
    ],
    images: [{ filename: "strkon.jpg", kind: "photo", target: "p1", reason: "Podstran." }],
    gpx: [{ filename: "strkon.gpx", target: "p1", activity: "cycling", reason: "Podstran." }],
  };
  const plan = planHostImport(context, out, ["strkon.jpg"], {}, new Set(), ["strkon.gpx"]);
  assert.deepEqual(plan.newPlaces.map((row) => row.item.title), ["Rotunda"], "only the genuinely new tour, once");
  assert.equal(plan.patch.recommendations, undefined, "no duplicate name-only row");
  assert.deepEqual(plan.images, [], "existing entry already has a photo");
  assert.deepEqual(plan.unassignedImages.map((row) => row.what), ["strkon.jpg"]);
  assert.deepEqual(plan.gpx.map((row) => row.itemId), ["item-1"], "missing GPX is added to the existing entry");
});
