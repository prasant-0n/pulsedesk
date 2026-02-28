export interface RedactionResult {
  sanitized: string;
  hasSensitivePaymentData: boolean;
  redactionCounts: {
    cards: number;
    secrets: number;
    emails: number;
    phones: number;
    govIds: number;
    ips: number;
  };
}

export function passesLuhnCheck(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) {
    return false;
  }
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (Number.isNaN(digit)) {
      return false;
    }
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const CARD_CANDIDATE_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const SECRET_RE =
  /\b(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{12,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const GOV_ID_RE =
  /\b(?:\d{3}-\d{2}-\d{4}|[A-Z]{5}\d{4}[A-Z]|\d{4}[ -]\d{4}[ -]\d{4})\b/g;
const PHONE_RE = /(?<!\w)(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}(?!\w)/g;
const IPV4_RE = /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g;

export function redactPii(input: string): RedactionResult {
  let cards = 0;
  let secrets = 0;
  let emails = 0;
  let phones = 0;
  let govIds = 0;
  let ips = 0;

  let text = input.normalize('NFKC');

  text = text.replace(SECRET_RE, () => {
    secrets += 1;
    return '[REDACTED_SECRET]';
  });

  text = text.replace(CARD_CANDIDATE_RE, (match) => {
    const digits = match.replace(/\D/g, '');
    if (passesLuhnCheck(digits)) {
      cards += 1;
      return '[REDACTED_CARD]';
    }
    return match;
  });

  text = text.replace(EMAIL_RE, () => {
    emails += 1;
    return '[REDACTED_EMAIL]';
  });

  text = text.replace(GOV_ID_RE, () => {
    govIds += 1;
    return '[REDACTED_GOV_ID]';
  });

  text = text.replace(IPV4_RE, () => {
    ips += 1;
    return '[REDACTED_IP]';
  });

  text = text.replace(PHONE_RE, () => {
    phones += 1;
    return '[REDACTED_PHONE]';
  });

  return {
    sanitized: text,
    hasSensitivePaymentData: cards > 0,
    redactionCounts: { cards, secrets, emails, phones, govIds, ips },
  };
}
