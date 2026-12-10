const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const dayFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const dayTimeFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const fmtDate = (d: Date) => dateFmt.format(d);
/** Day and month only, e.g. "7 Dec" (order follows the user's locale). */
export const fmtDay = (d: Date | number) => dayFmt.format(d);
/** Day, month and time, e.g. "7 Dec, 1:42 pm". */
export const fmtDayTime = (d: Date | number) => dayTimeFmt.format(d);

/** The message of a caught error (anything thrown, not only Errors). */
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A count with its noun: "1 recording", "3 recordings" (`many` for irregular plurals). */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function fmtScore(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: Number.isInteger(n) ? 0 : 1 });
}
