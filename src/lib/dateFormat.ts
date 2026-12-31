export type DateFormat = "DD.MM.YYYY" | "DD/MM/YYYY" | "MM/DD/YYYY" | "YYYY-MM-DD" | "long-en" | "long-hy";

export const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: "DD.MM.YYYY", label: "DD.MM.YYYY" },
  { value: "DD/MM/YYYY", label: "DD/MM/YYYY" },
  { value: "MM/DD/YYYY", label: "MM/DD/YYYY" },
  { value: "YYYY-MM-DD", label: "YYYY-MM-DD" },
  { value: "long-en",    label: "Long (English)" },
  { value: "long-hy",    label: "Long (Armenian)" },
];

export const DEFAULT_DATE_FORMAT: DateFormat = "DD.MM.YYYY";

// Month names are spelled out here rather than taken from Intl, because
// browsers ship incomplete locale data (many lack Armenian entirely).
const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
// Genitive forms, as used in dates ("28 սեպտեմբերի").
const MONTHS_HY = [
  "հունվարի", "փետրվարի", "մարտի", "ապրիլի", "մայիսի", "հունիսի",
  "հուլիսի", "օգոստոսի", "սեպտեմբերի", "հոկտեմբերի", "նոյեմբերի", "դեկտեմբերի",
];

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Today's date in the viewer's local time zone as "YYYY-MM-DD". */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Formats a "YYYY-MM-DD" calendar date. The date is treated as a plain
 * calendar day, never shifted by time zone. Returns "" for invalid input.
 */
export function formatDate(iso: string, format: DateFormat): string {
  const m = ISO_DATE.exec(iso);
  if (!m) return "";
  const [, yyyy, mm, dd] = m;
  const year = Number(yyyy), month = Number(mm), day = Number(dd);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";

  switch (format) {
    case "DD.MM.YYYY": return `${dd}.${mm}.${yyyy}`;
    case "DD/MM/YYYY": return `${dd}/${mm}/${yyyy}`;
    case "MM/DD/YYYY": return `${mm}/${dd}/${yyyy}`;
    case "YYYY-MM-DD": return `${yyyy}-${mm}-${dd}`;
    case "long-en": return `${day} ${MONTHS_EN[month - 1]} ${year}`;
    case "long-hy": return `${day} ${MONTHS_HY[month - 1]}, ${year} թ.`;
  }
}
