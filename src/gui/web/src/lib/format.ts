export const secs = (ms?: number) => (ms === undefined ? '–' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
export const time = (t?: number | string) => (t ? new Date(t).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '–');
export const dateTime = (t?: number | string) => (t ? new Date(t).toLocaleString('pl-PL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–');
export const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
export const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
export const PLATFORM_LABEL: Record<string, string> = { tiktok: 'TikTok', facebook: 'Facebook', youtube: 'YouTube', instagram: 'Instagram' };
