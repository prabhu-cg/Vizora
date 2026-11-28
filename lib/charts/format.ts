import { z } from "zod";

/** How numbers are written on a chart: axes, labels, tooltips and number tiles. */
export const NUMBER_FORMATS = ["auto", "number", "compact", "percent", "currency"] as const;
export type NumberFormatKind = (typeof NUMBER_FORMATS)[number];

export const NUMBER_FORMAT_LABEL: Record<NumberFormatKind, string> = {
  auto: "Automatic",
  number: "Number (1,234.5)",
  compact: "Compact (1.2K, 3.4M)",
  percent: "Percent (0.256 shows as 26%)",
  currency: "Currency",
};

export const CURRENCIES = ["USD", "EUR", "GBP", "INR", "JPY", "CNY", "AUD", "CAD", "CHF"] as const;

export const numberFormatSchema = z.object({
  kind: z.enum(NUMBER_FORMATS).default("auto"),
  /** Digits after the point. Absent means a sensible number for the format. */
  decimals: z.number().int().min(0).max(6).optional(),
  currency: z.enum(CURRENCIES).default("USD"),
});
export type NumberFormat = z.infer<typeof numberFormatSchema>;
export const DEFAULT_NUMBER_FORMAT: NumberFormat = { kind: "auto", currency: "USD" };

export const DATE_FORMATS = ["auto", "short", "long", "iso"] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export const DATE_FORMAT_LABEL: Record<DateFormat, string> = {
  auto: "Automatic (Mar 2026)",
  short: "Short (10 Mar 2026)",
  long: "Long (10 March 2026)",
  iso: "As in the data (2026-03-10)",
};

/**
 * A function that writes a number the chosen way, or `undefined` for "Automatic" so the
 * chart's own default applies. Non-finite values come out as an en dash, never "NaN".
 */
export function makeNumberFormatter(spec: NumberFormat | undefined): ((n: number) => string) | undefined {
  if (!spec || spec.kind === "auto") return undefined;
  const d = spec.decimals;
  const fixed = d === undefined ? {} : { minimumFractionDigits: d, maximumFractionDigits: d };
  const options: Intl.NumberFormatOptions =
    spec.kind === "number" ? { maximumFractionDigits: d ?? 2, ...fixed }
    : spec.kind === "compact" ? { notation: "compact", maximumFractionDigits: d ?? 1 }
    : spec.kind === "percent" ? { style: "percent", maximumFractionDigits: d ?? 0, ...fixed }
    : { style: "currency", currency: spec.currency, ...fixed };
  const nf = new Intl.NumberFormat("en", options);
  return (n) => (Number.isFinite(n) ? nf.format(n) : "–");
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * A date bucket as the chart groups it ("2026", "2026-03", "2026-03-10") in a friendlier
 * form. Anything that is not such a bucket is returned untouched.
 */
export function formatDateKey(key: string, style: DateFormat): string {
  if (style === "iso") return key;
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(key);
  if (!m) return key;
  const [, y, mo, dd] = m;
  const months = style === "long" ? MONTHS_LONG : MONTHS_SHORT;
  const month = mo ? months[Number(mo) - 1] : undefined;
  if (mo && !month) return key; // not a real month
  const rest = key.slice(m[0].length);
  if (!mo) return `${y}${rest}`;
  if (!dd) return `${month} ${y}${rest}`;
  return `${Number(dd)} ${month} ${y}${rest}`;
}

/** Notes and the source line under a chart, wrapped to a readable width. Empty when there are neither. */
export function footerLines(note: string, source: string, width = 120): string[] {
  const wrap = (text: string, max = 2): string[] => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    const out: string[] = [];
    let line = "";
    for (const w of words) {
      if (line && line.length + 1 + w.length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
    }
    if (line) out.push(line);
    if (out.length > max) { const kept = out.slice(0, max); kept[max - 1] = `${kept[max - 1]!.slice(0, Math.max(1, width - 1))}…`; return kept; }
    return out;
  };
  return [...wrap(note), ...(source.trim() ? wrap(`Source: ${source.trim()}`, 1) : [])];
}
