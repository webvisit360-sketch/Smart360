import test from "node:test";
import assert from "node:assert/strict";
import { findAdminHelp, normalizeHelpLabel } from "../lib/admin-help";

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
