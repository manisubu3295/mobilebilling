// How attendance turns into pay. Each rule is a shop-wide switch (Staff & Pay
// → Pay rules); all on by default, which is how pay was worked out before.
export interface PayRules {
  absentCut: boolean;        // Absent: one day's salary is taken off
  halfDayCut: boolean;       // Half day: half a day's salary is taken off
  halfDayAllowance: boolean; // Half day: half the daily allowance is paid
  leavePaid: boolean;        // Leave: paid (no cut). Off → cut like an absent day
  prorateMonth: boolean;     // Running month: salary counted only up to today
}

export const DEFAULT_PAY_RULES: PayRules = {
  absentCut: true, halfDayCut: true, halfDayAllowance: true, leavePaid: true, prorateMonth: true,
};

export const PAY_RULE_KEYS = Object.keys(DEFAULT_PAY_RULES) as (keyof PayRules)[];

export function readPayRules(json: unknown): PayRules {
  const saved = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  return Object.fromEntries(
    PAY_RULE_KEYS.map((k) => [k, typeof saved[k] === 'boolean' ? saved[k] : DEFAULT_PAY_RULES[k]]),
  ) as unknown as PayRules;
}
