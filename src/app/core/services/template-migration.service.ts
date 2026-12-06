import { inject, Injectable } from '@angular/core';
import { DataService } from './data.service';
import { DialogService } from './dialog.service';
import { TemplateCatalogService } from './template-catalog.service';

/**
 * Reprise des dossiers non clôturés vers le modèle livré (lot 7c, décision G) : au démarrage et après une restauration.
 * Depuis le lot 7d, une reprise marquée « à proposer » attend l'accord : « Reprendre » ou « Plus tard » (redemandé
 * au démarrage suivant). Une visite ouverte attend la fin de la reprise.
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
      const templates = this.catalog.templates();
      const done = await this.data.repo.migrateProjects(templates);
      const pending = await this.data.repo.pendingMigrations(templates);
      if (pending) {
        const version = templates.find((t) => t.templateId === 'diagnostic-bati-ancien')?.version ?? templates[0]?.version ?? '';
        const ok = await this.dialogs.confirm(`Nouveau modèle ${version}`, [
          pending === 1 ? '1 dossier en cours peut être repris avec le nouveau modèle.' : `${pending} dossiers en cours peuvent être repris avec le nouveau modèle.`,
          'Chaque fiche reçoit ses « Plans de repérage » : copie des plans où ses photos sont situées, avec ses seules pastilles. '
            + 'La fiche « Plans et photos de référence » n’est plus imprimée.',
          'Pensez à sauvegarder les dossiers en cours avant de reprendre. Sans reprise, ils restent sur leur modèle actuel ; la question reviendra au prochain démarrage.',
        ].join(String.fromCharCode(10, 10)), { confirmLabel: 'Reprendre', cancelLabel: 'Plus tard' });
        if (ok) done.push(...await this.data.repo.migrateProjects(templates, { confirmed: true }));
      }
      if (!done.length) return;
      const to = done.at(-1)!.to;
      this.dialogs.notify(done.length === 1
        ? `1 dossier en cours a été repris avec le modèle ${to}.`
        : `${done.length} dossiers en cours ont été repris avec le modèle ${to}.`);
    } catch (e) {
      this.dialogs.notify(`Reprise des dossiers en cours impossible : ${(e as Error).message}`, true);
    }
  }
}
