import { computed, inject, Injectable, signal } from '@angular/core';
import { AssetKey, StoredAsset } from '../db/diag-repository';
import { FirmInfo, ReportConfig } from '../report/report-model';
import { DataService } from './data.service';
import { LexiconService } from './lexicon.service';

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(new URL(path, document.baseURI));
  if (!response.ok) throw new Error(`${path} : HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

/**
 * Identité du cabinet et fichiers importés sur l'iPad (logos, police), configuration du rapport livrée avec l'app,
 * et lexique de l'iPad (lot 7f, `LexiconService`).
 */
@Injectable({ providedIn: 'root' })
export class CabinetService {
  private readonly data = inject(DataService);
  private readonly lexicons = inject(LexiconService);

  readonly firm = signal<FirmInfo>({ name: '', lines: [] });
  /** Logo de la page de garde. */
  readonly logo = signal<StoredAsset | undefined>(undefined);
  /** Petit logo des autres pages. */
  readonly logoSmall = signal<StoredAsset | undefined>(undefined);
  readonly font = signal<StoredAsset | undefined>(undefined);
  readonly config = signal<ReportConfig | null>(null);
  /** Lexique actif : null sans mot illustré par une image (ni astérisque ni annexe). */
  readonly lexicon = computed(() => this.lexicons.compiled());
  private loading?: Promise<void>;

  private done = false;

  /** Charge une fois ; recharge si la configuration n'avait pas pu être lue (hors ligne trop tôt). */
  load(): Promise<void> {
    if (!this.loading || (this.done && !this.config())) this.loading = this.doLoad();
    return this.loading;
  }

  /** Relit les réglages (après une restauration). */
  reload(): Promise<void> {
    this.loading = this.doLoad();
    return this.loading;
  }

  private async doLoad(): Promise<void> {
    const repo = this.data.repo;
    const [firm, logo, logoSmall, font] = await Promise.all([
      repo.getFirm(), repo.getAsset('logo'), repo.getAsset('logoSmall'), repo.getAsset('font'),
    ]);
    if (firm) this.firm.set(firm);
    this.logo.set(logo);
    this.logoSmall.set(logoSmall);
    this.font.set(font);
    await (this.done ? this.lexicons.reload() : this.lexicons.load());
    try {
      this.config.set(await fetchJson<ReportConfig>('config/report.config.json'));
    } catch {
      // hors ligne avant la première mise en cache : le rapport l'indiquera
    }
    this.done = true;
  }

  async setFirm(firm: FirmInfo): Promise<void> {
    this.firm.set(firm);
    await this.data.repo.setFirm(firm);
  }

  /** Logo (page de garde ou autres pages) : converti en PNG s'il n'est ni PNG ni JPEG (HEIC, WebP…). */
  async importLogo(file: File, key: 'logo' | 'logoSmall' = 'logo'): Promise<void> {
    const bitmap = await createImageBitmap(file).catch(() => {
      throw new Error("Ce fichier n'est pas une image lisible.");
    });
    try {
      let blob: Blob = file;
      if (!/^image\/(png|jpeg)$/.test(file.type)) {
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
        blob = await new Promise<Blob>((r, e) => canvas.toBlob((b) => (b ? r(b) : e(new Error('Conversion impossible.'))), 'image/png'));
        canvas.width = canvas.height = 0;
      }
      await this.save(key, blob, { name: file.name, width: bitmap.width, height: bitmap.height });
    } finally {
      bitmap.close();
    }
  }

  /** Police TrueType / OpenType : vérifiée avant d'être gardée. */
  async importFont(file: File): Promise<void> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    let family: string;
    try {
      const font = fontkit.create(bytes as unknown as Parameters<typeof fontkit.create>[0]) as { familyName?: string };
      family = font.familyName ?? file.name;
    } catch {
      throw new Error("Ce fichier n'est pas une police TrueType ou OpenType (.ttf, .otf).");
    }
    await this.save('font', new Blob([bytes], { type: 'font/ttf' }), { name: file.name, family });
  }

  async remove(key: AssetKey): Promise<void> {
    await this.data.repo.deleteAsset(key);
    this.signalFor(key).set(undefined);
  }

  private async save(key: AssetKey, blob: Blob, meta: Parameters<DataService['repo']['setAsset']>[2]): Promise<void> {
    await this.data.repo.setAsset(key, blob, meta);
    this.signalFor(key).set(await this.data.repo.getAsset(key));
  }

  private signalFor(key: AssetKey) {
    return key === 'logo' ? this.logo : key === 'logoSmall' ? this.logoSmall : this.font;
  }
}
