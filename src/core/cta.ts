import { loadConfig } from './config.js';

/**
 * One call to action for the whole film: what the narrator says at the end, what the CTA end screen
 * shows and what the platform descriptions ask for. Set in config.scripts.cta (panel: Ustawienia → Skrypty).
 */
export type CtaMode = 'profile' | 'comment' | 'website' | 'custom';
export interface CtaConfig {
  mode?: CtaMode;
  /** comment mode: the word viewers should comment, e.g. "LAMPA" */
  keyword?: string;
  /** website mode: address to say, e.g. "luviastore.pl" */
  url?: string;
  /** custom mode: own wording */
  text?: string;
}

export function ctaConfig(): Required<Pick<CtaConfig, 'mode'>> & CtaConfig {
  const c = loadConfig().scripts.cta ?? {};
  const mode: CtaMode = (['profile', 'comment', 'website', 'custom'] as const).includes(c.mode as CtaMode) ? (c.mode as CtaMode) : 'profile';
  return { ...c, mode, keyword: c.keyword?.trim() || 'LINK', url: c.url?.trim() || '', text: c.text?.trim() || '' };
}

/** Instruction for the script writers / viral editor (appended to their prompts). */
export function ctaScriptInstruction(): string {
  const c = ctaConfig();
  const body = {
    comment: `widz ma napisać w komentarzu słowo „${c.keyword}”, a Ty wyślesz mu link w wiadomości (np. „Napisz w komentarzu ${c.keyword}, a wyślę ci link”).`,
    website: `widz ma wejść na stronę ${c.url || loadConfig().shopName} (np. „Wejdź na ${c.url || loadConfig().shopName}”). Adres zapisz dokładnie tak.`,
    profile: 'link znajduje się w Twoim profilu (np. „Link znajdziesz w moim profilu”).',
    custom: c.text ? `dokładnie w tym duchu: „${c.text}”.` : 'link znajduje się w Twoim profilu.',
  }[c.mode];
  return `\n\nWEZWANIE DO DZIAŁANIA (CTA) — OBOWIĄZKOWE, ustawione przez właściciela sklepu: ostatnie zdanie skryptu mówi, że ${body} Nie używaj innego CTA (żadnego „link w bio” ani „link w opisie”, jeśli nie jest to powyższe).\n`;
}

/** Allowed for the validator: the configured CTA is not an invented fact. */
export function ctaValidatorNote(): string {
  const c = ctaConfig();
  const what = { comment: `prośba o komentarz „${c.keyword}” i wysłanie linku w wiadomości`, website: `adres strony ${c.url}`, profile: '„link w profilu”', custom: c.text || '„link w profilu”' }[c.mode];
  const site = c.mode === 'website' && c.url ? ` Adres ${c.url} to sklep właściciela: jest POPRAWNY, nawet jeśli w danych produktu jest inny link — nigdy nie zgłaszaj go jako niezgodności.` : '';
  return `- ustawione przez właściciela CTA: ${what}.${site}\n`;
}

/** Headline of the CTA end screen in the video. */
export function ctaHeadline(): string | undefined {
  const c = ctaConfig();
  if (c.mode === 'comment') return `Napisz „${c.keyword}”`;
  if (c.mode === 'website') return c.url || undefined;
  if (c.mode === 'profile') return 'Link w profilu';
  return undefined;
}

/** For the descriptions agent: the same CTA in the post text. */
export function ctaCaptionInstruction(): string {
  const c = ctaConfig();
  const body = {
    comment: `w każdym opisie poproś o komentarz „${c.keyword}”, a link wyślesz w wiadomości (zamiast „link w bio”).`,
    website: `w każdym opisie kieruj na stronę ${c.url} (zamiast „link w bio”).`,
    profile: 'w opisach TikTok i Instagram CTA to „link w profilu”.',
    custom: c.text ? `CTA w opisach w duchu: „${c.text}”.` : 'w opisach TikTok i Instagram CTA to „link w profilu”.',
  }[c.mode];
  return `\n\nCTA USTAWIONE PRZEZ SKLEP: ${body}\n`;
}

/** Text that may contain digits/words the static checks must accept. */
export const ctaFactText = () => {
  const c = ctaConfig();
  return `${c.keyword} ${c.url} ${c.text}`;
};
