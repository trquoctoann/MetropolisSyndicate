# Gemini assignment · Wave 09, revision 6

Continue the existing uncommitted Wave 09 tree. Read [AGENTS.md](../AGENTS.md), [HANDOFF.md](../HANDOFF.md), the [acceptance plan](../docs/ACCEPTANCE.md), the [Wave 09 brief](09-brief.md), [R5 review](09-r5.md) and [R5 browser checks](09-r5.browser.mjs). W9-R4a is closed. **Fix W9-R5a only**, with a focused change to the new table roster and its regression coverage.

## Required result

1. Reproduce at 360×780 in VI and EN. In the first setup seat, type “Minh” and press Tab. The name survives but has 0 px of usable text width. See [VI evidence](09-r5-vi-360.png) and [EN evidence](09-r5-en-375.png). Inspect the [four controls](../web/app.js#L1921) and the [compact grid](../web/styles.css#L2271).
2. Give every seat a readable, editable name field. Prefer a local responsive CSS change. For example, put the avatar and flexible name field on the first row and the seat kind and strategy below. Keep the name legible after blur, preserve long accented names in full when editing, and keep the controls usable with touch and keyboard. Avoid tiny type, clipped controls and horizontal page overflow. Preserve the laptop layout.
3. Verify VI and EN at 360×780, 375×812, 390×844 and 1280×900, covering 4–6 seats, hotseat and multiplayer. Switch VI → EN → VI with a typed Vietnamese name and a non-default bot strategy. Preserve the name, seat assignments, underlying strategy IDs, enabled states, avatars and rule choices. Confirm that the table starts with the intended identities.
4. Add permanent regression coverage for the real rendered layout. Check usable field space or visible text after focus leaves the field. A stored input value and page width alone cannot detect this defect. Keep browser tooling separate from the dependency-free game suite if needed. Do not edit Codex checks, hard-code the sample name or weaken existing assertions.

## Verification and delivery

Run the [R4 verification block](09-r4.md#reproduction) plus the following browser suite with the same Playwright and Edge setup.

```powershell
node --test --test-reporter=spec reviews/09-r5.browser.mjs
```

Target 8/8 in R5 and retain the previous 374 active checks, for 382/382. Report actual product tests, replay examples, 16 standalone references, the archived pair and the 308-command owner replay separately. Include failures, skips and limitations.

Save fresh phone evidence for both languages with the keyboard focus outside the name field and a laptop control in `deliveries/09-r6-screenshots/`. Use disposable names and omit credentials. Write `deliveries/09-r6.md` in English using the [delivery template](../docs/DELIVERY.md). Map W9-R5a to changed files, regression tests, observed usable widths and screenshots.

Preserve all earlier submissions, reviews, localization fixes, 3D presentation and game behavior. Leave the advisory ledger wording for later. No changes to rules, balance, eligibility, scoring, replay, engine or server. Do not commit, push, publish, deploy or start another wave.

End with standalone `READY_FOR_REVIEW` or `BLOCKED` with the specific dependency. Stop for independent Codex review.
