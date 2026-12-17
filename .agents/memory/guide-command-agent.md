---
name: Guide command agent boundary
description: Rules for the operator-only »Ukaz« mode that writes directly to a guide draft.
---
- The owner (13 Dec 2026) overrode "agent writes only to the form": »Ukaz« writes directly to the guide draft, but only after a preview plus a second confirmation dialog.
**Why:** owner wants a main agent that executes placements, copies and create/delete in the admin.
**How to apply:** keep preview write-free; staged plan is claimed once (409 on reuse); every target re-checked against the tenant at execution; deletes are always soft (trash); cross-guide copies use isolated file copies; learning only via operator-confirmed "remember" rules and placements, never facts.
- Model asks back instead of guessing when a source guide name is ambiguous (two "Apartmaji Meli Pu" tenants exist in dev) — expected, not a bug.

The owner approved one exception to trash-only deletion: clearing an entire Slovenian item description also clears its translations on save. Agent commands may selectively clear just descriptions in specified languages, not titles or media.
**Why:** a duplicated guide can retain descriptions from the source accommodation in other languages even after the Slovenian text is removed.
**How to apply:** edits to nonempty text only mark translations stale. Existing translations without a source need explicit review; no backfill. A remembered instruction can guide the preview, never authorize deletion.

The operator wants »Ukaz« to understand the intent, not require literal phrases. A request to clean up translations left from a duplicated guide means foreign descriptions lacking Slovenian, not every translation from that source.
**Why:** missing Slovenian text is observable; provenance of a particular translation cannot be inferred just from the name of the copied guide.
**How to apply:** let the model interpret paraphrases and confirmed global vocabulary. Determine matching rows from the current draft, never from guessed item IDs or remembered facts. Keep questions read-only.

»Ukaz« should remember what it did at least today, separately from global vocabulary lessons.
**Why:** the operator chains commands, e.g. removing photos precisely where the agent just cleared foreign descriptions. Current empty descriptions cannot prove that action.
**How to apply:** only follow stable references from confirmed successful changes in that guide, never infer prior targets from titles, inactive drafts or failed plans. For legacy records without stable IDs the owner needs a way to continue: offer only unique full-path matches for manual selection; never preselect these or substitute every empty description.

Keep a direct reply field after every answer, including no-change reports, previews and completed operations. Treat the latest operator message as the current request.
**Why:** the owner expects short answers to refer to the alternatives just offered. When the original request was presented as the active command, the model repeated the deletion plan instead of explaining the result. Replies never authorize execution.

The operator wants explicit instructions to remove images, videos and item titles together or separately without debating an unambiguous scope.
**Why:** offering only photographs when the other fields were explicitly requested failed the intended workflow. Keep the operator preview and confirmation, and do not remove an entire item to clear fields.
