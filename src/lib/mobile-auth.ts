export const SECURITY_QUESTIONS = [
  "What is your favorite color?",
  "What was your first school name?",
  "What is your favorite pet's name?",
  "What city were you born in?",
] as const;

export function normalizeMobileNumber(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 10);
}

export function isValidMobileNumber(phone: string): boolean {
  return /^\d{10}$/.test(phone);
}

export function phoneToAuthEmail(phone: string): string {
  return `${phone}@printocy.local`;
}

export function normalizeSecurityAnswer(answer: string): string {
  return answer.trim().toLowerCase();
}
