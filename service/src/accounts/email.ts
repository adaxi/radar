// Email addresses (010 R1.11, design "Email addresses"): trimmed, lower-cased, checked
// against a deliberately loose `local@domain.tld` pattern and at most 254 characters.
// No provider-specific rewriting (dots, `+tags`): those are different addresses.

const MAX_LENGTH = 254;

// One `@`, no whitespace or control characters, and a domain of at least two non-empty
// dot-separated labels.
const PATTERN = /^[^\s@\p{Cc}]+@[^\s@.\p{Cc}]+(?:\.[^\s@.\p{Cc}]+)+$/u;

/** The normalised address, or null when `input` isn't an acceptable email address. */
export function normaliseEmail(input: string): string | null {
  const email = input.trim().toLowerCase();
  if (email.length > MAX_LENGTH || !PATTERN.test(email)) return null;
  return email;
}
