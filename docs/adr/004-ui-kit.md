# ADR-004: One UI kit, no inline button styling

Status: accepted (2026-11-11)

## Context
The settings panel had 100+ inline style objects and four button recipes. A new
copy button shipped without `S.btnSm` and looked like plain text — the class of
bug this ADR removes.

## Decision
`src/client/ui/*` owns Button/Row/Select/Toggle/Modal/Toast/Spinner. Variants and
sizes map to the existing tokens (`S.btn`, `S.btnSm`, `S.btnPrimary`,
`S.btnDanger`). Sections compose primitives; `index.ts` only wires slots and
locale.

## Consequences
- Style changes happen once.
- A source test rejects inline `<button style=...>` outside `ui/`.

## Amendment (2026-12-02, console redesign)
The decision stands; its mechanism moved. The `S.*` inline-style table is gone —
`src/client/styles.ts` now only joins and injects one stylesheet — and `Modal`
was removed with the header badge. Variants and sizes are CSS: `ui/Button.ts`
emits `data-variant` / `data-size`, painted by `global-css.ts`. The guard this
ADR promised is `test/client-account-card-style.test.ts` (every declared class
must still be named by a module; component modules may not paint a literal hex)
plus the popover row assertion in `test/subagent-panel.test.ts`.
