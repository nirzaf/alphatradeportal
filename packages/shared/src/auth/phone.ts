export function normalizeSriLankanMobile(value: string): string | null {
  const compact = value.trim().replace(/[\s()-]/g, "");
  let nationalNumber = compact;
  if (compact.startsWith("+94")) nationalNumber = `0${compact.slice(3)}`;
  else if (compact.startsWith("94")) nationalNumber = `0${compact.slice(2)}`;
  if (!/^07\d{8}$/.test(nationalNumber)) return null;
  return `+94${nationalNumber.slice(1)}`;
}

export function isEmailIdentifier(value: string): boolean {
  return value.includes("@");
}
