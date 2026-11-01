import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.js';
import { ErrorCode, PipelineError } from './errors.js';
import { readJson } from './fsutil.js';

/**
 * A product is either:
 *  - a folder products/<id>/ with produkt.json, opis.txt, media.json and media/ (GUI format), or
 *  - the legacy products/<id>.json + products/<id>/media/.
 * Polish field names are canonical; English aliases are accepted.
 */
export interface Product {
  id: string;
  name: string;
  url: string;
  description: string;
  features: string[];
  price: string;
  audience: string;
  mediaDir: string;
  media: MediaFile[];
  /** where the fields live (for editors) */
  fieldsFile: string;
}

export interface MediaFile {
  file: string; // file name inside mediaDir
  abs: string;
  kind: 'image' | 'video';
  /** "Co jest na tym klipie" from media.json */
  description?: string;
}

export const IMG_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.avif']);
export const VID_EXT = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv']);

type Raw = Record<string, unknown>;
const pick = (r: Raw, ...keys: string[]) => keys.map((k) => r[k]).find((v) => v !== undefined && v !== null && v !== '');

export const productDir = (id: string) => path.join(paths.products, id);
export const folderFieldsFile = (id: string) => path.join(productDir(id), 'produkt.json');
export const legacyFieldsFile = (id: string) => path.join(paths.products, `${id}.json`);
export const descriptionFile = (id: string) => path.join(productDir(id), 'opis.txt');
export const mediaMetaFile = (id: string) => path.join(productDir(id), 'media.json');

export function fieldsFileFor(id: string): string | null {
  if (fs.existsSync(folderFieldsFile(id))) return folderFieldsFile(id);
  if (fs.existsSync(legacyFieldsFile(id))) return legacyFieldsFile(id);
  return null;
}

export function listProducts(): string[] {
  if (!fs.existsSync(paths.products)) return [];
  const ids = new Set<string>();
  for (const e of fs.readdirSync(paths.products, { withFileTypes: true })) {
    if (e.name.startsWith('_') || e.name.startsWith('.')) continue;
    if (e.isFile() && e.name.endsWith('.json')) ids.add(e.name.replace(/\.json$/, ''));
    if (e.isDirectory() && fs.existsSync(path.join(paths.products, e.name, 'produkt.json'))) ids.add(e.name);
  }
  return [...ids].sort();
}

export function readMediaMeta(id: string): Record<string, string> {
  try {
    return readJson<Record<string, string>>(mediaMetaFile(id), {});
  } catch {
    return {};
  }
}

export function loadProduct(id: string): Product {
  const file = fieldsFileFor(id);
  if (!file) throw new PipelineError(ErrorCode.PRODUCT, `Brak produktu ${id} (ani products/${id}/produkt.json, ani products/${id}.json)`, false);
  const r = readJson<Raw>(file);
  const name = pick(r, 'nazwa', 'name') as string;
  const url = pick(r, 'link', 'url', 'link_do_produktu') as string;
  // opis.txt (written by the GUI wizard) is the primary source the script agents rely on.
  const txt = fs.existsSync(descriptionFile(id)) ? fs.readFileSync(descriptionFile(id), 'utf8').trim() : '';
  const description = txt || (pick(r, 'opis', 'description') as string);
  const featuresRaw = pick(r, 'cechy', 'glowne_cechy', 'główne_cechy', 'features');
  const price = String(pick(r, 'cena', 'price') ?? '');
  const audience = pick(r, 'grupa_docelowa', 'audience', 'target') as string;
  const mediaRel = (pick(r, 'media', 'sciezka_media', 'mediaDir') as string) ?? `products/${id}/media`;

  const missing = [
    !name && 'nazwa', !url && 'link', !description && 'opis (opis.txt)', !featuresRaw && 'cechy', !price && 'cena', !audience && 'grupa_docelowa',
  ].filter(Boolean);
  if (missing.length) throw new PipelineError(ErrorCode.PRODUCT, `Produkt ${id}: brak pól ${missing.join(', ')}`, false);

  const features = Array.isArray(featuresRaw) ? featuresRaw.map(String) : String(featuresRaw).split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  const mediaDir = path.isAbsolute(mediaRel) ? mediaRel : path.join(paths.root, mediaRel);
  if (!fs.existsSync(mediaDir)) throw new PipelineError(ErrorCode.PRODUCT, `Produkt ${id}: brak folderu z materiałami ${mediaDir}`, false);

  const meta = readMediaMeta(id);
  const media: MediaFile[] = fs
    .readdirSync(mediaDir)
    .sort()
    .map((f) => {
      const ext = path.extname(f).toLowerCase();
      const kind = IMG_EXT.has(ext) ? 'image' : VID_EXT.has(ext) ? 'video' : null;
      return kind ? ({ file: f, abs: path.join(mediaDir, f), kind, description: meta[f]?.trim() || undefined } as MediaFile) : null;
    })
    .filter((m): m is MediaFile => m !== null);
  if (!media.length) throw new PipelineError(ErrorCode.PRODUCT, `Produkt ${id}: folder ${mediaDir} nie zawiera zdjęć ani wideo`, false);

  return { id, name, url, description, features, price, audience, mediaDir, media, fieldsFile: file };
}

export function productBrief(p: Product): string {
  return [
    `Nazwa: ${p.name}`,
    `Cena: ${p.price}`,
    `Link: ${p.url}`,
    `Opis produktu (od właściciela sklepu — jedyne źródło faktów):\n${p.description}`,
    `Główne cechy:\n${p.features.map((f) => `- ${f}`).join('\n')}`,
    `Grupa docelowa: ${p.audience}`,
  ].join('\n');
}
