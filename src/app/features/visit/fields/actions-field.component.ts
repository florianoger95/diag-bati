import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ActionRow, URGENCIES, URGENCY_LABELS, Urgency } from '../../../core/model/data';
import { DefectRef, linkActions } from '../../../core/templates/template-engine';
import { AutoGrowDirective } from '../../../shared/auto-grow.directive';
import { UrgencyComponent } from '../../../shared/ui/urgency.component';

/** Ligne et sa place dans la liste enregistrée. */
type IndexedRow = ActionRow & { index: number };

/**
 * Liste de préconisations / mesures, chacune avec son échéance.
 * Avec `defects` (préconisations, lot 7e) : les désordres de la fiche d'abord, chacun avec ses préconisations
 * et « + Préconisation », puis les autres préconisations.
 */
@Component({
  selector: 'app-actions-field',
  imports: [AutoGrowDirective, NgTemplateOutlet, UrgencyComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #rowTpl let-row>
      <div class="action">
        <textarea class="input" rows="1" [appAutoGrow]="row.text" [value]="row.text" [readOnly]="readonly()"
                  placeholder="Décrire la mesure…" [attr.aria-label]="label() + ' ' + (row.index + 1)"
                  (input)="update(row.index, { text: $any($event.target).value }, true)"></textarea>
        <div class="row urgency">
          <span class="hint">Échéance :</span>
          <div class="choices" role="group" [attr.aria-label]="'Échéance de la mesure ' + (row.index + 1)">
            @for (u of urgencies; track u) {
              <button class="choice" type="button" [attr.aria-pressed]="row.urgency === u" [disabled]="readonly()"
                      [class.warn]="u === 'immediate'" (click)="update(row.index, { urgency: u })">{{ labels[u] }}</button>
            }
          </div>
          @if (!readonly()) {
            <button class="btn btn-ghost btn-small" type="button" (click)="remove(row.index)"
                    [attr.aria-label]="'Supprimer la mesure ' + (row.index + 1)">Supprimer</button>
          }
        </div>
      </div>
    </ng-template>

    @for (g of groups().linked; track g.defect.itemId + '|' + g.defect.obsId) {
      <section class="defect" role="group" [attr.aria-label]="'Désordre : ' + g.defect.itemLabel + (g.defect.observation ? ' — ' + g.defect.observation : '')">
        <div class="defect-head">
          <app-urgency [urgency]="g.defect.urgency" />
          <span class="defect-text"><b>{{ g.defect.itemLabel }}</b>@if (g.defect.observation) {<span>{{ g.defect.observation }}</span>}</span>
        </div>
        @for (row of g.rows; track row.id) {
          <ng-container [ngTemplateOutlet]="rowTpl" [ngTemplateOutletContext]="{ $implicit: row }" />
        }
        @if (!readonly()) {
          <div class="row">
            <button class="btn btn-small" type="button" (click)="addFor(g.defect)">+ Préconisation</button>
          </div>
        }
      </section>
    }
    @if (groups().linked.length) {
      <h3 class="overline others">Autres préconisations</h3>
    }
    @for (row of groups().free; track row.id) {
      <ng-container [ngTemplateOutlet]="rowTpl" [ngTemplateOutletContext]="{ $implicit: row }" />
    }
    @if (!readonly()) {
      <div class="row">
        <button class="btn btn-small" type="button" (click)="add('')">+ Ajouter</button>
        @for (s of snippets(); track s) {
          <button class="choice chip snippet" type="button" (click)="add(s)">+ {{ s }}</button>
        }
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 12px; }
    .action { display: flex; flex-direction: column; gap: 8px; padding-left: 12px; border-left: 4px solid var(--surface-2); }
    .urgency { gap: 8px; }
    .snippet { font-size: 15px; min-height: 40px; }
    .defect { display: flex; flex-direction: column; gap: 10px; padding: 12px; border-radius: 10px; border: 1px solid var(--surface-3); background: var(--surface); }
    .defect-head { display: flex; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
    .defect-text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 200px; }
    .others { margin: 8px 0 0; }
  `,
})
export class ActionsFieldComponent {
  readonly value = input<ActionRow[] | null>(null);
  readonly label = input('');
  readonly snippets = input<string[]>([]);
  readonly readonly = input(false);
  /** Désordres de la fiche, dans l'ordre des questions (préconisations seulement). */
  readonly defects = input<DefectRef[]>([]);
  readonly valueChange = output<{ rows: ActionRow[]; debounce: boolean }>();

  readonly urgencies = URGENCIES;
  readonly labels = URGENCY_LABELS;

  readonly groups = computed(() => linkActions<IndexedRow>(this.defects(), (this.value() ?? []).map((r, index) => ({ ...r, index }))));

  private emit(rows: ActionRow[], debounce = false): void {
    this.valueChange.emit({ rows, debounce });
  }

  add(text: string, urgency: Urgency = 'medium'): void {
    this.emit([...(this.value() ?? []), { id: crypto.randomUUID(), text, urgency }]);
  }

  /** Préconisation rattachée au désordre : son échéance part de l'urgence du désordre. */
  addFor(defect: DefectRef): void {
    this.emit([...(this.value() ?? []), {
      id: crypto.randomUUID(), text: '', urgency: defect.urgency, defect: { itemId: defect.itemId, obsId: defect.obsId },
    }]);
  }

  update(index: number, patch: Partial<ActionRow>, debounce = false): void {
    this.emit((this.value() ?? []).map((r, i) => (i === index ? { ...r, ...patch } : r)), debounce);
  }

  remove(index: number): void {
    this.emit((this.value() ?? []).filter((_, i) => i !== index));
  }
}
