import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LexiconImage, LexiconWord } from '../../core/report/lexicon';
import { DialogService } from '../../core/services/dialog.service';
import { LexiconService } from '../../core/services/lexicon.service';
import { StorageService } from '../../core/services/storage.service';
import { IconComponent } from '../../shared/ui/icon.component';

/** Recherche sans accents ni casse. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/**
 * Écran Lexique (lot 7f) : les images de l'annexe et les mots qui y renvoient,
 * consultés, modifiés et complétés sur l'iPad.
 */
@Component({
  selector: 'app-lexicon-page',
  imports: [RouterLink, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page stack">
      <a class="btn btn-ghost" routerLink="/reglages" style="align-self: flex-start"><app-icon name="left" />Réglages</a>
      <div class="page-head"><h1>Lexique</h1></div>
      <p class="hint">
        Les mots associés à une image reçoivent un astérisque dans le rapport ; leurs images forment l'annexe, dans cet ordre.
        Pour un mot que l'app ne reconnaît pas (pluriel, variante), touchez « + Mot » sous l'image.
      </p>

      <div class="row tools">
        <label class="btn btn-small">
          <app-icon name="plus" size="sm" />Image
          <input type="file" accept="image/*" hidden (change)="addImage($event)" data-testid="lexicon-add-image" />
        </label>
        <label class="btn btn-small">
          Importer un PDF
          <input type="file" accept="application/pdf" hidden (change)="importPdf($event)" data-testid="lexicon-import-pdf" />
        </label>
        <input class="input search" type="search" placeholder="Chercher un mot" aria-label="Chercher un mot"
               [value]="query()" (input)="query.set($any($event.target).value)" />
      </div>
      @if (busy(); as b) { <p class="hint" role="status">{{ b }}</p> }
      @if (lexicons.converting()) { <p class="hint" role="status">Conversion de l'annexe PDF en images…</p> }

      @if (lexicons.lexicon(); as lex) {
        @if (orphans().length) {
          <section class="card stack" aria-labelledby="t-orphans">
            <h2 id="t-orphans">Mots sans image</h2>
            <p class="hint">Ils ne sont pas repérés tant qu'aucune image ne leur est associée.</p>
            <ul class="words">
              @for (w of orphans(); track w.id) {
                <li><button class="word" type="button" (click)="touchWord(w, null)">{{ w.forms.join(', ') }}</button></li>
              }
            </ul>
          </section>
        }

        @for (img of shown(); track img.id; let first = $first; let last = $last) {
          <section class="card stack image-card" [attr.aria-label]="'Image : ' + img.title">
            <div class="frame">
              @if (urls().get(img.id); as url) { <img [src]="url" [alt]="img.title" /> }
            </div>
            <input class="input" type="text" aria-label="Titre de l'image" [value]="img.title"
                   (change)="rename(img, $any($event.target).value)" />
            <ul class="words">
              @for (w of wordsOf(img.id); track w.id) {
                <li>
                  <button class="word" type="button" [class.hit]="hit(w)" (click)="touchWord(w, img)">{{ w.forms.join(', ') }}</button>
                </li>
              }
              <li><button class="btn btn-small" type="button" (click)="addWord(img)"><app-icon name="plus" size="sm" />Mot</button></li>
            </ul>
            <div class="row">
              <label class="btn btn-small btn-ghost">
                Remplacer
                <input type="file" accept="image/*" hidden (change)="replace(img, $event)" />
              </label>
              <button class="btn btn-small btn-ghost" type="button" [disabled]="first || filtering()" (click)="move(img, -1)">Monter</button>
              <button class="btn btn-small btn-ghost" type="button" [disabled]="last || filtering()" (click)="move(img, 1)">Descendre</button>
              <button class="btn btn-small btn-danger" type="button" (click)="remove(img)">Supprimer</button>
            </div>
          </section>
        } @empty {
          <p class="hint">
            @if (filtering()) { Aucune image pour « {{ query() }} ». }
            @else { Aucune image : importez le PDF de l'annexe ou ajoutez des images. }
          </p>
        }
        <p class="hint">{{ lex.images.length }} image{{ lex.images.length > 1 ? 's' : '' }}, {{ lex.words.length }} mot{{ lex.words.length > 1 ? 's' : '' }}.</p>
      } @else {
        <p class="hint">Chargement du lexique…</p>
      }
    </div>
  `,
  styles: `
    .tools { flex-wrap: wrap; align-items: center; }
    .search { flex: 1 1 220px; min-width: 200px; }
    .frame { background: #fff; border: 1px solid var(--surface-2); border-radius: 8px; min-height: 120px;
      display: flex; align-items: center; justify-content: center; padding: 8px; }
    .frame img { max-width: 100%; max-height: 420px; object-fit: contain; display: block; }
    .words { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .word { min-height: 44px; padding: 6px 14px; border-radius: 22px; border: 1px solid var(--surface-2);
      background: var(--surface-1, #f4f4f4); font: inherit; font-size: 16px; color: inherit; cursor: pointer; }
    .word.hit { outline: 3px solid var(--brand); outline-offset: 1px; }
  `,
})
export class LexiconPage {
  readonly lexicons = inject(LexiconService);
  private readonly dialogs = inject(DialogService);
  private readonly storage = inject(StorageService);

  readonly query = signal('');
  readonly busy = signal<string | null>(null);
  readonly urls = signal(new Map<string, string>());
  readonly filtering = computed(() => fold(this.query()).length > 0);

  private readonly words = computed(() => this.lexicons.lexicon()?.words ?? []);
  readonly orphans = computed(() => this.words().filter((w) => !w.images.length && this.matches(w)));
  readonly shown = computed(() => {
    const lex = this.lexicons.lexicon();
    if (!lex) return [];
    if (!this.filtering()) return lex.images;
    const q = fold(this.query());
    return lex.images.filter((img) => fold(img.title).includes(q) || this.wordsOf(img.id).some((w) => this.matches(w)));
  });

  constructor() {
    void this.lexicons.load();
    // vignettes : URL d'objet chargées à la demande (gardées par le service)
    effect(() => {
      const images = this.lexicons.lexicon()?.images ?? [];
      const known = this.urls();
      for (const img of images) {
        if (known.has(img.id)) continue;
        void this.lexicons.imageUrl(img.id).then((url) => {
          if (url) this.urls.update((m) => new Map(m).set(img.id, url));
        });
      }
    });
  }

  wordsOf(imageId: string): LexiconWord[] {
    return this.words().filter((w) => w.images.includes(imageId));
  }

  private matches(word: LexiconWord): boolean {
    const q = fold(this.query());
    return !q || word.forms.some((f) => fold(f).includes(q));
  }

  hit(word: LexiconWord): boolean {
    return this.filtering() && this.matches(word);
  }

  private async run(label: string, task: () => Promise<string | void>): Promise<void> {
    this.busy.set(label);
    try {
      const message = await task();
      if (message) this.dialogs.notify(message);
      void this.storage.refresh();
    } catch (e) {
      this.dialogs.notify((e as Error).message, true);
    } finally {
      this.busy.set(null);
    }
  }

  private takeFile(event: Event): File | undefined {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    return file;
  }

  addImage(event: Event): void {
    const file = this.takeFile(event);
    if (!file) return;
    void this.run('Préparation de l’image…', async () => {
      const image = await this.lexicons.addImage(file);
      return `Image ajoutée : ${image.title}. Touchez « + Mot » pour y associer des mots.`;
    });
  }

  importPdf(event: Event): void {
    const file = this.takeFile(event);
    if (!file) return;
    void this.run('Lecture du PDF…', async () => {
      const count = await this.lexicons.importPdf(file, file.name.replace(/\.pdf$/i, ''),
        (done, total) => this.busy.set(`Lecture du PDF : page ${done + 1} sur ${total}…`));
      return `${count} image${count > 1 ? 's' : ''} ajoutée${count > 1 ? 's' : ''}.`;
    });
  }

  replace(img: LexiconImage, event: Event): void {
    const file = this.takeFile(event);
    if (!file) return;
    void this.run('Préparation de l’image…', async () => {
      await this.lexicons.replaceImage(img.id, file);
      this.urls.update((m) => {
        const next = new Map(m);
        next.delete(img.id);
        return next;
      });
      return 'Image remplacée.';
    });
  }

  rename(img: LexiconImage, title: string): void {
    void this.lexicons.renameImage(img.id, title);
  }

  move(img: LexiconImage, delta: -1 | 1): void {
    void this.lexicons.moveImage(img.id, delta);
  }

  async remove(img: LexiconImage): Promise<void> {
    const ok = await this.dialogs.confirm(`Supprimer l'image « ${img.title} » ?`,
      'Elle sort de l’annexe. Ses mots restent dans le lexique, sans cette image.', { confirmLabel: 'Supprimer', danger: true });
    if (ok) await this.run('Suppression…', () => this.lexicons.removeImage(img.id));
  }

  async addWord(img: LexiconImage): Promise<void> {
    const text = await this.dialogs.prompt(`Mot pour « ${img.title} »`, { confirmLabel: 'Ajouter' });
    if (!text?.trim()) return;
    await this.run('', () => this.lexicons.addWord(img.id, text));
  }

  async touchWord(word: LexiconWord, img: LexiconImage | null): Promise<void> {
    const n = word.images.length;
    const options = [
      { id: 'forms', label: 'Modifier les variantes' },
      { id: 'images', label: 'Associer aux images', primary: true },
      ...(img ? [{ id: 'detach', label: 'Retirer de cette image' }] : []),
      { id: 'delete', label: 'Supprimer le mot', danger: true },
    ];
    const choice = await this.dialogs.choose(word.forms.join(', '),
      n ? `Associé à ${n} image${n > 1 ? 's' : ''}.` : 'Associé à aucune image : il n’est pas repéré.', options);
    if (choice === 'forms') {
      const text = await this.dialogs.prompt('Variantes, séparées par des virgules', { initial: word.forms.join(', ') });
      if (text?.trim()) await this.run('', () => this.lexicons.setForms(word.id, text));
    } else if (choice === 'images') {
      const lex = this.lexicons.lexicon();
      if (!lex?.images.length) {
        this.dialogs.notify('Aucune image : ajoutez-en une d’abord.', true);
        return;
      }
      const ids = await this.dialogs.pick(`Images de « ${word.forms[0]} »`, 'Touchez les images qui illustrent ce mot.',
        lex.images.map((i) => ({ id: i.id, label: i.title, url: this.urls().get(i.id) })),
        { selected: word.images, allowEmpty: true });
      if (ids) await this.run('', () => this.lexicons.setImages(word.id, ids));
    } else if (choice === 'detach' && img) {
      await this.run('', () => this.lexicons.setImages(word.id, word.images.filter((id) => id !== img.id)));
    } else if (choice === 'delete') {
      const ok = await this.dialogs.confirm(`Supprimer « ${word.forms[0]} » ?`, 'Le mot ne sera plus repéré dans les rapports.',
        { confirmLabel: 'Supprimer', danger: true });
      if (ok) await this.run('', () => this.lexicons.removeWord(word.id));
    }
  }
}
