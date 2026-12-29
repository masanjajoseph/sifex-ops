/**
 * Standard signature dimensions, matched to the 10em × 4em (5:2) signing slots
 * on payment vouchers, leave/loan forms and office documents.
 */
export const SIGNATURE_STANDARD = {
  width: 1000,
  height: 400,
  aspect: "5:2" as const,
  ratio: 2.5,
} as const;
