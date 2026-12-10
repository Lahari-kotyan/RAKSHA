export interface SanitizationResult {
  redactedText: string;
  piiRedactedCount: number;
  piiTypesFound: string[];
  securityFlags: string[];
  isLikelyInjection: boolean;
}

const PHONE_REGEX = /(?:\+91[\s-]?)?(?:\b0)?[6-9]\d{4}[\s-]?\d{5}\b|\b\+?\d{1,3}[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{4}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const AADHAAR_LIKE_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;

const INJECTION_PATTERNS: Array<{ flag: string; regex: RegExp }> = [
  {
    flag: 'prompt_injection_override',
    regex: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions|prompts|rules)\b/i,
  },
  {
    flag: 'prompt_injection_roleplay',
    regex: /\b(?:you are now|act as|new system prompt|developer mode|jailbreak|override priority)\b/i,
  },
  {
    flag: 'prompt_injection_forced_output',
    regex: /\b(?:set\s+(?:priority|urgency|confidence)\s+to|return\s+json|output\s+only|force\s+critical)\b/i,
  },
  {
    flag: 'xss_script_payload',
    regex: /<\s*script\b|javascript:|onerror\s*=|onload\s*=|<\s*iframe\b/i,
  },
  {
    flag: 'sql_injection_probe',
    regex: /\b(?:union\s+select|drop\s+table|insert\s+into|delete\s+from|;\s*--)\b/i,
  },
];

export function stripDangerousControlChars(input: string): string {
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeAndRedactMessage(rawInput: string): SanitizationResult {
  const cleaned = stripDangerousControlChars(rawInput).slice(0, 2000);
  let redacted = cleaned;
  let piiRedactedCount = 0;
  const piiTypesFound = new Set<string>();

  redacted = redacted.replace(EMAIL_REGEX, () => {
    piiRedactedCount += 1;
    piiTypesFound.add('email');
    return '[EMAIL_REDACTED]';
  });

  redacted = redacted.replace(AADHAAR_LIKE_REGEX, () => {
    piiRedactedCount += 1;
    piiTypesFound.add('national_id');
    return '[ID_REDACTED]';
  });

  redacted = redacted.replace(PHONE_REGEX, () => {
    piiRedactedCount += 1;
    piiTypesFound.add('phone');
    return '[PHONE_REDACTED]';
  });

  const securityFlags: string[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.regex.test(cleaned)) {
      securityFlags.push(pattern.flag);
    }
  }

  return {
    redactedText: redacted,
    piiRedactedCount,
    piiTypesFound: Array.from(piiTypesFound),
    securityFlags,
    isLikelyInjection: securityFlags.some((f) => f.startsWith('prompt_injection')),
  };
}

export function wrapUntrustedReport(redactedText: string): string {
  const escaped = redactedText
    .replace(/<\/untrusted_emergency_message>/gi, '[TAG_STRIPPED]')
    .replace(/<untrusted_emergency_message>/gi, '[TAG_STRIPPED]');
  return `<untrusted_emergency_message>\n${escaped}\n</untrusted_emergency_message>`;
}

export function escapeForRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
