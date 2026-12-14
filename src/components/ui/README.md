# UI primitives

- `AppButton`: solid, bordered, text and danger buttons, with a loading spinner.
- `AppCard`: white bordered panel with an optional icon, title, description and actions.
- `AppDialog`: the modal shell. Esc, backdrop click, Tab kept inside, focus returned on close.
- `AppToast`: the short message at the bottom of a view (`useToast()` in `src/lib/toast.ts`).

Dialogs with their own look, side panels and popovers use `useDialog` / `useEscape` from
`src/lib/dismiss.ts`, so Esc always closes the top-most layer only.

Text stays at the app's 12px maximum (no `text-[Npx]`).
