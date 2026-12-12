import { en } from "./translations/en.js";
import { si } from "./translations/si.js";
import { ta } from "./translations/ta.js";
import { whatsapp } from "./translations/whatsapp.js";

export const translations = {
  en: { ...whatsapp.en, ...en },
  ta: { ...whatsapp.ta, ...ta },
  si: { ...whatsapp.si, ...si },
};
