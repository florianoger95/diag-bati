import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MediaRequest } from '../../shared/photo-strip.component';
import { AnswerValue } from '../../core/model/data';
import { FieldChange, ItemFieldComponent } from './fields/item-field.component';
import { IconComponent } from '../../shared/ui/icon.component';
import { VisitStore } from './visit-store';

/** Page de garde : informations du projet et conditions de la visite. */
@Component({
  selector: 'app-conditions-page',
  imports: [RouterLink, ItemFieldComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.template(); as t) {
      <div class="page stack">
        <h1>Conditions de visite</h1>
        @for (item of fields(); track item.id) {
          <app-item-field [item]="item" [state]="{ value: visitValue(item.id), observation: '' }" [allowDefect]="false"
                          [readonly]="store.readOnly()" (changed)="setVisit(item.id, $event)"
                          [withPhotos]="item.type === 'photo'" [photos]="item.type === 'photo' ? store.photoViews(null, item.id) : []"
                          (media)="onMedia(item.id, $event)" (openPhoto)="openPhoto($event)" />
        }
        <h2 class="sub section-title">Projet</h2>
        @for (item of t.projectFields; track item.id) {
          <app-item-field [item]="item" [state]="{ value: projectValue(item.id), observation: '' }" [allowDefect]="false"
                          [readonly]="store.readOnly()" (changed)="setProject(item.id, $event)" />
        }
        @if (first(); as f) {
          <div class="row">
            <span class="spacer"></span>
            <a class="btn btn-primary" [routerLink]="store.link('i', f.id)">Commencer : {{ f.label }}<app-icon name="right" /></a>
          </div>
        }
      </div>
    }
  `,
  styles: `.sub { margin-top: 16px; }`,
})
export class ConditionsPage {
  readonly store = inject(VisitStore);
  private readonly router = inject(Router);
  /** Champs de la visite ; les relevés ne sont pas demandés dans une mise à jour (lot 7c, remarque 6). */
  readonly fields = computed(() => {
    const t = this.store.template();
    const revision = this.store.visit()?.revision ?? 0;
    return (t?.visitFields ?? []).filter((f) => !(f.firstVisitOnly && revision > 0));
  });
  readonly first = computed(() => this.store.orderedInstances()[0]);
  readonly base = computed(() => {
    const v = this.store.visit();
    return v ? ['/dossiers', v.projectId, 'v', v.id] : [];
  });

  visitValue(id: string): AnswerValue {
    return (this.store.visit()?.fields[id] as AnswerValue) ?? null;
  }

  projectValue(id: string): AnswerValue {
    return (this.store.project()?.fields[id] as AnswerValue) ?? null;
  }

  /** Documents joints (lot 7c, remarque 7) : photos et PDF rangés avec la visite. */
  async onMedia(itemId: string, request: MediaRequest): Promise<void> {
    const created = await this.store.handleMedia(request, { instanceId: null, itemId });
    if (created) await this.openPhoto(created.id);
  }

  openPhoto(photoId: string): Promise<boolean> {
    return this.router.navigate(this.store.link('photos', photoId));
  }

  setVisit(id: string, change: FieldChange): void {
    if ('value' in change.patch) void this.store.setVisitField(id, change.patch.value ?? null);
  }

  setProject(id: string, change: FieldChange): void {
    if ('value' in change.patch) void this.store.setProjectField(id, change.patch.value ?? null);
  }
}
