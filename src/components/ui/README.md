# UI primitives

- `AppButton`: solid, bordered, text and danger buttons, with a loading spinner.
- `AppCard`: white bordered panel with an optional icon, title, description and actions.
- `AppDialog`: the modal shell. Esc, backdrop click, Tab kept inside, focus returned on close.
- `RowMenu`: the ⋯ button at the end of a table row and its menu; keyboard arrows, Esc, never clipped.
- `AppSelect`: the dropdown, used instead of `<select>`: a soft pill with its own list of choices.
- `PageToolbar`: the strip on top of a Manage page: organization tile, search box, filters, actions.
- `EmptyState`: "nothing here", in the middle of the space left to it (so what holds it is a column).
- `SeatBar`: how full an organization is.
- `.field` in `src/style.css`: a text box on a page or in a dialog.
- `AppToast`: the short message at the bottom of a view (`useToast()` in `src/lib/toast.ts`).

Dialogs with their own look, side panels and popovers use `useDialog` / `useEscape` from
`src/lib/dismiss.ts`, so Esc always closes the top-most layer only.

Text stays at the app's 12px maximum (no `text-[Npx]`).

## Nothing reloads just because you came back

- A screen or tab stays alive when you leave it (`<KeepAlive>`): register what listens or floats in `onActivated`, undo it in `onDeactivated`.
- A scrolling list gets `v-keep-scroll` (`lib/keepScroll.ts`); a chat gets `v-keep-scroll.end`. `ScrollHint` has it already.
- Fetched data is never held only inside a component: use `resource()` (`lib/resource.ts`, memory) or a `lib/` module with `cached()` (disk).
- A live subscription goes through `live()` (`lib/live.ts`), which rebuilds it and catches up.
