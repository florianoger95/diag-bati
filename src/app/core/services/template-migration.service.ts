import { inject, Injectable } from '@angular/core';
import { DataService } from './data.service';
import { DialogService } from './dialog.service';
import { TemplateCatalogService } from './template-catalog.service';

/**
 * Reprise automatique des dossiers non clôturés vers le modèle livré (lot 7c, décision G) :
 * au démarrage et après une restauration. Une visite ouverte attend la fin de la reprise.
 */
@Injectable({ providedIn: 'root' })
export class TemplateMigrationService {
  private readonly data = inject(DataService);
  private readonly catalog = inject(TemplateCatalogService);
  private readonly dialogs = inject(DialogService);
  private running?: Promise<void>;

  /** Reprise de démarrage (une seule fois). */
  ready(): Promise<void> {
    this.running ??= this.run();
    return this.running;
  }

  /** Nouvelle reprise (après une restauration). */
  rerun(): Promise<void> {
    this.running = (this.running ?? Promise.resolve()).then(() => this.run());
    return this.running;
  }

  private async run(): Promise<void> {
    try {
      await this.catalog.load();
      const done = await this.data.repo.migrateProjects(this.catalog.templates());
      if (!done.length) return;
      const to = done[0].to;
      this.dialogs.notify(done.length === 1
        ? `1 dossier en cours a été repris avec le modèle ${to}.`
        : `${done.length} dossiers en cours ont été repris avec le modèle ${to}.`);
    } catch (e) {
      this.dialogs.notify(`Reprise des dossiers en cours impossible : ${(e as Error).message}`, true);
    }
  }
}
