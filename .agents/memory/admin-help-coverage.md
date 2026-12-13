---
name: Admin help coverage
description: Why admin help bubbles silently go missing and how to check coverage.
---
Help bubbles are dictionary-driven, so a button without a matching label or `data-help` shows nothing, and nothing reports the gap. Disabled buttons with `pointer-events-none` also never receive hover events. The owner reported both problems on 13. 12. 2026.

**Why:** The owner expects help on every key button, including greyed-out ones such as the item-dialog translation button.

**How to apply:**
- Keep admin buttons hoverable when disabled.
- For dynamic labels (ternaries, mapped arrays, template strings), add `data-help`.
- To find gaps, run a TypeScript-AST audit over admin TSX that resolves every Button/TabsTrigger label with `findAdminHelp`. Progress-state labels ending in »…« may stay silent.
