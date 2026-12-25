/** Límites de los importes del alta. El servidor exige un capital mayor que 0 €, de ahí el céntimo. */
export const INITIAL_CAPITAL_LIMITS = { min: 0.01, max: 100_000_000, decimals: 2 } as const;
export const MONTHLY_CONTRIBUTION_LIMITS = { min: 0, max: 100_000_000, decimals: 2 } as const;
