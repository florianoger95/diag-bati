import { computed, inject, Injectable, signal } from '@angular/core';
import {
  addWord,
  compileLexicon,
  Lexicon,
  LexiconImage,
  linkPages,
  moveImage,
  pageTitles,
  parseForms,
  removeImage,
  removeWord,
  seedLexicon,
  setWordForms,
  setWordImages,
  trimBox,
  UserLexicon,
} from '../report/lexicon';
import { DataService } from './data.service';

/** Plus grand côté des images de l'annexe (assez pour une page A4 nette). */
const MAX_SIDE = 2400;

async function shippedLexicon(): Promise<Lexicon> {
  const response = await fetch(new URL('config/lexicon.json', document.baseURI));
  if (!response.ok) throw new Error(`config/lexicon.json : HTTP ${response.status}`);
  return response.json() as Promise<Lexicon>;
}

/**
 * Image prête pour l'annexe : réduite si besoin, marges blanches rognées (remarque 22), en JPEG.
 */
async function prepareImage(source: Blob): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error("Ce fichier n'est pas une image lisible.");
  });
  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const box = trimBox(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height,
      Math.round(Math.max(canvas.width, canvas.height) * 0.01));
    const out = document.createElement('canvas');
    out.width = box.width;
    out.height = box.height;
    out.getContext('2d')!.drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      out.toBlob((b) => (b ? resolve(b) : reject(new Error('Encodage JPEG impossible.'))), 'image/jpeg', 0.88));
    const size = { width: out.width, height: out.height };
    out.width = out.height = 0;
    return { blob, ...size };
  } finally {
    canvas.width = canvas.height = 0;
    bitmap.close();
  }
}

/**
 * Lexique de l'iPad (lot 7f) : mots et images de l'annexe, modifiables dans l'écran Lexique.
 * Au premier chargement, il reprend le lexique livré ; une annexe PDF importée est convertie en images puis retirée.
 */
@Injectable({ providedIn: 'root' })
export class LexiconService {
  private readonly data = inject(DataService);

  readonly lexicon = signal<UserLexicon | null>(null);
  /** Lexique compilé : seulement s'il a au moins un mot illustré (sinon ni astérisque ni annexe). */
  readonly compiled = computed(() => {
    const lexicon = this.lexicon();
    if (!lexicon) return null;
    const compiled = compileLexicon(lexicon);
    return compiled.forms.length ? compiled : null;
  });
  /** Conversion de l'annexe PDF en cours (reprise). */
  readonly converting = signal(false);
  private loading?: Promise<void>;
  private readonly urls = new Map<string, string>();

  load(): Promise<void> {
    this.loading ??= this.doLoad();
    return this.loading;
  }

  /** Relit le lexique (après une restauration des réglages). */
  reload(): Promise<void> {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.loading = this.doLoad();
    return this.loading;
  }

  private async doLoad(): Promise<void> {
    const repo = this.data.repo;
    let lexicon = await repo.getLexicon();
    if (!lexicon) {
      try {
        lexicon = seedLexicon(await shippedLexicon());
      } catch {
        return; // hors ligne avant la première mise en cache : nouvel essai au prochain chargement
      }
      await repo.setLexicon(lexicon);
    }
    this.lexicon.set(lexicon);
    // reprise de l'annexe PDF (Réglages jusqu'au lot 7e, ou sauvegarde ancienne) : convertie en images, sans bloquer
    const annex = await repo.getAsset('annex');
    if (annex) void this.convertAnnex(annex.blob);
  }

  /** Conversion de l'annexe PDF en images ; le PDF est retiré ensuite. Promesse gardée pour qui veut l'attendre. */
  conversion?: Promise<void>;

  private convertAnnex(blob: Blob): Promise<void> {
    this.converting.set(true);
    this.conversion = (async () => {
      try {
        await this.importPdf(blob);
        await this.data.repo.deleteAsset('annex');
      } catch {
        // PDF illisible : laissé en place ; l'écran Lexique permet d'importer de nouveau
      } finally {
        this.converting.set(false);
      }
    })();
    return this.conversion;
  }

  private async save(next: UserLexicon): Promise<void> {
    this.lexicon.set(next);
    await this.data.repo.setLexicon(next);
  }

  private current(): UserLexicon {
    const lexicon = this.lexicon();
    if (!lexicon) throw new Error('Lexique indisponible : ouvrez l’app une fois connecté.');
    return lexicon;
  }

  /** URL d'affichage d'une image (gardée tant que l'app est ouverte). */
  async imageUrl(id: string): Promise<string | undefined> {
    const cached = this.urls.get(id);
    if (cached) return cached;
    const blob = await this.data.repo.getLexiconImage(id);
    if (!blob) return undefined;
    const url = URL.createObjectURL(blob);
    this.urls.set(id, url);
    return url;
  }

  imageBlob(id: string): Promise<Blob | undefined> {
    return this.data.repo.getLexiconImage(id);
  }

  private forget(id: string): void {
    const url = this.urls.get(id);
    if (url) URL.revokeObjectURL(url);
    this.urls.delete(id);
  }

  /**
   * Une image par page du PDF. Premier PDF d'un lexique sans image (l'annexe) : pages titrées d'après les groupes
   * du lexique livré, et mots associés d'après leurs pages.
   */
  async importPdf(file: Blob, name = 'Annexe', onProgress?: (done: number, total: number) => void): Promise<number> {
    const first = this.current().images.length === 0;
    const { openPdf } = await import('../media/pdf-plan');
    const pdf = await openPdf(file);
    const added: LexiconImage[] = [];
    try {
      const titles = first ? pageTitles(await shippedLexicon().catch(() => ({ version: '', note: '', groups: [], terms: [] })), pdf.pageCount) : [];
      for (let i = 0; i < pdf.pageCount; i++) {
        onProgress?.(i, pdf.pageCount);
        const page = await pdf.importPage(i, MAX_SIDE);
        const image = await prepareImage(page.image);
        const id = crypto.randomUUID();
        await this.data.repo.setLexiconImage(id, image.blob);
        added.push({ id, title: titles[i] ?? `${name} — page ${i + 1}`, width: image.width, height: image.height });
      }
    } finally {
      await pdf.close();
    }
    let next: UserLexicon = { ...this.current(), images: [...this.current().images, ...added] };
    if (first) next = linkPages(next, new Map(added.map((img, i) => [i + 1, img.id])));
    await this.save(next);
    return added.length;
  }

  /** Nouvelle image (photo ou fichier), rognée ; placée en fin d'annexe. */
  async addImage(file: File): Promise<LexiconImage> {
    const image = await prepareImage(file);
    const id = crypto.randomUUID();
    await this.data.repo.setLexiconImage(id, image.blob);
    const entry: LexiconImage = { id, title: file.name.replace(/\.[^.]+$/, ''), width: image.width, height: image.height };
    await this.save({ ...this.current(), images: [...this.current().images, entry] });
    return entry;
  }

  /** Remplace l'image (mots et titre gardés). */
  async replaceImage(id: string, file: File): Promise<void> {
    const image = await prepareImage(file);
    await this.data.repo.setLexiconImage(id, image.blob);
    this.forget(id);
    await this.save({
      ...this.current(),
      images: this.current().images.map((i) => (i.id === id ? { ...i, width: image.width, height: image.height } : i)),
    });
  }

  async renameImage(id: string, title: string): Promise<void> {
    const clean = title.trim();
    if (!clean) return;
    await this.save({ ...this.current(), images: this.current().images.map((i) => (i.id === id ? { ...i, title: clean } : i)) });
  }

  async moveImage(id: string, delta: -1 | 1): Promise<void> {
    await this.save(moveImage(this.current(), id, delta));
  }

  async removeImage(id: string): Promise<void> {
    await this.save(removeImage(this.current(), id));
    await this.data.repo.deleteLexiconImage(id);
    this.forget(id);
  }

  /** « jouée, jouées » : ajoute le mot à l'image, ou complète le mot existant. */
  async addWord(imageId: string, text: string): Promise<void> {
    await this.save(addWord(this.current(), imageId, parseForms(text), () => crypto.randomUUID()));
  }

  async setForms(wordId: string, text: string): Promise<void> {
    const forms = parseForms(text);
    if (forms.length) await this.save(setWordForms(this.current(), wordId, forms));
  }

  async setImages(wordId: string, images: string[]): Promise<void> {
    await this.save(setWordImages(this.current(), wordId, images));
  }

  async removeWord(wordId: string): Promise<void> {
    await this.save(removeWord(this.current(), wordId));
  }
}
