/** Each unit with how many seconds it lasts, largest first; a month is 30 days, a year 365. */
const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
	["year", 365 * 86400],
	["month", 30 * 86400],
	["day", 86400],
	["hour", 3600],
	["minute", 60],
];

/**
 * Calendar days from `at` to `now` in the local time zone, midnight to
 * midnight: a day of a daylight saving change, 23 or 25 hours, counts as one.
 */
function calendarDays(at: number, now: Date): number {
	const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	return Math.round((midnight(now) - midnight(new Date(at))) / 86400000);
}

/**
 * How long ago `then` was, in `locale`: « il y a 5 min », "2 hr. ago",
 * « hier », « il y a 2 ans ». It counts in the largest whole unit (minute
 * to year, rounded down), abridged up to days and spelled out beyond,
 * where the short forms read badly (« il y a 2 a »). From a day on, days
 * are calendar days, so « hier » is always the day before today: 25 hours
 * ago at ten past midnight is « avant-hier ». Under 24 hours it stays in
 * hours, across midnight too. Under a minute, and for a time ahead of
 * `now` (a clock set differently), it says « maintenant » / "now". Null
 * for a date that does not parse.
 */
export function relativeTime(then: string | Date, locale: string, now: Date = new Date()): string | null {
	const at = then instanceof Date ? then.getTime() : Date.parse(then);
	if (Number.isNaN(at)) return null;
	const seconds = Math.max(0, (now.getTime() - at) / 1000);
	const format = (style: "short" | "long") => new Intl.RelativeTimeFormat(locale, { numeric: "auto", style });
	for (const [unit, length] of UNITS) {
		if (seconds < length) continue;
		const style = unit === "month" || unit === "year" ? "long" : "short";
		const count = unit === "day" ? calendarDays(at, now) : Math.floor(seconds / length);
		return format(style).format(-count, unit);
	}
	return format("short").format(0, "second");
}
