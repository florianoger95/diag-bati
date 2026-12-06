import { Shape } from '../annotation/shapes';
import {
  Answer,
  AnswerPatch,
  applyAnswerPatch,
  LegendEntry,
  Photo,
  Project,
  SectionInstance,
  StoredBlob,
  Visit,
  VisitCursor,
} from '../model/data';
import { ChecklistTemplate } from '../model/template';
import { UserLexicon } from '../report/lexicon';
import { FirmInfo } from '../report/report-model';
import { compareVersions, migrateProject, needsConfirmation } from '../templates/migrations';
import { isPhotoVisible } from '../templates/template-engine';
import { DiagDb } from './diag-db';

export interface NewPhoto {
  instanceId: string | null;
  itemId: string | null;
  kind: Photo['kind'];
  image: Blob;
  thumb: Blob;
  vector?: Blob;
  width: number;
  height: number;
  caption?: string;
}

/** `logo` : logo de la page de garde ; `logoSmall` : petit logo des autres pages (lot 7a). */
export type AssetKey = 'logo' | 'logoSmall' | 'font' | 'annex';

export interface AssetMeta {
  name: string;
  width?: number;
  height?: number;
  family?: string;
  pages?: number;
}

export interface StoredAsset extends AssetMeta {
  blob: Blob;
  size: number;
  updatedAt: number;
}

/** Binaire stocké sans Blob (repli WebKit en navigation privée). */
export interface StoredBinary {
  data: ArrayBuffer;
  type: string;
}

export interface PhotoPatch {
  caption?: string;
  annotations?: Shape[];
}

export interface RepositoryDeps {
  now: () => number;
  uuid: () => string;
}

export const defaultDeps: RepositoryDeps = {
  now: () => Date.now(),
  uuid: () => crypto.randomUUID(),
};

export class ReadOnlyVisitError extends Error {
  constructor() {
    super('Cette visite est clôturée : rouvrez-la pour la modifier.');
    this.name = 'ReadOnlyVisitError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} introuvable.`);
    this.name = 'NotFoundError';
  }
}

export interface ProjectSummary {
  project: Project;
  latestVisit: Visit;
}

const pad = (n: number, size: number) => String(n).padStart(size, '0');

/** Seul point d'écriture dans la base : les composants n'accèdent jamais à Dexie directement. */
export class DiagRepository {
  /** Mode de stockage des binaires, détecté au premier enregistrement (forçable pour les tests). */
  binaryMode?: 'blob' | 'buffer';

  constructor(
    readonly db: DiagDb,
    private readonly deps: RepositoryDeps = defaultDeps,
  ) {}

  static needsExport(visit: Visit): boolean {
    return visit.exportedAt === undefined || visit.updatedAt > visit.exportedAt;
  }

  // ---- dossiers -------------------------------------------------------------

  async createProject(
    template: ChecklistTemplate,
    fields: Record<string, unknown>,
  ): Promise<{ project: Project; visit: Visit }> {
    const now = this.deps.now();
    const snapshot = structuredClone(template);
    return this.db.transaction('rw', this.db.projects, this.db.visits, this.db.settings, async () => {
      const project: Project = {
        id: this.deps.uuid(),
        reference: await this.nextReference(now),
        fields: { ...fields },
        templateId: template.templateId,
        templateVersion: template.version,
        templateSnapshot: snapshot,
        legend: [],
        createdAt: now,
        updatedAt: now,
      };
      const visit: Visit = {
        id: this.deps.uuid(),
        projectId: project.id,
        revision: 0,
        fields: {},
        instances: this.initialInstances(snapshot),
        conclusion: '',
        status: 'draft',
        cursor: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.db.projects.add(project);
      await this.db.visits.add(visit);
      return { project, visit };
    });
  }

  private initialInstances(template: ChecklistTemplate): SectionInstance[] {
    const instances: SectionInstance[] = [];
    template.sections.forEach((section) => {
      if (!section.repeatable) {
        instances.push({ id: section.id, sectionId: section.id, label: section.label, order: 0 });
        return;
      }
      for (let k = 1; k <= (section.repeatable.min ?? 0); k++) {
        instances.push({
          id: this.deps.uuid(), sectionId: section.id, label: `${section.repeatable.noun} ${k}`, order: k - 1,
        });
      }
    });
    return instances;
  }

  /** Référence AAAA-MM-NNN, numérotée dans l'année. */
  private async nextReference(now: number): Promise<string> {
    const d = new Date(now);
    const year = d.getFullYear();
    const key = `refCounter:${year}`;
    const current = ((await this.db.settings.get(key))?.value as number | undefined) ?? 0;
    await this.db.settings.put({ key, value: current + 1 });
    return `${year}-${pad(d.getMonth() + 1, 2)}-${pad(current + 1, 3)}`;
  }

  getProject(id: string): Promise<Project | undefined> {
    return this.db.projects.get(id);
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const projects = await this.db.projects.orderBy('updatedAt').reverse().toArray();
    const visits = await this.db.visits.toArray();
    const latest = new Map<string, Visit>();
    for (const v of visits) {
      const current = latest.get(v.projectId);
      if (!current || v.revision > current.revision) latest.set(v.projectId, v);
    }
    return projects
      .filter((p) => latest.has(p.id))
      .map((project) => ({ project, latestVisit: latest.get(project.id)! }));
  }

  async updateProjectFields(projectId: string, patch: Record<string, unknown>): Promise<void> {
    await this.db.transaction('rw', this.db.projects, async () => {
      const project = await this.db.projects.get(projectId);
      if (!project) throw new NotFoundError('Dossier');
      await this.db.projects.update(projectId, {
        fields: { ...project.fields, ...patch },
        updatedAt: this.deps.now(),
      });
    });
  }

  /** Dossiers d'un modèle plus ancien que `target`. */
  private outdated(target: ChecklistTemplate): Promise<Project[]> {
    return this.db.projects.filter((p) => p.templateId === target.templateId
      && compareVersions(p.templateSnapshot?.version ?? p.templateVersion, target.version) < 0).toArray();
  }

  /** Nombre de dossiers en cours dont la reprise attend l'accord de l'utilisateur (lot 7d). */
  async pendingMigrations(templates: readonly ChecklistTemplate[]): Promise<number> {
    const { db } = this;
    let count = 0;
    for (const target of templates) {
      for (const project of await this.outdated(target)) {
        const visits = await db.visits.where('projectId').equals(project.id).toArray();
        if (needsConfirmation({ project, visits, answers: [], photos: [] }, target)) count++;
      }
    }
    return count;
  }

  /**
   * Reprise des dossiers non clôturés vers les modèles fournis (lot 7c) : une transaction par dossier.
   * Une reprise à proposer (lot 7d) n'est faite qu'avec `confirmed`. Renvoie les dossiers repris.
   */
  async migrateProjects(
    templates: readonly ChecklistTemplate[], options: { confirmed?: boolean } = {},
  ): Promise<{ projectId: string; from: string; to: string }[]> {
    const { db } = this;
    const done: { projectId: string; from: string; to: string }[] = [];
    for (const target of templates) {
      const candidates = await this.outdated(target);
      for (const candidate of candidates) {
        await db.transaction('rw', [db.projects, db.visits, db.answers, db.photos], async () => {
          const project = await db.projects.get(candidate.id);
          if (!project) return;
          const visits = await db.visits.where('projectId').equals(project.id).toArray();
          const answers = await db.answers.where('visitId').anyOf(visits.map((v) => v.id)).toArray();
          const photos = await db.photos.where('projectId').equals(project.id).toArray();
          const outcome = migrateProject({ project, visits, answers, photos }, target, this.deps.now(), {
            confirmed: options.confirmed, uuid: this.deps.uuid,
          });
          if (!outcome) return;
          await db.answers.bulkDelete(outcome.removed.map((a) => [a.visitId, a.instanceId, a.itemId] as [string, string, string]));
          await db.answers.bulkPut(outcome.answers);
          await db.visits.bulkPut(outcome.visits);
          await db.photos.bulkPut(outcome.photos);
          await db.projects.put(outcome.project);
          done.push({ projectId: project.id, from: project.templateSnapshot?.version ?? project.templateVersion, to: target.version });
        });
      }
    }
    return done;
  }

  async deleteProject(projectId: string): Promise<void> {
    const { db } = this;
    await db.transaction('rw', [db.projects, db.visits, db.answers, db.photos, db.blobs], async () => {
      const visitIds = await db.visits.where('projectId').equals(projectId).primaryKeys();
      await db.answers.where('visitId').anyOf(visitIds).delete();
      await db.visits.bulkDelete(visitIds);
      const photos = await db.photos.where('projectId').equals(projectId).toArray();
      await db.photos.bulkDelete(photos.map((p) => p.id));
      for (const blobId of new Set(photos.map((p) => p.blobId))) {
        if ((await db.photos.where('blobId').equals(blobId).count()) === 0) await db.blobs.delete(blobId);
      }
      await db.projects.delete(projectId);
    });
  }

  // ---- visites --------------------------------------------------------------

  getVisit(id: string): Promise<Visit | undefined> {
    return this.db.visits.get(id);
  }

  getVisitsOfProject(projectId: string): Promise<Visit[]> {
    return this.db.visits.where('projectId').equals(projectId).sortBy('revision');
  }

  /** Charge une visite modifiable, applique la modification et date le changement (visite + dossier). */
  private async mutateVisit<T>(
    visitId: string,
    mutate: (visit: Visit) => Promise<T> | T,
    options: { allowReadOnly?: boolean } = {},
  ): Promise<T> {
    const { db } = this;
    return db.transaction('rw', [db.visits, db.projects, db.answers, db.photos, db.blobs], async () => {
      const visit = await db.visits.get(visitId);
      if (!visit) throw new NotFoundError('Visite');
      if (!options.allowReadOnly && visit.status !== 'draft') throw new ReadOnlyVisitError();
      const result = await mutate(visit);
      const now = this.deps.now();
      visit.updatedAt = now;
      await db.visits.put(visit);
      await db.projects.update(visit.projectId, { updatedAt: now });
      return result;
    });
  }

  updateVisitFields(visitId: string, patch: Record<string, unknown>): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      visit.fields = { ...visit.fields, ...patch };
    });
  }

  setConclusion(visitId: string, conclusion: string): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      visit.conclusion = conclusion;
    });
  }

  /** Le curseur est une préférence de navigation : il ne date pas la visite. */
  async setCursor(visitId: string, cursor: VisitCursor): Promise<void> {
    await this.db.visits.update(visitId, { cursor });
  }

  closeVisit(visitId: string): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      visit.status = 'closed';
      visit.closedAt = this.deps.now();
    });
  }

  reopenVisit(visitId: string): Promise<void> {
    return this.mutateVisit(
      visitId,
      async (visit) => {
        const newer = await this.db.visits
          .where('projectId').equals(visit.projectId)
          .filter((v) => v.revision > visit.revision)
          .count();
        if (newer > 0) throw new Error('Une mise à jour plus récente existe : cette visite reste en lecture seule.');
        visit.status = 'draft';
      },
      { allowReadOnly: true },
    );
  }

  /** Note la date de sauvegarde ; une visite clôturée passe « exportée », une visite en cours reste modifiable. */
  async markExported(visitId: string): Promise<void> {
    const visit = await this.db.visits.get(visitId);
    if (!visit) throw new NotFoundError('Visite');
    const now = this.deps.now();
    await this.db.visits.update(visitId, { status: visit.status === 'draft' ? 'draft' : 'exported', exportedAt: now, updatedAt: now });
  }

  /**
   * Visite de mise à jour (après curage, sondages…) : reprend fiches, réponses et conclusion de la
   * dernière visite, qui devient définitivement en lecture seule. Les photos sont partagées.
   */
  createRevision(projectId: string, reason: string): Promise<Visit> {
    const { db } = this;
    return db.transaction('rw', [db.visits, db.answers, db.projects], async () => {
      const visits = await db.visits.where('projectId').equals(projectId).sortBy('revision');
      const latest = visits.at(-1);
      if (!latest) throw new NotFoundError('Visite');
      if (latest.status === 'draft') throw new Error('Clôturez la dernière visite avant de créer une mise à jour.');
      const now = this.deps.now();
      const visit: Visit = {
        id: this.deps.uuid(),
        projectId,
        revision: latest.revision + 1,
        reason: reason.trim(),
        fields: {},
        instances: structuredClone(latest.instances),
        conclusion: latest.conclusion,
        status: 'draft',
        cursor: null,
        createdAt: now,
        updatedAt: now,
      };
      const state = (a: Answer) => ({
        value: structuredClone(a.value), ...(a.other !== undefined ? { other: a.other } : {}), observation: a.observation,
        ...(a.extra?.length ? { extra: structuredClone(a.extra) } : {}),
      });
      const answers = (await db.answers.where('visitId').equals(latest.id).toArray()).map((a): Answer => {
        const copy: Answer = {
          ...structuredClone(a), visitId: visit.id,
          inherited: { ...state(a), changedInRevision: a.changedInRevision, ...(a.probe ? { probe: true as const } : {}) },
        };
        const baseline = latest.revision === 0 ? state(a) : a.baseline;
        if (baseline) copy.baseline = baseline;
        else delete copy.baseline;
        return copy;
      });
      await db.visits.add(visit);
      await db.answers.bulkAdd(answers);
      await db.projects.update(projectId, { updatedAt: now });
      return visit;
    });
  }

  /** Annule les modifications d'une réponse dans la mise à jour (retour à l'état repris). */
  revertAnswer(visitId: string, instanceId: string, itemId: string): Promise<Answer | undefined> {
    return this.mutateVisit(visitId, async () => {
      const answer = await this.db.answers.get([visitId, instanceId, itemId]);
      if (!answer) return undefined;
      if (!answer.inherited) {
        // réponse apparue dans cette mise à jour : on la retire
        await this.db.answers.delete([visitId, instanceId, itemId]);
        return undefined;
      }
      const { changedInRevision, ...state } = answer.inherited;
      const reverted: Answer = { ...answer, ...structuredClone(state), changedInRevision, updatedAt: this.deps.now() };
      if (state.other === undefined) delete reverted.other;
      if (!state.probe) delete reverted.probe;
      if (!state.extra?.length) delete reverted.extra;
      await this.db.answers.put(reverted);
      return reverted;
    });
  }

  // ---- instances ------------------------------------------------------------

  private sectionOf(visit: Visit, sectionId: string, project: Project) {
    const section = project.templateSnapshot.sections.find((s) => s.id === sectionId);
    if (!section) throw new NotFoundError('Section');
    return section;
  }

  private async projectOf(visit: Visit): Promise<Project> {
    const project = await this.db.projects.get(visit.projectId);
    if (!project) throw new NotFoundError('Dossier');
    return project;
  }

  addInstance(visitId: string, sectionId: string, label: string): Promise<SectionInstance> {
    return this.mutateVisit(visitId, async (visit) => {
      const section = this.sectionOf(visit, sectionId, await this.projectOf(visit));
      if (!section.repeatable) throw new Error(`La section « ${section.label} » n'est pas répétable.`);
      const siblings = visit.instances.filter((i) => i.sectionId === sectionId);
      const instance: SectionInstance = {
        id: this.deps.uuid(),
        sectionId,
        label: label.trim() || `${section.repeatable.noun} ${siblings.length + 1}`,
        order: siblings.reduce((max, i) => Math.max(max, i.order + 1), 0),
      };
      visit.instances.push(instance);
      return instance;
    });
  }

  renameInstance(visitId: string, instanceId: string, label: string): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      const instance = visit.instances.find((i) => i.id === instanceId);
      if (!instance) throw new NotFoundError('Instance');
      if (label.trim()) instance.label = label.trim();
    });
  }

  /** Plan de référence choisi sur une fiche (null : retour au choix du modèle). */
  setReferencePlan(visitId: string, instanceId: string, photoId: string | null): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      const instance = visit.instances.find((i) => i.id === instanceId);
      if (!instance) throw new NotFoundError('Instance');
      if (photoId) instance.referencePlanId = photoId;
      else delete instance.referencePlanId;
    });
  }

  /** Déplace une instance d'un cran (delta = -1 vers le haut, +1 vers le bas) dans sa section. */
  moveInstance(visitId: string, instanceId: string, delta: -1 | 1): Promise<void> {
    return this.mutateVisit(visitId, (visit) => {
      const instance = visit.instances.find((i) => i.id === instanceId);
      if (!instance) throw new NotFoundError('Instance');
      const siblings = visit.instances
        .filter((i) => i.sectionId === instance.sectionId)
        .sort((a, b) => a.order - b.order);
      const from = siblings.indexOf(instance);
      const to = from + delta;
      if (to < 0 || to >= siblings.length) return;
      siblings.splice(from, 1);
      siblings.splice(to, 0, instance);
      siblings.forEach((s, i) => (s.order = i));
    });
  }

  duplicateInstance(visitId: string, instanceId: string, label: string): Promise<SectionInstance> {
    return this.mutateVisit(visitId, async (visit) => {
      const source = visit.instances.find((i) => i.id === instanceId);
      if (!source) throw new NotFoundError('Instance');
      const siblings = visit.instances.filter((i) => i.sectionId === source.sectionId);
      const copy: SectionInstance = {
        id: this.deps.uuid(),
        sectionId: source.sectionId,
        label: label.trim() || `${source.label} (copie)`,
        order: siblings.reduce((max, i) => Math.max(max, i.order + 1), 0),
      };
      visit.instances.push(copy);
      const now = this.deps.now();
      const answers = await this.db.answers.where('[visitId+instanceId]').equals([visitId, instanceId]).toArray();
      await this.db.answers.bulkAdd(answers.map((a) => ({
        ...structuredClone(a), instanceId: copy.id, changedInRevision: visit.revision, updatedAt: now,
      })));
      return copy;
    });
  }

  async countPhotos(projectId: string, instanceId: string): Promise<number> {
    return this.db.photos
      .where('projectId').equals(projectId)
      .filter((p) => p.instanceId === instanceId && p.removedInRevision === undefined)
      .count();
  }

  deleteInstance(visitId: string, instanceId: string): Promise<void> {
    const { db } = this;
    return db.transaction('rw', [db.visits, db.projects, db.answers, db.photos, db.blobs], () =>
      this.mutateVisit(visitId, async (visit) => {
        const instance = visit.instances.find((i) => i.id === instanceId);
        if (!instance) throw new NotFoundError('Instance');
        const section = this.sectionOf(visit, instance.sectionId, await this.projectOf(visit));
        if (!section.repeatable) throw new Error(`La section « ${section.label} » ne peut pas être supprimée.`);
        visit.instances = visit.instances.filter((i) => i.id !== instanceId);
        await db.answers.where('[visitId+instanceId]').equals([visitId, instanceId]).delete();
        // Photos : supprimées si ajoutées dans cette révision, sinon masquées à partir d'elle.
        const photos = await db.photos
          .where('projectId').equals(visit.projectId)
          .filter((p) => p.instanceId === instanceId && p.removedInRevision === undefined)
          .toArray();
        for (const photo of photos) {
          if (photo.addedInRevision === visit.revision) {
            await db.photos.delete(photo.id);
            if ((await db.photos.where('blobId').equals(photo.blobId).count()) === 0) await db.blobs.delete(photo.blobId);
          } else {
            await db.photos.update(photo.id, { removedInRevision: visit.revision });
          }
        }
      }),
    );
  }

  // ---- photos, plans, croquis -----------------------------------------------

  /** Photos visibles dans la révision de la visite, par numéro. */
  async getVisiblePhotos(visitId: string): Promise<Photo[]> {
    const visit = await this.db.visits.get(visitId);
    if (!visit) return [];
    const photos = await this.db.photos.where('projectId').equals(visit.projectId).toArray();
    return photos.filter((p) => isPhotoVisible(p, visit.revision)).sort((a, b) => a.number - b.number || a.order - b.order);
  }

  async getBlob(blobId: string): Promise<StoredBlob | undefined> {
    const stored = await this.db.blobs.get(blobId);
    if (!stored) return undefined;
    const read = (v: Blob | StoredBinary) => (v instanceof Blob ? v : new Blob([v.data], { type: v.type }));
    return {
      ...stored,
      image: read(stored.image),
      thumb: read(stored.thumb),
      ...(stored.vector ? { vector: read(stored.vector) } : {}),
    };
  }

  /**
   * WebKit refuse les Blob dans IndexedDB en navigation privée : on le détecte une fois,
   * et on stocke alors le même binaire sous forme d'ArrayBuffer (jamais en base64).
   */
  private async detectBinaryMode(): Promise<'blob' | 'buffer'> {
    if (this.binaryMode) return this.binaryMode;
    try {
      await this.db.settings.put({ key: '__blob-probe', value: new Blob(['ok']) });
      await this.db.settings.delete('__blob-probe');
      this.binaryMode = 'blob';
    } catch {
      this.binaryMode = 'buffer';
    }
    return this.binaryMode;
  }

  /** Binaire prêt à être stocké (Blob, ou ArrayBuffer en navigation privée). À appeler hors transaction. */
  toStorable(blob: Blob): Promise<Blob | StoredBinary> {
    return this.storable(blob);
  }

  private async storable(blob: Blob): Promise<Blob | StoredBinary> {
    return (await this.detectBinaryMode()) === 'blob' ? blob : { data: await blob.arrayBuffer(), type: blob.type };
  }

  async addPhoto(visitId: string, input: NewPhoto): Promise<Photo> {
    // conversions hors transaction (une transaction IndexedDB ne survit pas à une attente externe)
    const [image, thumb, vector] = await Promise.all([
      this.storable(input.image),
      this.storable(input.thumb),
      input.vector ? this.storable(input.vector) : Promise.resolve(undefined),
    ]);
    return this.mutateVisit(visitId, async (visit) => {
      const { db } = this;
      const all = await db.photos.where('projectId').equals(visit.projectId).toArray();
      const visible = all.filter((p) => isPhotoVisible(p, visit.revision));
      const now = this.deps.now();
      const blob = {
        id: this.deps.uuid(), image, thumb, width: input.width, height: input.height,
        byteSize: input.image.size + input.thumb.size + (input.vector?.size ?? 0),
        ...(vector ? { vector } : {}),
      } as StoredBlob;
      const photo: Photo = {
        id: this.deps.uuid(),
        projectId: visit.projectId,
        blobId: blob.id,
        instanceId: input.instanceId,
        itemId: input.itemId,
        kind: input.kind,
        number: all.reduce((max, p) => Math.max(max, p.number), 0) + 1,
        caption: input.caption ?? '',
        order: visible.filter((p) => p.instanceId === input.instanceId && p.itemId === input.itemId).length,
        annotations: [],
        addedInRevision: visit.revision,
        createdAt: now,
        updatedAt: now,
      };
      await db.blobs.add(blob);
      await db.photos.add(photo);
      return photo;
    });
  }

  /**
   * Copie d'une image dans une fiche (plans de repérage, lot 7d) : même binaire, sans annotations, nouveau numéro.
   * Recadrer la copie lui donne sa propre image ; supprimer l'original garde celle de la copie.
   */
  copyPhoto(visitId: string, sourceId: string, target: { instanceId: string; itemId: string; caption: string }): Promise<Photo> {
    return this.mutateVisit(visitId, async (visit) => {
      const { db } = this;
      const source = await db.photos.get(sourceId);
      if (!source || source.projectId !== visit.projectId) throw new NotFoundError('Photo');
      const all = await db.photos.where('projectId').equals(visit.projectId).toArray();
      const now = this.deps.now();
      const photo: Photo = {
        id: this.deps.uuid(), projectId: visit.projectId, blobId: source.blobId, instanceId: target.instanceId, itemId: target.itemId,
        kind: source.kind, number: all.reduce((max, p) => Math.max(max, p.number), 0) + 1, caption: target.caption,
        order: all.filter((p) => isPhotoVisible(p, visit.revision) && p.instanceId === target.instanceId && p.itemId === target.itemId).length,
        annotations: [], sourceId: source.id, addedInRevision: visit.revision, createdAt: now, updatedAt: now,
      };
      await db.photos.add(photo);
      return photo;
    });
  }

  /**
   * Modifie légende ou annotations. Une photo d'une révision antérieure n'est jamais modifiée :
   * elle est masquée à partir de cette révision et remplacée par une copie (même binaire, même numéro).
   */
  updatePhoto(visitId: string, photoId: string, patch: PhotoPatch): Promise<Photo> {
    return this.mutateVisit(visitId, async (visit) => {
      const photo = await this.db.photos.get(photoId);
      if (!photo || photo.projectId !== visit.projectId) throw new NotFoundError('Photo');
      const now = this.deps.now();
      if (photo.addedInRevision === visit.revision) {
        const updated: Photo = { ...photo, ...patch, updatedAt: now };
        await this.db.photos.put(updated);
        return updated;
      }
      await this.db.photos.update(photo.id, { removedInRevision: visit.revision });
      const copy: Photo = {
        ...structuredClone(photo), ...patch, id: this.deps.uuid(),
        addedInRevision: visit.revision, createdAt: now, updatedAt: now,
      };
      delete copy.removedInRevision;
      await this.db.photos.add(copy);
      return copy;
    });
  }

  /**
   * Remplace l'image d'un plan (pivoté ou recadré à l'import). Refusé dès qu'il est annoté,
   * ou s'il vient d'une visite précédente (son image appartient aussi à cette visite).
   */
  async replacePhotoImage(visitId: string, photoId: string, data: Omit<NewPhoto, 'instanceId' | 'itemId' | 'kind' | 'caption'>): Promise<Photo> {
    const [image, thumb, vector] = await Promise.all([
      this.storable(data.image), this.storable(data.thumb), data.vector ? this.storable(data.vector) : Promise.resolve(undefined),
    ]);
    return this.mutateVisit(visitId, async (visit) => {
      const { db } = this;
      const photo = await db.photos.get(photoId);
      if (!photo || photo.projectId !== visit.projectId) throw new NotFoundError('Photo');
      if (photo.annotations.length) throw new Error('Ce plan est déjà annoté : il ne peut plus être pivoté ni recadré.');
      if (photo.addedInRevision !== visit.revision) throw new Error('Ce plan vient d’une visite précédente : il ne peut plus être pivoté ni recadré.');
      const blob = {
        id: this.deps.uuid(), image, thumb, width: data.width, height: data.height,
        byteSize: data.image.size + data.thumb.size + (data.vector?.size ?? 0),
        ...(vector ? { vector } : {}),
      } as StoredBlob;
      await db.blobs.add(blob);
      const updated: Photo = { ...photo, blobId: blob.id, updatedAt: this.deps.now() };
      await db.photos.put(updated);
      if ((await db.photos.where('blobId').equals(photo.blobId).count()) === 0) await db.blobs.delete(photo.blobId);
      return updated;
    });
  }

  deletePhoto(visitId: string, photoId: string): Promise<void> {
    return this.mutateVisit(visitId, async (visit) => {
      const { db } = this;
      const photo = await db.photos.get(photoId);
      if (!photo || photo.projectId !== visit.projectId) throw new NotFoundError('Photo');
      if (photo.addedInRevision === visit.revision) {
        await db.photos.delete(photo.id);
        if ((await db.photos.where('blobId').equals(photo.blobId).count()) === 0) await db.blobs.delete(photo.blobId);
      } else {
        await db.photos.update(photo.id, { removedInRevision: visit.revision });
      }
    });
  }

  // ---- fichiers et identité du cabinet (jamais dans le dépôt public) ---------------

  async setAsset(key: AssetKey, blob: Blob, meta: AssetMeta): Promise<void> {
    const data = await this.storable(blob);
    await this.db.settings.put({ key: `asset:${key}`, value: { ...meta, data, size: blob.size, updatedAt: this.deps.now() } });
  }

  async getAsset(key: AssetKey): Promise<StoredAsset | undefined> {
    const value = (await this.db.settings.get(`asset:${key}`))?.value as (AssetMeta & { data: Blob | StoredBinary; size: number; updatedAt: number }) | undefined;
    if (!value) return undefined;
    const { data, ...meta } = value;
    return { ...meta, blob: data instanceof Blob ? data : new Blob([data.data], { type: data.type }) };
  }

  async deleteAsset(key: AssetKey): Promise<void> {
    await this.db.settings.delete(`asset:${key}`);
  }

  // ---- lexique de l'iPad (lot 7f) : mots et images de l'annexe -------------------

  async getLexicon(): Promise<UserLexicon | undefined> {
    return (await this.db.settings.get('lexicon'))?.value as UserLexicon | undefined;
  }

  async setLexicon(lexicon: UserLexicon): Promise<void> {
    await this.db.settings.put({ key: 'lexicon', value: lexicon });
  }

  async setLexiconImage(id: string, blob: Blob): Promise<void> {
    await this.db.settings.put({ key: `lexicon-image:${id}`, value: await this.storable(blob) });
  }

  async getLexiconImage(id: string): Promise<Blob | undefined> {
    const data = (await this.db.settings.get(`lexicon-image:${id}`))?.value as Blob | StoredBinary | undefined;
    if (!data) return undefined;
    return data instanceof Blob ? data : new Blob([data.data], { type: data.type });
  }

  async deleteLexiconImage(id: string): Promise<void> {
    await this.db.settings.delete(`lexicon-image:${id}`);
  }

  /** Images gardées (y compris celles qu'aucun mot ni l'ordre du lexique ne référencent plus). */
  async lexiconImageIds(): Promise<string[]> {
    const keys = await this.db.settings.where('key').startsWith('lexicon-image:').primaryKeys();
    return keys.map((k) => String(k).slice('lexicon-image:'.length));
  }

  async getFirm(): Promise<FirmInfo | undefined> {
    return (await this.db.settings.get('firm'))?.value as FirmInfo | undefined;
  }

  async setFirm(firm: FirmInfo): Promise<void> {
    await this.db.settings.put({ key: 'firm', value: firm });
  }

  async setLegend(projectId: string, legend: LegendEntry[]): Promise<void> {
    await this.db.projects.update(projectId, { legend, updatedAt: this.deps.now() });
  }

  // ---- réponses -------------------------------------------------------------

  getAnswers(visitId: string): Promise<Answer[]> {
    return this.db.answers.where('visitId').equals(visitId).toArray();
  }

  /** Crée ou complète une réponse. `defect: null` retire le désordre. */
  saveAnswer(visitId: string, instanceId: string, itemId: string, patch: AnswerPatch): Promise<Answer> {
    return this.mutateVisit(visitId, async (visit) => {
      const existing = await this.db.answers.get([visitId, instanceId, itemId]);
      const next: Answer = existing ?? {
        visitId, instanceId, itemId, value: null, observation: '', changedInRevision: visit.revision, updatedAt: 0,
      };
      applyAnswerPatch(next, patch);
      next.changedInRevision = visit.revision;
      next.updatedAt = this.deps.now();
      await this.db.answers.put(next);
      return next;
    });
  }
}
