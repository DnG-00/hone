const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

export const fmtDate = (d: Date) => dateFmt.format(d);
/** Day and month only, e.g. "7 Dec" (order follows the user's locale). */
export const fmtDay = (d: Date | number) => dayFmt.format(d);

export function fmtScore(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: Number.isInteger(n) ? 0 : 1 });
}
