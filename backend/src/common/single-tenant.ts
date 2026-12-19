// Single-business mode. Set ONLY_ACCOUNT_ID in backend/.env to a
// platform_accounts.id and this server serves that one business only:
// sign-up is closed, logins / sessions / public website / bill links of every
// other account are refused, and `npm run prisma:migrate:tenants` migrates
// just that database. Nothing is deleted — remove the setting to undo.
export function onlyAccountId(): string | null {
  return process.env.ONLY_ACCOUNT_ID?.trim() || null;
}

export function accountAllowed(accountId: string | null | undefined): boolean {
  const only = onlyAccountId();
  return !only || accountId === only;
}
