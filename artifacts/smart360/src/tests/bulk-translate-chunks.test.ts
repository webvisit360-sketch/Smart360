import assert from "node:assert/strict";
import test from "node:test";
import { chunkSaveEntries } from "../components/admin/bulk-translate-panel";

test("bulk translation saves stay under the API's 100 kB body limit", () => {
  const long = "<p>" + "Dolgo besedilo s šumniki čšž. ".repeat(120) + "</p>";
  const entries = Array.from({ length: 379 }, (_, i) => ({ model: "item", recordId: `id-${i}`, field: i % 2 ? "body" : "title", source: long, value: long }));
  const chunks = chunkSaveEntries(entries);
  assert.equal(chunks.flat().length, 379);
  assert.deepEqual(chunks.flat().map((e) => e.recordId), entries.map((e) => e.recordId));
  for (const chunk of chunks) {
    const bytes = new TextEncoder().encode(JSON.stringify({ lang: "en", entries: chunk })).length;
    assert.ok(bytes < 100 * 1024, `chunk ${bytes} B`);
    assert.ok(chunk.length <= 25);
  }
  // A single oversize row is still sent alone rather than dropped.
  const huge = { model: "item", recordId: "x", field: "body", source: "a".repeat(70_000), value: "b" };
  assert.deepEqual(chunkSaveEntries([huge, entries[0]!]).map((c) => c.length), [1, 1]);
});
