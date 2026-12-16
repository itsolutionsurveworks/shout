// Joining an organization with an invite code, from the sign-in page: the form's checks, and asking the
// join-org function, which checks everything again and makes the account.
import { USERNAME_RE } from "./members";
import { askPublic, passwordProblem } from "./signup";

export interface Join { code: string; full_name: string; username: string; password: string }
export type JoinField = keyof Join;

// However it was typed or pasted: capitals, no dash or spaces.
export const codeOf = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function checkJoin(v: Join): Partial<Record<JoinField, string>> {
  const e: Partial<Record<JoinField, string>> = {};
  if (v.full_name.length < 2) e.full_name = "Enter your full name.";
  if (!USERNAME_RE.test(v.username)) e.username = "Use 3 to 30 letters, digits, dots, dashes or underscores.";
  const password = passwordProblem(v.password, v.username);
  if (password) e.password = password;
  return e;
}

// Whose code is it? (An organization that is full or closed is refused here, before the rest of the form.)
export const checkCode = (code: string) => askPublic<{ org_name: string }, JoinField>("join-org", { action: "check", code });
export const joinOrg = (v: Join) => askPublic<{ ok: true }, JoinField>("join-org", { action: "join", ...v });
