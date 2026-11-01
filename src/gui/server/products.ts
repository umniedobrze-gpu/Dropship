import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { paths } from '../../core/paths.js';
import { readJson, safeName, writeFileAtomic, writeJsonAtomic } from '../../core/fsutil.js';
import {
  IMG_EXT, VID_EXT, descriptionFile, fieldsFileFor, folderFieldsFile, legacyFieldsFile, listProducts, mediaMetaFile, productDir, readMediaMeta,
} from '../../core/product.js';
import { moveToArchive } from './util.js';

const NON_DESCRIPTIVE = /^(img|vid|dsc|dscn|pxl|mvimg|win|photo|video|screenshot|whatsapp|snapchat|signal)[-_ ]?\d|^\d+$|^[a-f0-9-]{20,}$/i;
const MIN_DESCRIPTION = 300;

interface ProductFields {
  nazwa: string;
  link: string;
  cena: string;
  grupa_docelowa: string;
  cechy: string[];
  opis: string;
}

function readFields(id: string) {
  const file = fieldsFileFor(id);
  const raw = file ? readJson<Record<string, unknown>>(file, {}) : {};
  const txt = fs.existsSync(descriptionFile(id)) ? fs.readFileSync(descriptionFile(id), 'utf8') : '';
  const cechy = raw.cechy ?? raw.features ?? [];
  return {
    nazwa: String(raw.nazwa ?? raw.name ?? ''),
    link: String(raw.link ?? raw.url ?? ''),
    cena: String(raw.cena ?? raw.price ?? ''),
    grupa_docelowa: String(raw.grupa_docelowa ?? raw.audience ?? ''),
    cechy: Array.isArray(cechy) ? cechy.map(String) : String(cechy).split(/[;\n]/).filter(Boolean),
    opis: txt || String(raw.opis ?? raw.description ?? ''),
    mediaRel: String(raw.media ?? `products/${id}/media`),
    legacy: file === legacyFieldsFile(id),
  };
}

function mediaDirOf(id: string) {
  const rel = readFields(id).mediaRel;
  return path.isAbsolute(rel) ? rel : path.join(paths.root, rel);
}

function describe(id: string) {
  const f = readFields(id);
  const dir = mediaDirOf(id);
  const meta = readMediaMeta(id);
  const media = fs.existsSync(dir)
    ? fs.readdirSync(dir).sort().flatMap((file) => {
        const ext = path.extname(file).toLowerCase();
        const kind = IMG_EXT.has(ext) ? 'image' : VID_EXT.has(ext) ? 'video' : null;
        if (!kind) return [];
        return [{ file, kind, description: meta[file] ?? '', size: fs.statSync(path.join(dir, file)).size, url: `/files/media/${encodeURIComponent(id)}/${encodeURIComponent(file)}`, nonDescriptive: NON_DESCRIPTIVE.test(path.parse(file).name) }];
      })
    : [];
  const warnings: string[] = [];
  if (!media.length) warnings.push('Produkt nie ma żadnych klipów ani zdjęć.');
  if (f.opis.trim().length < MIN_DESCRIPTION) warnings.push(`Opis ma ${f.opis.trim().length} znaków — napisz co najmniej ok. ${MIN_DESCRIPTION}, agenci opierają się tylko na nim.`);
  for (const m of media) if (m.nonDescriptive) warnings.push(`Plik „${m.file}” ma nieopisową nazwę — zmień ją, agent montażu dobiera ujęcia po nazwie i opisie.`);
  const undescribed = media.filter((m) => !m.description.trim()).length;
  if (undescribed) warnings.push(`${undescribed} plik(ów) bez opisu „Co jest na tym klipie”.`);
  for (const [k, label] of [['nazwa', 'nazwy'], ['link', 'linku'], ['cena', 'ceny'], ['grupa_docelowa', 'grupy docelowej']] as const) if (!f[k].trim()) warnings.push(`Brak ${label}.`);
  if (!f.cechy.length) warnings.push('Brak głównych cech.');
  return { id, ...f, dir: productDir(id), mediaDir: dir, media, warnings };
}

/** GUI always writes the folder format: produkt.json + opis.txt (+ media.json, media/). */
function writeFields(id: string, f: ProductFields) {
  const dir = productDir(id);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  const legacy = legacyFieldsFile(id);
  const prev = fieldsFileFor(id) ? readJson<Record<string, unknown>>(fieldsFileFor(id)!, {}) : {};
  const mediaRel = String(prev.media ?? path.relative(paths.root, path.join(dir, 'media')).replace(/\\/g, '/'));
  writeJsonAtomic(folderFieldsFile(id), {
    nazwa: f.nazwa.trim(), link: f.link.trim(), cena: f.cena.trim(), grupa_docelowa: f.grupa_docelowa.trim(),
    cechy: f.cechy.map((c) => c.trim()).filter(Boolean), media: mediaRel,
  });
  writeFileAtomic(descriptionFile(id), f.opis.trim() + '\n');
  // Migrate a legacy products/<id>.json once the folder format exists (archived, not deleted).
  if (fs.existsSync(legacy)) moveToArchive(legacy, path.join(paths.products, '_archiwum'));
}

function uniqueName(dir: string, wanted: string) {
  const { name, ext } = path.parse(wanted);
  let candidate = wanted;
  for (let i = 2; fs.existsSync(path.join(dir, candidate)); i++) candidate = `${name}-${i}${ext}`;
  return candidate;
}

const cleanFileName = (raw: string) => {
  const ext = path.extname(raw).toLowerCase();
  return `${safeName(path.basename(raw, path.extname(raw)))}${ext}`;
};

function need(id: string) {
  if (!listProducts().includes(id)) throw Object.assign(new Error('Nie ma takiego produktu'), { statusCode: 404 });
}

export function productRoutes(app: FastifyInstance) {
  app.get('/api/products', async () => listProducts().map(describe));

  app.post<{ Body: ProductFields & { id?: string } }>('/api/products', async (req) => {
    const id = safeName(req.body.id || req.body.nazwa || 'produkt');
    if (listProducts().includes(id) || fs.existsSync(productDir(id))) throw Object.assign(new Error(`Produkt „${id}” już istnieje`), { statusCode: 409 });
    writeFields(id, req.body);
    return describe(id);
  });

  app.put<{ Params: { id: string }; Body: ProductFields }>('/api/products/:id', async (req) => {
    need(req.params.id);
    writeFields(req.params.id, req.body);
    return describe(req.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/products/:id/duplicate', async (req) => {
    need(req.params.id);
    let id = `${req.params.id}-kopia`;
    for (let i = 2; fs.existsSync(productDir(id)) || listProducts().includes(id); i++) id = `${req.params.id}-kopia-${i}`;
    const src = describe(req.params.id);
    writeFields(id, { ...src, nazwa: `${src.nazwa} (kopia)` });
    for (const m of src.media) fs.copyFileSync(path.join(src.mediaDir, m.file), path.join(productDir(id), 'media', m.file));
    if (fs.existsSync(mediaMetaFile(req.params.id))) fs.copyFileSync(mediaMetaFile(req.params.id), mediaMetaFile(id));
    return describe(id);
  });

  /** "Usuń" = move to products/_archiwum (never a permanent delete). */
  app.delete<{ Params: { id: string } }>('/api/products/:id', async (req) => {
    need(req.params.id);
    const archive = path.join(paths.products, '_archiwum');
    const moved: string[] = [];
    if (fs.existsSync(productDir(req.params.id))) moved.push(moveToArchive(productDir(req.params.id), archive));
    if (fs.existsSync(legacyFieldsFile(req.params.id))) moved.push(moveToArchive(legacyFieldsFile(req.params.id), archive));
    return { archived: moved };
  });

  app.post<{ Params: { id: string } }>('/api/products/:id/media', async (req) => {
    need(req.params.id);
    const dir = mediaDirOf(req.params.id);
    fs.mkdirSync(dir, { recursive: true });
    const saved: string[] = [];
    for await (const part of req.files()) {
      const ext = path.extname(part.filename).toLowerCase();
      if (!IMG_EXT.has(ext) && !VID_EXT.has(ext)) {
        part.file.resume();
        continue;
      }
      const name = uniqueName(dir, cleanFileName(part.filename));
      await pipeline(part.file, fs.createWriteStream(path.join(dir, name)));
      saved.push(name);
    }
    return { saved, product: describe(req.params.id) };
  });

  app.put<{ Params: { id: string; file: string }; Body: { description?: string; newName?: string } }>('/api/products/:id/media/:file', async (req) => {
    need(req.params.id);
    const dir = mediaDirOf(req.params.id);
    let file = path.basename(req.params.file);
    if (!fs.existsSync(path.join(dir, file))) throw Object.assign(new Error('Brak pliku'), { statusCode: 404 });
    const meta = readMediaMeta(req.params.id);
    if (req.body.newName && req.body.newName.trim()) {
      const ext = path.extname(file);
      const wanted = `${safeName(req.body.newName.replace(new RegExp(`${ext.replace('.', '\\.')}$`, 'i'), ''))}${ext.toLowerCase()}`;
      if (wanted !== file) {
        const target = uniqueName(dir, wanted);
        fs.renameSync(path.join(dir, file), path.join(dir, target));
        if (meta[file] !== undefined) {
          meta[target] = meta[file];
          delete meta[file];
        }
        file = target;
      }
    }
    if (typeof req.body.description === 'string') meta[file] = req.body.description.trim();
    writeJsonAtomic(mediaMetaFile(req.params.id), meta);
    return describe(req.params.id);
  });

  app.delete<{ Params: { id: string; file: string } }>('/api/products/:id/media/:file', async (req) => {
    need(req.params.id);
    const f = path.join(mediaDirOf(req.params.id), path.basename(req.params.file));
    if (!fs.existsSync(f)) throw Object.assign(new Error('Brak pliku'), { statusCode: 404 });
    moveToArchive(f, path.join(paths.products, '_archiwum', `${req.params.id}-media`));
    const meta = readMediaMeta(req.params.id);
    delete meta[path.basename(req.params.file)];
    writeJsonAtomic(mediaMetaFile(req.params.id), meta);
    return describe(req.params.id);
  });
}

export { mediaDirOf };
