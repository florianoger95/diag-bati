import { ChangeDetectionStrategy, Component, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { DialogService } from '../core/services/dialog.service';

@Component({
  selector: 'app-dialog-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (dialogs.current(); as request) {
      <div class="backdrop" (click)="dialogs.close(null)"></div>
      <div class="dialog card" role="dialog" aria-modal="true" [attr.aria-label]="request.title">
        <h2>{{ request.title }}</h2>
        @if (request.kind === 'confirm') {
          <p class="message">{{ request.message }}</p>
          <div class="row actions">
            <button class="btn" type="button" (click)="dialogs.close(false)">{{ request.cancelLabel }}</button>
            <button class="btn btn-primary" type="button" [class.btn-danger]="request.danger"
                    (click)="dialogs.close(true)">{{ request.confirmLabel }}</button>
          </div>
        } @else if (request.kind === 'choice') {
          <p class="message">{{ request.message }}</p>
          <div class="row actions">
            <button class="btn" type="button" (click)="dialogs.close(null)">Annuler</button>
            @for (o of request.options; track o.id) {
              <button class="btn" type="button" [class.btn-primary]="o.primary" [class.btn-danger]="o.danger"
                      (click)="dialogs.close(o.id)">{{ o.label }}</button>
            }
          </div>
        } @else if (request.kind === 'pick') {
          @if (request.message) { <p class="message">{{ request.message }}</p> }
          <ul class="pick">
            @for (o of request.options; track o.id) {
              <li>
                <button class="pick-item" type="button" [attr.aria-pressed]="request.multiple ? picked().includes(o.id) : null"
                        [attr.aria-label]="o.label" (click)="togglePick(request.multiple, o.id)">
                  @if (o.url) { <img [src]="o.url" alt="" /> }
                  <span class="pick-label">{{ o.label }}</span>
                </button>
              </li>
            }
          </ul>
          <div class="row actions">
            <button class="btn" type="button" (click)="dialogs.close(null)">Annuler</button>
            @if (request.multiple) {
              <button class="btn btn-primary" type="button" [disabled]="!picked().length && !request.allowEmpty" (click)="dialogs.close(picked())">{{ request.confirmLabel }}</button>
            }
          </div>
        } @else {
          <form (submit)="$event.preventDefault(); dialogs.close(value())">
            @if (request.suggestions.length) {
              <div class="choices suggestions">
                @for (s of request.suggestions; track s) {
                  <button class="choice chip" type="button" [attr.aria-pressed]="value() === s"
                          (click)="value.set(s); untouched.set(false)">{{ s }}</button>
                }
              </div>
            }
            <input #field class="input" type="text" [value]="value()" (input)="value.set(field.value)"
                   (beforeinput)="replaceOnType(request.replaceOnType, field, $event)"
                   [attr.aria-label]="request.title" autocomplete="off" enterkeyhint="done" />
            <div class="row actions">
              <button class="btn" type="button" (click)="dialogs.close(null)">{{ request.cancelLabel }}</button>
              <button class="btn btn-primary" type="submit" [disabled]="!value().trim()">{{ request.confirmLabel }}</button>
            </div>
          </form>
        }
      </div>
    }
    @if (dialogs.toast(); as toast) {
      <div class="toast" role="status" [class.error]="toast.error" (click)="dialogs.toast.set(null)">{{ toast.message }}</div>
    }
  `,
  styles: `
    .backdrop { position: fixed; inset: 0; background: rgba(25, 28, 31, .5); z-index: 50; }
    .dialog {
      position: fixed; z-index: 51; left: 50%; top: 18%; transform: translateX(-50%);
      width: min(560px, calc(100vw - 32px)); box-shadow: var(--shadow-pop); padding: 20px 24px;
    }
    .message { white-space: pre-line; }
    .actions { justify-content: flex-end; margin: 16px -24px -20px; padding: 12px 24px 16px; border-top: 1px solid var(--border-soft); }
    .suggestions { margin-bottom: 12px; }
    .pick {
      list-style: none; margin: 0; padding: 4px; display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px;
      max-height: 55vh; overflow: auto;
    }
    .pick-item {
      display: flex; flex-direction: column; width: 100%; padding: 0; border: 0; border-radius: var(--radius-card); overflow: hidden;
      background: var(--surface, #fff); box-shadow: inset 0 0 0 1px var(--border-soft); text-align: left; color: inherit; font: inherit;
    }
    .pick-item img { width: 100%; height: 110px; object-fit: cover; display: block; }
    .pick-label { padding: 6px 8px; font-size: 14px; line-height: 1.3; }
    .pick-item[aria-pressed='true'] { outline: 4px solid var(--brand); outline-offset: 2px; }
    .toast {
      position: fixed; z-index: 60; left: 50%; transform: translateX(-50%);
      bottom: calc(24px + var(--safe-bottom)); max-width: calc(100vw - 32px);
      padding: 14px 20px; border-radius: var(--radius-card); background: var(--dark); color: #fff; font-weight: 600; box-shadow: var(--shadow-pop);
    }
    .toast.error { background: var(--error); }
  `,
})
export class DialogHostComponent {
  readonly dialogs = inject(DialogService);
  readonly value = signal('');
  /** Le texte prérempli n'a pas encore été modifié. */
  readonly untouched = signal(true);
  /** Images cochées dans un choix sur vignettes. */
  readonly picked = signal<string[]>([]);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    effect(() => {
      const request = this.dialogs.current();
      if (request?.kind === 'pick') this.picked.set([...(request.selected ?? [])]);
    });
    effect(() => {
      const request = this.dialogs.current();
      if (request?.kind !== 'prompt') return;
      this.value.set(request.initial);
      this.untouched.set(true);
    });
    effect(() => {
      const field = this.field();
      if (field) setTimeout(() => field.nativeElement.focus(), 50);
    });
  }

  togglePick(multiple: boolean, id: string): void {
    if (!multiple) {
      this.dialogs.close([id]);
      return;
    }
    this.picked.update((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  /** Première frappe dans un champ prérempli « à remplacer » : le texte prérempli est effacé (lot 7b, remarque 27). */
  replaceOnType(enabled: boolean, field: HTMLInputElement, event: Event): void {
    if (!enabled || !this.untouched()) return;
    this.untouched.set(false);
    const input = event as InputEvent;
    if (input.inputType === 'insertText' && input.data !== null) {
      // caractère tapé : il remplace tout le texte prérempli
      event.preventDefault();
      field.value = input.data;
      field.setSelectionRange(input.data.length, input.data.length);
      this.value.set(input.data);
    } else if (input.inputType?.startsWith('delete')) {
      // retour arrière : le champ est simplement vidé
      event.preventDefault();
      field.value = '';
      this.value.set('');
    } else {
      // saisie prédictive, dictée, collage… : le texte sélectionné est remplacé par le navigateur
      field.select();
    }
  }
}
