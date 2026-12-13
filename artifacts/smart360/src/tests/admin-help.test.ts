import test from "node:test";
import assert from "node:assert/strict";
import { findAdminHelp, normalizeHelpLabel } from "../lib/admin-help";
import { readFileSync } from "node:fs";

test("labels normalise away counts, sizes and decoration", () => {
  assert.equal(normalizeHelpLabel("Shrani izbrane datume (5)"), "shrani izbrane datume");
  assert.equal(normalizeHelpLabel("78 % pripravljen"), "pripravljen");
  assert.equal(normalizeHelpLabel("+ Dodaj …"), "dodaj");
  assert.equal(normalizeHelpLabel("Sprosti 12,4 MB"), "sprosti");
});

test("core admin buttons have help", () => {
  for (const label of ["Objavi spremembe", "Prenesi v vodnik", "Uvozni agent", "Poišči datume", "Sporočila\n2", "Razvrsti: Ime", "Odjavi povsod (3)"]) {
    assert.ok(findAdminHelp(label), label);
  }
});

test("contextual labels follow the active admin tab", () => {
  assert.match(findAdminHelp("Potrdi", { context: "Naročila\n1" })!, /naročilo/);
  assert.match(findAdminHelp("Potrdi", { context: "Okolica" })!, /razdaljo/);
  assert.ok(findAdminHelp("Potrdi"));
});

test("specific prefixes win over generic fallbacks; unknown labels stay silent", () => {
  assert.match(findAdminHelp("Odstrani kontakt Policija")!, /nujni kontakt/);
  assert.match(findAdminHelp("Premakni zemljevid navzgor")!, /vrstnem redu/);
  assert.match(findAdminHelp("", { testId: "button-toggle-panorama-3" })!, /panoramo/);
  assert.equal(findAdminHelp("Nekaj čisto neznanega"), null);
});

test("disabled admin buttons stay hoverable so help can explain them", () => {
  const button = readFileSync(new URL("../components/ui/button.tsx", import.meta.url), "utf8");
  const admin = button.slice(button.indexOf("const adminButtonVariants"));
  assert.doesNotMatch(admin.slice(0, admin.indexOf("{")), /pointer-events-none/);
});

test("translations tab explains every control", () => {
  const editor = readFileSync(new URL("../components/admin/translations-editor.tsx", import.meta.url), "utf8");
  assert.match(editor, /data-testid="translations-guide"/);
  assert.equal((editor.match(/data-help=/g) ?? []).length, 5);
  const bulk = readFileSync(new URL("../components/admin/bulk-translate-panel.tsx", import.meta.url), "utf8");
  assert.match(editor, /<BulkTranslatePanel/);
  assert.equal((bulk.match(/<Button/g) ?? []).length, (bulk.match(/data-help=/g) ?? []).length);
});

test("switches, editor tools and icon pickers have their own help", () => {
  for (const label of ["Vidna gostom", "Viden gostom", "Aktivna za to namestitev", "Omogoči naročanje", "Razprodano", "Pokaži celotno strukturo", "Krepko", "Uveljavi", "Skrito za goste"]) {
    assert.ok(findAdminHelp(label), label);
  }
  assert.ok(findAdminHelp("Izberi ikono: Plaža"));
  assert.ok(findAdminHelp("", { testId: "switch-system-tile-weather" }));
});
