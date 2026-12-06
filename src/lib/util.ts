export function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export function maskPhone(phone?: string | null): string {
  if (!phone) return "No number provided";
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "No number provided";
  return `+91 ***** ${digits.slice(-4)}`;
}
