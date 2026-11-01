import type { CaptionLook, Motion, Transition } from './types';

/**
 * Style presets. Each film of a product gets a different one, so the five films differ in cut
 * rhythm, camera movement, transitions, caption look and opening — platforms penalise
 * repetitive content. The editing agent works inside its preset.
 */
export interface StylePreset {
  id: string;
  label: string;
  /** shown to the agent */
  description: string;
  /** shot length range (ms) */
  cutMinMs: number;
  cutMaxMs: number;
  motions: Motion[];
  transitions: Transition[];
  caption: CaptionLook;
  /** how the film opens (different for every preset) */
  opening: string;
}

export const PRESETS: StylePreset[] = [
  {
    id: 'agresywny',
    label: 'Szybki / agresywny',
    description: 'Bardzo szybkie cięcia, mocne „punch-in” zoomy, krótkie hasła po 2 słowa na środku ekranu, ostre przejścia (zoom, glitch, whip).',
    cutMinMs: 700,
    cutMaxMs: 1700,
    motions: ['punch', 'zoom-in', 'pan-left', 'pan-right'],
    transitions: ['cut', 'zoom', 'glitch', 'whip'],
    caption: { style: 'pop', position: 'center', maxWords: 2, uppercase: true, textColor: '#FFFFFF' },
    opening: 'Od pierwszej klatki produkt w akcji w najbardziej efektownym momencie, z ruchem „punch”.',
  },
  {
    id: 'storytelling',
    label: 'Spokojny / storytelling',
    description: 'Dłuższe, płynne ujęcia (ok. 2–3 s), powolne zoomy i pany, miękkie przejścia (fade, slide-up), napisy karaoke niżej na ekranie, zwykła wielkość liter.',
    cutMinMs: 1600,
    cutMaxMs: 3000,
    motions: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'],
    transitions: ['cut', 'fade', 'slide-up'],
    caption: { style: 'karaoke', position: 'lower', maxWords: 3, uppercase: false, textColor: '#FFFFFF' },
    opening: 'Zaczyna od sytuacji/problemu, o którym mówi hook (jeśli jest takie ujęcie), i szybko przechodzi do produktu w akcji.',
  },
  {
    id: 'ugc',
    label: '„UGC” — jak nagrane telefonem',
    description: 'Naturalny ruch kamery z ręki (handheld), proste cięcia i szybkie swipe, napisy w kolorowych ramkach, zwykła wielkość liter — ma wyglądać jak polecenie od znajomego.',
    cutMinMs: 1100,
    cutMaxMs: 2500,
    motions: ['handheld', 'zoom-in', 'handheld', 'pan-right'],
    transitions: ['cut', 'swipe', 'cut'],
    caption: { style: 'box', position: 'lower', maxWords: 3, uppercase: false, textColor: '#FFFFFF' },
    opening: 'Naturalne ujęcie produktu „z ręki”, jakby ktoś właśnie go pokazywał, bez efektów.',
  },
  {
    id: 'energiczny',
    label: 'Energiczny / efekt wow',
    description: 'Średnio szybkie cięcia, dużo ruchu w bok (pany, whip, swipe), napisy „pop” w kolorze akcentu, wielkie litery.',
    cutMinMs: 900,
    cutMaxMs: 2000,
    motions: ['pan-left', 'pan-right', 'punch', 'handheld'],
    transitions: ['swipe', 'whip', 'slide-left', 'cut', 'glitch'],
    caption: { style: 'pop', position: 'lower', maxWords: 3, uppercase: true, textColor: '#FFE14D' },
    opening: 'Zaczyna od efektu końcowego / rezultatu działania produktu (to, co robi „wow”), dopiero potem pokazuje, jak to działa.',
  },
  {
    id: 'minimal',
    label: 'Czysty / minimalistyczny',
    description: 'Czyste, wyraźne ujęcia produktu, płynne zoomy, przejścia fade/zoom, napisy karaoke po 2 słowa na środku, wielkie litery.',
    cutMinMs: 1400,
    cutMaxMs: 2600,
    motions: ['zoom-in', 'zoom-out', 'zoom-in', 'pan-right'],
    transitions: ['cut', 'fade', 'zoom'],
    caption: { style: 'karaoke', position: 'center', maxWords: 2, uppercase: true, textColor: '#FFFFFF' },
    opening: 'Wyraźne zbliżenie samego produktu (detal), od razu w ruchu, bez napisów-planszy.',
  },
];

/** Film n of a product → its preset (films 1–5 get five different ones). */
export const presetFor = (n: number): StylePreset => PRESETS[(n - 1) % PRESETS.length];
export const presetById = (id?: string): StylePreset | undefined => PRESETS.find((p) => p.id === id);
