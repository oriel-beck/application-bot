/** Display helpers. */

export function usd(value: number | null | undefined, digits?: number): string {
  if (value === null || value === undefined) return '—';
  const d = digits ?? (Math.abs(value) < 1 ? 3 : 2);
  return `$${value.toFixed(d)}`;
}

export function percent(used: number, limit: number): number {
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, (used / limit) * 100));
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "in 3 hours", "5 minutes ago". */
export function relative(date: string | Date | null | undefined, now = Date.now()): string {
  if (!date) return '—';
  const diff = new Date(date).getTime() - now;
  const abs = Math.abs(diff);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000]
  ];
  for (const [unit, ms] of units) {
    if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  }
  return diff >= 0 ? 'in under a minute' : 'just now';
}

export function dateTime(date: string | Date | null | undefined): string {
  if (!date) return '—';
  return new Date(date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function perMillion(value: number): string {
  return value < 1 ? `$${value.toFixed(2)}` : `$${value.toFixed(value < 10 ? 2 : 0)}`;
}

/** "Today", "Yesterday", "Previous 7 days", ... for the chat list. */
export function dayGroup(date: string, now = new Date()): string {
  const d = new Date(date);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const t = d.getTime();
  if (t >= startOfToday) return 'Today';
  if (t >= startOfToday - 86_400_000) return 'Yesterday';
  if (t >= startOfToday - 7 * 86_400_000) return 'Previous 7 days';
  if (t >= startOfToday - 30 * 86_400_000) return 'Previous 30 days';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function displayName(user: { username: string | null; displayName: string | null } | null | undefined) {
  return user?.displayName || user?.username || 'Unknown user';
}

export function roleColor(color: number): string | undefined {
  return color ? `#${color.toString(16).padStart(6, '0')}` : undefined;
}

/** sessionStorage key for the code on the Check & simulate page. */
export const TOOLS_CODE_KEY = 'bdfd-ai:tools-code';

/** A Markdown code block for `code`, with a fence longer than any backtick run inside it. */
export function fenced(code: string, language: string): string {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${code}\n${fence}`;
}
