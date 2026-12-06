import { computed, effect, inject, Injectable, OnDestroy, signal, untracked } from '@angular/core';
import { linkedNumbersKey, locatedPhotoIds, withPhotoNumbers } from '../../core/annotation/shapes';
import { ReferencePlan, referenceLibrary, resolveReferencePlan } from '../../core/templates/reference-plan';
import { TemplateMigrationService } from '../../core/services/template-migration.service';
import { TemplateCatalogService } from '../../core/services/template-catalog.service';
import { photoNumbers, PhotoOrderConfig } from '../../core/report/photo-numbers';
import { CabinetService } from '../../core/services/cabinet.service';
import { AutosaveQueue } from '../../core/autosave/autosave-queue';
import { EditJournal } from '../../core/autosave/edit-journal';
import { PhotoPatch, ReadOnlyVisitError } from '../../core/db/diag-repository';
import { blankSketch, compressImage, PHOTO_OPTIONS, PLAN_OPTIONS } from '../../core/media/image-compress';
import { PlanTransform, transformRaster, transformVector } from '../../core/media/plan-transform';
import { annotatedThumb } from '../../core/media/thumbnail';
import { ImportedPlan, openPdf, PdfHandle } from '../../core/media/pdf-plan';
import { Answer, AnswerPatch, applyAnswerPatch, LegendEntry, Photo, Project, SectionInstance, Visit, VisitCursor } from '../../core/model/data';
import { StorageService } from '../../core/services/storage.service';
import { MediaRequest, PhotoView } from '../../shared/photo-strip.component';
import { ResolvedItem, ResolvedSection, ResolvedTemplate } from '../../core/model/template';
import { DataService } from '../../core/services/data.service';
import { DialogService } from '../../core/services/dialog.service';
import { answerKey, instanceProgress, isProbeRelated, Progress, resolveTemplate, sectionItems } from '../../core/templates/template-engine';
import { defectsByInstance } from '../../core/templates/question-list';

export interface NavInstance extends SectionInstance {
  progress: Progress;
}

/** Clé de vignette : l'image seule, ou l'image, l'état de ses annotations et les numéros de ses pastilles reliées. */
const thumbKey = (p: Photo, numbers: ReadonlyMap<string, number>) =>
  (p.annotations.length ? `${p.id}@${p.updatedAt}#${linkedNumbersKey(p.annotations, numbers)}` : p.blobId);

/** Ordre du rapport utilisé tant que la configuration n'est pas chargée. */
const DEFAULT_ORDER: PhotoOrderConfig = { blocks: ['cover', 'body', 'conclusion'] };

/** Item réservé aux plans de la conclusion (photo rattachée à la visite). */
export const CONCLUSION_ITEM = '__conclusion';

/** Emplacement d'une photo : un item d'une fiche, ou la visite (null / null). */
export interface MediaTarget {
  instanceId: string | null;
  itemId: string | null;
}

export interface PdfChoice {
  pageCount: number;
  thumbs: string[];
  choose: (page: number | null) => void;
}

export interface NavSection {
  section: ResolvedSection;
  instances: NavInstance[];
}

/**
 * État d'une visite ouverte. Les réponses sont gardées en mémoire (source de vérité pour l'écran)
 * et écrites en tâche de fond par l'AutosaveQueue : la base ne renvoie jamais un texte périmé
 * dans un champ en cours de frappe.
 */
@Injectable()
export class VisitStore implements OnDestroy {
  private readonly data = inject(DataService);
  private readonly dialogs = inject(DialogService);
  private readonly repo = this.data.repo;

  readonly project = signal<Project | null>(null);
  readonly visit = signal<Visit | null>(null);
  readonly template = signal<ResolvedTemplate | null>(null);
  readonly answers = signal<Map<string, Answer>>(new Map());
  readonly pendingWrites = signal(0);
  readonly saveError = signal<string | null>(null);
  readonly notFound = signal(false);
  readonly photos = signal<Photo[]>([]);
  /** Nombre de photos / plans en cours de traitement. */
  readonly mediaBusy = signal(0);
  /** Choix de la page d'un PDF de plusieurs pages (affiché par la page de visite). */
  readonly pdfChoice = signal<PdfChoice | null>(null);
  private readonly thumbs = signal<Map<string, string>>(new Map());
  private thumbChain: Promise<void> = Promise.resolve();
  private mediaChain: Promise<void> = Promise.resolve();
  private readonly storage = inject(StorageService);
  private readonly cabinet = inject(CabinetService);

  private readonly catalog = inject(TemplateCatalogService);
  private readonly migrations = inject(TemplateMigrationService);

  /** Photos situées sur un plan de la visite (pastille reliée). */
  readonly locatedIds = computed(() => locatedPhotoIds(this.photos().filter((p) => p.kind !== 'photo')));

  /**
   * Configuration du plan de référence d'une section : celle du modèle du dossier,
   * sinon celle du modèle livré de même templateId (dossiers créés avant le lot 5c).
   */
  private referenceConfig(sectionId: string): ResolvedSection['referencePlan'] {
    const own = this.section(sectionId)?.referencePlan;
    if (own) return own;
    const templateId = this.project()?.templateId;
    return this.catalog.templates().find((t) => t.templateId === templateId)?.sections.find((s) => s.id === sectionId)?.referencePlan;
  }

  /** Plan de référence d'une fiche, ses candidats, et s'il reste à choisir. */
  referencePlan(instanceId: string): ReferencePlan {
    const instance = this.instance(instanceId);
    if (!instance) return { candidates: [], needsChoice: false, library: [] };
    return resolveReferencePlan(
      { referencePlan: this.referenceConfig(instance.sectionId), items: this.section(instance.sectionId)?.items }, instance, this.photos(),
    );
  }

  /** La fiche a un plan de référence configuré dans le modèle. */
  hasReferenceConfig(instanceId: string): boolean {
    const instance = this.instance(instanceId);
    return !!instance && !!this.referenceConfig(instance.sectionId);
  }

  /** Plan sur lequel situer une photo de la fiche, les plans à copier dans la fiche (lot 7d), ou le message expliquant ce qui manque. */
  locateTarget(instanceId: string): { plan: Photo } | { library: Photo[]; itemId: string } | { message: string; choose?: boolean } {
    const { plan, needsChoice, library } = this.referencePlan(instanceId);
    if (plan) return { plan };
    if (needsChoice) return { message: 'Choisissez d’abord le plan de référence, en tête de la liste des questions.', choose: true };
    const instance = this.instance(instanceId);
    const itemId = instance ? this.items(instance.sectionId).find((i) => i.copyFromReference)?.id : undefined;
    if (library.length && itemId) return { library, itemId };
    const libraryLabel = this.template()?.sections.find((s) => s.print === false)?.label ?? 'Visite sur site — généralités';
    return { message: `Aucun plan de référence : importez d’abord le plan dans « ${libraryLabel} ».` };
  }

  /**
   * Plan sur lequel situer une photo de la fiche. Sans plan dans la fiche (lot 7d), propose d'y copier un plan
   * de la bibliothèque, qui devient son plan de repérage. undefined : rien à situer (message affiché ou abandon).
   */
  async locatePlan(instanceId: string): Promise<Photo | undefined> {
    const target = this.locateTarget(instanceId);
    if ('plan' in target) return target.plan;
    if ('message' in target) {
      this.dialogs.notify(target.message, true);
      if (target.choose) this.questionsOpen.set(true);
      return undefined;
    }
    let id: string | undefined;
    if (target.library.length === 1) {
      const p = target.library[0];
      const ok = await this.dialogs.confirm('Copier le plan dans la fiche ?',
        `${this.imageLabel(p)} sera copié dans « Plans de repérage » de la fiche pour y situer la photo. La copie se recadre sans toucher l’original.`,
        { confirmLabel: 'Copier et situer' });
      id = ok ? p.id : undefined;
    } else {
      id = (await this.dialogs.pick('Copier un plan dans la fiche',
        'Aucun plan dans la fiche : touchez celui à copier dans « Plans de repérage » pour y situer la photo.',
        target.library.map((p) => ({ id: p.id, label: this.imageLabel(p), url: this.thumbUrl(p) })), { multiple: false }))?.[0];
    }
    if (!id) return undefined;
    return (await this.copyImages([id], { instanceId, itemId: target.itemId }))[0];
  }

  /** Bibliothèque de plans et photos de référence de la visite (fiches non imprimées, lot 7d). */
  readonly library = computed(() => {
    const template = this.template();
    const visit = this.visit();
    return template && visit ? referenceLibrary(template.sections, visit.instances, this.photos()) : [];
  });

  /** « Plan 2 — Plans des niveaux » : nature, numéro, légende ou libellé de la question. */
  private imageLabel(p: Photo): string {
    const kind = p.kind === 'photo' ? 'Photo' : p.kind === 'plan' ? 'Plan' : 'Croquis';
    return `${kind} ${this.number(p)} — ${p.caption.trim() || this.targetLabel(p)}`;
  }

  /** « Depuis les plans de référence » : images de la bibliothèque cochées, copiées dans la question. */
  private async copyFromLibrary(target: MediaTarget): Promise<void> {
    if (this.readOnly() || !target.instanceId || !target.itemId) return;
    const library = this.library();
    if (!library.length) {
      const label = this.template()?.sections.find((s) => s.print === false)?.label ?? '';
      this.dialogs.notify(`Aucun plan ni photo de référence : importez-les d’abord dans « ${label} ».`, true);
      return;
    }
    const ids = await this.dialogs.pick('Plans et photos de référence',
      'Cochez les plans ou photos à copier dans la fiche. Chaque copie se recadre et s’annote sans toucher l’original.',
      library.map((p) => ({ id: p.id, label: this.imageLabel(p), url: this.thumbUrl(p) })), { confirmLabel: 'Copier dans la fiche' });
    if (ids?.length) await this.copyImages(ids, { instanceId: target.instanceId, itemId: target.itemId });
  }

  /** Copies (même image, sans annotations) ; légende reprise de l'original, sinon le libellé de sa question. */
  private async copyImages(ids: string[], target: { instanceId: string; itemId: string }): Promise<Photo[]> {
    const copies: Photo[] = [];
    for (const id of ids) {
      const source = this.photos().find((p) => p.id === id);
      if (!source) continue;
      const caption = source.caption.trim() || this.targetLabel(source);
      const copy = await this.run(() => this.repo.copyPhoto(this.visit()!.id, id, { ...target, caption }));
      if (!copy) continue;
      copies.push(copy);
      this.photos.update((list) => [...list, copy]);
    }
    await this.loadThumbs();
    return copies;
  }

  setReferencePlan(instanceId: string, photoId: string | null) {
    return this.run(() => this.repo.setReferencePlan(this.visit()!.id, instanceId, photoId));
  }

  /** Numéro affiché de chaque image : ordre du rapport, une suite par nature (docs/SPEC.md §9.1). */
  readonly numbers = computed<ReadonlyMap<string, number>>(() => {
    const template = this.template();
    const visit = this.visit();
    if (!template || !visit) return new Map();
    return photoNumbers(template, visit, this.photos(), this.cabinet.config() ?? DEFAULT_ORDER);
  });

  readonly readOnly = computed(() => this.visit()?.status !== 'draft');
  /** Une mise à jour plus récente existe : cette visite est définitivement en lecture seule. */
  readonly newerVisitId = signal<string | null>(null);

  readonly orderedInstances = computed<SectionInstance[]>(() => {
    const visit = this.visit();
    const template = this.template();
    if (!visit || !template) return [];
    return template.sections.flatMap((s) =>
      visit.instances.filter((i) => i.sectionId === s.id).sort((a, b) => a.order - b.order),
    );
  });

  readonly nav = computed<NavSection[]>(() => {
    const template = this.template();
    const answers = [...this.answers().values()];
    if (!template) return [];
    return template.sections.map((section) => ({
      section,
      instances: this.orderedInstances()
        .filter((i) => i.sectionId === section.id)
        .map((i) => ({
          ...i,
          progress: instanceProgress(section.items, answers.filter((a) => a.instanceId === i.id)),
        })),
    }));
  });

  /** Désordres de chaque fiche (plan de visite). */
  readonly defectCounts = computed(() => {
    const visit = this.visit();
    const template = this.template();
    return visit && template ? defectsByInstance(template, visit, [...this.answers().values()]) : new Map<string, number>();
  });

  /** Réponses qui portent (ou portaient) le repère « À sonder », dans toute la visite. */
  readonly probeCount = computed(() => [...this.answers().values()].filter(isProbeRelated).length);

  // ---- état d'écran partagé entre la barre de visite et la fiche (lot 6b) ----
  /** Filtres de la liste des questions. */
  readonly onlyChanged = signal(false);
  readonly onlyProbes = signal(false);
  /** Liste des questions ouverte en tiroir (portrait). */
  readonly questionsOpen = signal(false);
  /** Position de la question ouverte (bouton « Questions n/N » en portrait). */
  readonly questionPos = signal<{ index: number; count: number } | null>(null);

  readonly totalProgress = computed<Progress>(() =>
    this.nav().flatMap((s) => s.instances).reduce(
      (acc, i) => ({ answered: acc.answered + i.progress.answered, total: acc.total + i.progress.total }),
      { answered: 0, total: 0 },
    ),
  );

  private readonly queue = new AutosaveQueue<AnswerPatch>((key, patch) => {
    const visitId = this.visit()!.id;
    const [instanceId, itemId] = key.split('|');
    return this.repo.saveAnswer(visitId, instanceId, itemId, patch).then(() => undefined);
  });

  private readonly onHide = () => {
    if (document.visibilityState === 'hidden') void this.queue.flush();
  };
  private readonly onPageHide = () => void this.queue.flush();

  constructor() {
    this.queue.onPendingChange = (n) => this.pendingWrites.set(n);
    this.queue.onError = (error) => {
      const message = error instanceof ReadOnlyVisitError
        ? error.message
        : (error as Error)?.name === 'QuotaExceededError'
          ? "L'iPad n'a plus assez d'espace : la dernière modification n'est pas enregistrée."
          : `Enregistrement impossible : ${(error as Error)?.message ?? error}`;
      this.saveError.set(message);
      this.dialogs.notify(message, true);
    };
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onPageHide);
    // une renumérotation (fiche déplacée, photo ajoutée…) redessine les vignettes dont les pastilles reliées changent
    effect(() => {
      this.numbers();
      untracked(() => void this.loadThumbs());
    });
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onPageHide);
    void this.queue.flush();
    for (const url of this.thumbs().values()) URL.revokeObjectURL(url);
  }

  async load(projectId: string, visitId: string): Promise<void> {
    if (this.visit()?.id === visitId) return;
    await this.queue.flush();
    await this.migrations.ready(); // un dossier en cours repris au démarrage se charge dans sa nouvelle version (lot 7c)
    const journal = new EditJournal(visitId);
    // Rejoue les frappes non enregistrées si Safari a été fermé brutalement
    for (const [key, patch] of journal.pending()) {
      const [instanceId, itemId] = key.split('|');
      await this.repo.saveAnswer(visitId, instanceId, itemId, patch).catch(() => undefined);
      journal.delete(key);
    }
    this.queue.journal = journal;
    void this.cabinet.load(); // ordre du rapport : numéros des photos
    void this.catalog.load(); // plans de référence des dossiers créés avec un ancien modèle
    const [project, visit, answers] = await Promise.all([
      this.repo.getProject(projectId),
      this.repo.getVisit(visitId),
      this.repo.getAnswers(visitId),
    ]);
    if (!project || !visit || visit.projectId !== projectId) {
      this.notFound.set(true);
      return;
    }
    this.project.set(project);
    this.template.set(resolveTemplate(project.templateSnapshot));
    this.answers.set(new Map(answers.map((a) => [answerKey(a.instanceId, a.itemId), a])));
    this.visit.set(visit);
    const latest = (await this.repo.getVisitsOfProject(projectId)).at(-1);
    this.newerVisitId.set(latest && latest.revision > visit.revision ? latest.id : null);
    await this.loadPhotos();
  }

  private async reloadMeta(): Promise<void> {
    const visit = this.visit();
    if (!visit) return;
    const [project, fresh] = await Promise.all([this.repo.getProject(visit.projectId), this.repo.getVisit(visit.id)]);
    if (project) this.project.set(project);
    if (fresh) this.visit.set(fresh);
  }

  /** Exécute une action structurelle et affiche l'erreur éventuelle. */
  private async run<T>(action: () => Promise<T>): Promise<T | undefined> {
    try {
      await this.queue.flush();
      const result = await action();
      await this.reloadMeta();
      return result;
    } catch (error) {
      this.dialogs.notify((error as Error).message, true);
      return undefined;
    }
  }

  /** Lien vers une page de la visite : link('i', id), link('synthese')… */
  link(...parts: string[]): string[] {
    const v = this.visit();
    return v ? ['/dossiers', v.projectId, 'v', v.id, ...parts] : ['/'];
  }

  // ---- réponses -------------------------------------------------------------

  answer(instanceId: string, itemId: string): Answer | undefined {
    return this.answers().get(answerKey(instanceId, itemId));
  }

  instanceAnswers(instanceId: string): Answer[] {
    return [...this.answers().values()].filter((a) => a.instanceId === instanceId);
  }

  /** Met à jour l'écran tout de suite et programme l'écriture. `debounce` pour la frappe au clavier. */
  setAnswer(instanceId: string, itemId: string, patch: AnswerPatch, options: { debounce?: boolean } = {}): void {
    const visit = this.visit();
    if (!visit || this.readOnly()) return;
    const key = answerKey(instanceId, itemId);
    const current: Answer = this.answers().get(key) ?? {
      visitId: visit.id, instanceId, itemId, value: null, observation: '',
      changedInRevision: visit.revision, updatedAt: 0,
    };
    const next: Answer = { ...current, updatedAt: Date.now(), changedInRevision: visit.revision };
    applyAnswerPatch(next, patch);
    const map = new Map(this.answers());
    map.set(key, next);
    this.answers.set(map);
    this.saveError.set(null);
    this.queue.push(key, patch, options);
  }

  flush(): Promise<void> {
    return this.queue.flush();
  }

  /** Mise à jour : la réponse a été modifiée dans cette visite. */
  isChangedHere(answer: Answer | undefined): boolean {
    const visit = this.visit();
    return !!visit && !!answer && visit.revision > 0 && answer.changedInRevision === visit.revision;
  }

  /** Annule les modifications faites dans cette mise à jour (retour à l'état repris). */
  async revertAnswer(instanceId: string, itemId: string): Promise<void> {
    const visit = this.visit();
    if (!visit || this.readOnly()) return;
    await this.queue.flush();
    try {
      const reverted = await this.repo.revertAnswer(visit.id, instanceId, itemId);
      const map = new Map(this.answers());
      const key = answerKey(instanceId, itemId);
      if (reverted) map.set(key, reverted);
      else map.delete(key);
      this.answers.set(map);
    } catch (e) {
      this.dialogs.notify((e as Error).message, true);
    }
  }

  /** Visites précédentes et leurs réponses (rapport d'une mise à jour). */
  async history(): Promise<{ visit: Visit; answers: Answer[] }[]> {
    const visit = this.visit();
    if (!visit || visit.revision === 0) return [];
    const previous = (await this.repo.getVisitsOfProject(visit.projectId)).filter((v) => v.revision < visit.revision);
    return Promise.all(previous.map(async (v) => ({ visit: v, answers: await this.repo.getAnswers(v.id) })));
  }

  // ---- photos, plans, croquis -----------------------------------------------

  /** Photos visibles dans cette visite, rangées par emplacement « instanceId|itemId ». */
  readonly photosByTarget = computed(() => {
    const map = new Map<string, Photo[]>();
    for (const p of this.photos()) {
      const key = answerKey(p.instanceId ?? '', p.itemId ?? '');
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => a.order - b.order || a.number - b.number);
    return map;
  });

  photosOf(instanceId: string | null, itemId: string | null): Photo[] {
    return this.photosByTarget().get(answerKey(instanceId ?? '', itemId ?? '')) ?? [];
  }

  photo(photoId: string): Photo | undefined {
    return this.photos().find((p) => p.id === photoId);
  }

  getBlob(blobId: string) {
    return this.repo.getBlob(blobId);
  }

  thumbUrl(photo: Photo): string | undefined {
    return this.thumbs().get(thumbKey(photo, this.numbers()));
  }

  /** Numéro affiché (ordre du rapport). */
  number(photo: Photo): number {
    return this.numbers().get(photo.id) ?? photo.number;
  }

  /** Annotations à dessiner : pastilles reliées avec le numéro courant de leur photo. */
  displayShapes(shapes: Photo['annotations']): Photo['annotations'] {
    return withPhotoNumbers(shapes, this.numbers()) as Photo['annotations'];
  }

  private async loadPhotos(): Promise<void> {
    const visit = this.visit();
    if (!visit) return;
    this.photos.set(await this.repo.getVisiblePhotos(visit.id));
    await this.loadThumbs();
  }

  /**
   * Crée les URL des vignettes manquantes (binaires lus à la demande). Une image annotée a sa vignette
   * redessinée avec ses annotations ; les URL devenues inutiles sont libérées.
   */
  private loadThumbs(): Promise<void> {
    // une seule passe à la fois : deux passes concurrentes perdraient des URL
    const run = this.thumbChain.then(() => this.refreshThumbs());
    this.thumbChain = run.catch(() => undefined);
    return run;
  }

  private async refreshThumbs(): Promise<void> {
    const map = new Map(this.thumbs());
    const used = new Set<string>();
    let changed = false;
    const numbers = this.numbers();
    for (const p of this.photos()) {
      const key = thumbKey(p, numbers);
      used.add(key);
      if (map.has(key)) continue;
      const blob = await this.repo.getBlob(p.blobId);
      if (!blob) continue;
      const shapes = withPhotoNumbers(p.annotations, numbers);
      const thumb = p.annotations.length ? await annotatedThumb(blob.thumb, shapes).catch(() => blob.thumb) : blob.thumb;
      map.set(key, URL.createObjectURL(thumb));
      changed = true;
    }
    for (const [key, url] of map) {
      if (used.has(key)) continue;
      URL.revokeObjectURL(url);
      map.delete(key);
      changed = true;
    }
    if (changed) this.thumbs.set(map);
  }

  /** Traitement d'image : une seule opération à la fois (mémoire de l'iPad). */
  private enqueueMedia<T>(task: () => Promise<T>): Promise<T | undefined> {
    this.mediaBusy.update((n) => n + 1);
    const run = this.mediaChain.then(task).catch((error) => {
      const quota = (error as Error)?.name === 'QuotaExceededError';
      this.dialogs.notify(quota ? "L'iPad n'a plus assez d'espace pour enregistrer cette image." : (error as Error).message, true);
      return undefined;
    }).finally(() => {
      this.mediaBusy.update((n) => n - 1);
      void this.storage.refresh();
    });
    this.mediaChain = run.then(() => undefined);
    return run;
  }

  private async savePhoto(target: MediaTarget, kind: Photo['kind'], data: ImportedPlan): Promise<Photo> {
    const photo = await this.repo.addPhoto(this.visit()!.id, { ...target, kind, ...data });
    this.photos.update((list) => [...list, photo]);
    await this.loadThumbs();
    return photo;
  }

  /** Photos prises ou choisies dans la photothèque, compressées une par une. */
  addImages(files: File[], target: MediaTarget, kind: 'photo' | 'plan' = 'photo'): Promise<(Photo | undefined)[]> {
    if (this.readOnly()) return Promise.resolve([]);
    return Promise.all(files.map((file) => this.enqueueMedia(async () => {
      const data = await compressImage(file, kind === 'plan' ? PLAN_OPTIONS : PHOTO_OPTIONS);
      return this.savePhoto(target, kind, data);
    })));
  }

  importPdf(file: File, target: MediaTarget): Promise<Photo | undefined> {
    if (this.readOnly()) return Promise.resolve(undefined);
    return this.enqueueMedia(async () => {
      const pdf = await openPdf(file);
      try {
        const page = pdf.pageCount > 1 ? await this.choosePdfPage(pdf) : 0;
        if (page === null) return undefined;
        return await this.savePhoto(target, 'plan', await pdf.importPage(page));
      } finally {
        await pdf.close();
      }
    });
  }

  addSketch(target: MediaTarget): Promise<Photo | undefined> {
    if (this.readOnly()) return Promise.resolve(undefined);
    return this.enqueueMedia(async () => this.savePhoto(target, 'sketch', await blankSketch()));
  }

  /** Point d'entrée des boutons photo : renvoie le croquis créé (à ouvrir dans l'annotateur). */
  async handleMedia(request: MediaRequest, target: MediaTarget): Promise<Photo | undefined> {
    switch (request.source) {
      case 'camera':
      case 'library':
        await this.askCaptions((await this.addImages(request.files ?? [], target, 'photo')).filter((p): p is Photo => !!p), target);
        return undefined;
      case 'plan-photo':
        await this.addImages(request.files ?? [], target, 'plan');
        return undefined;
      case 'pdf':
        return request.files?.[0] ? this.importPdf(request.files[0], target) : undefined;
      case 'sketch':
        return this.addSketch(target);
      case 'reference':
        await this.copyFromLibrary(target);
        return undefined;
    }
  }

  /**
   * Légende de chaque photo prise ou choisie (lot 7b, remarque 27) : préremplie avec le libellé de la question,
   * effacée à la première frappe. Garder le libellé n'enregistre rien : le rapport l'imprime de lui-même.
   */
  private async askCaptions(photos: Photo[], target: MediaTarget): Promise<void> {
    const label = this.targetLabel(target);
    for (const photo of photos) {
      const value = await this.dialogs.prompt(`Légende de la photo ${this.number(photo)}`, {
        initial: label, replaceOnType: true, cancelLabel: label ? 'Garder le libellé' : 'Passer',
      });
      const caption = value?.trim();
      if (caption && caption !== label) await this.updatePhoto(photo.id, { caption });
    }
  }

  /** Libellé d'un champ des conditions de visite (documents joints, lot 7c). */
  private visitFieldLabel(itemId: string | null): string {
    return (itemId ? this.template()?.visitFields.find((f) => f.id === itemId)?.label : undefined) ?? '';
  }

  /** Libellé de la question où l'image est ajoutée (vide hors question). */
  private targetLabel(target: MediaTarget): string {
    if (target.itemId === CONCLUSION_ITEM) return 'Conclusion';
    if (!target.instanceId) return this.visitFieldLabel(target.itemId);
    if (!target.itemId) return '';
    const instance = this.instance(target.instanceId);
    return (instance ? this.items(instance.sectionId).find((i) => i.id === target.itemId)?.label : undefined) ?? '';
  }

  photoViews(instanceId: string | null, itemId: string | null): PhotoView[] {
    return this.photosOf(instanceId, itemId).map((p) => this.toView(p));
  }

  toView(p: Photo): PhotoView {
    return {
      id: p.id, number: this.number(p), caption: p.caption, kind: p.kind, url: this.thumbUrl(p),
      annotated: p.annotations.length > 0, located: this.locatedIds().has(p.id),
    };
  }

  /** Libellé de l'emplacement d'une photo (« Bâtiment A — État des tuiles »). */
  photoLocation(p: Photo): string {
    if (p.itemId === CONCLUSION_ITEM) return 'Conclusion';
    if (!p.instanceId) return this.visitFieldLabel(p.itemId) || 'Visite';
    const instance = this.instance(p.instanceId);
    const item = instance ? this.items(instance.sectionId).find((i) => i.id === p.itemId) : undefined;
    const section = instance ? this.section(instance.sectionId) : undefined;
    const where = section?.repeatable ? instance?.label : section?.label;
    return [where ?? 'Fiche supprimée', item?.label].filter(Boolean).join(' — ');
  }

  /** Affiche les pages du PDF et attend le choix (null si annulé). */
  private choosePdfPage(pdf: PdfHandle): Promise<number | null> {
    return new Promise((resolve) => {
      const urls: string[] = [];
      const done = (page: number | null) => {
        this.pdfChoice.set(null);
        urls.forEach((u) => URL.revokeObjectURL(u));
        resolve(page);
      };
      this.pdfChoice.set({ pageCount: pdf.pageCount, thumbs: [], choose: done });
      // miniatures une à une, affichées au fur et à mesure
      void (async () => {
        for (let i = 0; i < pdf.pageCount && this.pdfChoice(); i++) {
          const url = URL.createObjectURL(await pdf.thumbnail(i, 300));
          urls.push(url);
          this.pdfChoice.update((c) => (c ? { ...c, thumbs: [...c.thumbs, url] } : c));
        }
      })().catch(() => undefined);
    });
  }

  /** Pivote ou recadre un plan non annoté : image et page vectorielle ensemble. */
  adjustPlan(photoId: string, transform: PlanTransform): Promise<Photo | undefined> {
    const visit = this.visit();
    if (!visit || this.readOnly()) return Promise.resolve(undefined);
    return this.enqueueMedia(async () => {
      const photo = this.photo(photoId);
      const blob = photo ? await this.repo.getBlob(photo.blobId) : undefined;
      if (!photo || !blob) throw new Error('Plan introuvable.');
      const raster = await transformRaster(blob.image, transform);
      const vector = blob.vector
        ? new Blob([(await transformVector(new Uint8Array(await blob.vector.arrayBuffer()), transform)).slice().buffer as ArrayBuffer], { type: 'application/pdf' })
        : undefined;
      const updated = await this.repo.replacePhotoImage(visit.id, photoId, { ...raster, ...(vector ? { vector } : {}) });
      this.photos.update((list) => list.map((p) => (p.id === photoId ? updated : p)));
      await this.loadThumbs();
      return updated;
    });
  }

  async updatePhoto(photoId: string, patch: PhotoPatch): Promise<Photo | undefined> {
    const visit = this.visit();
    if (!visit || this.readOnly()) return undefined;
    try {
      const updated = await this.repo.updatePhoto(visit.id, photoId, patch);
      this.photos.update((list) => list.map((p) => (p.id === photoId ? updated : p)));
      if (patch.annotations) void this.loadThumbs();
      return updated;
    } catch (error) {
      this.dialogs.notify((error as Error).message, true);
      return undefined;
    }
  }

  async deletePhoto(photoId: string): Promise<void> {
    const visit = this.visit();
    if (!visit) return;
    try {
      await this.repo.deletePhoto(visit.id, photoId);
      this.photos.update((list) => list.filter((p) => p.id !== photoId));
      void this.storage.refresh();
    } catch (error) {
      this.dialogs.notify((error as Error).message, true);
    }
  }

  async setLegend(legend: LegendEntry[]): Promise<void> {
    const project = this.project();
    if (!project) return;
    this.project.set({ ...project, legend });
    await this.repo.setLegend(project.id, legend);
  }

  // ---- champs du dossier et de la visite ------------------------------------

  async setProjectField(id: string, value: unknown): Promise<void> {
    const project = this.project();
    if (!project) return;
    this.project.set({ ...project, fields: { ...project.fields, [id]: value } });
    await this.data.repo.updateProjectFields(project.id, { [id]: value }).catch((e) => this.dialogs.notify(e.message, true));
  }

  async setVisitField(id: string, value: unknown): Promise<void> {
    const visit = this.visit();
    if (!visit || this.readOnly()) return;
    this.visit.set({ ...visit, fields: { ...visit.fields, [id]: value } });
    await this.repo.updateVisitFields(visit.id, { [id]: value }).catch((e) => this.dialogs.notify(e.message, true));
  }

  private conclusionTimer?: ReturnType<typeof setTimeout>;

  /** Conclusion : affichage immédiat, écriture après 400 ms sans frappe. */
  setConclusion(text: string): void {
    const visit = this.visit();
    if (!visit || this.readOnly()) return;
    this.visit.set({ ...visit, conclusion: text });
    this.pendingWrites.update((n) => n + 1);
    clearTimeout(this.conclusionTimer);
    this.conclusionTimer = setTimeout(() => {
      void this.repo.setConclusion(visit.id, text)
        .catch((e) => this.dialogs.notify(e.message, true))
        .finally(() => this.pendingWrites.update((n) => Math.max(0, n - 1)));
    }, 400);
  }

  // ---- instances ------------------------------------------------------------

  items(sectionId: string): ResolvedItem[] {
    const template = this.template();
    return template ? sectionItems(template, sectionId) : [];
  }

  section(sectionId: string): ResolvedSection | undefined {
    return this.template()?.sections.find((s) => s.id === sectionId);
  }

  instance(instanceId: string): SectionInstance | undefined {
    return this.visit()?.instances.find((i) => i.id === instanceId);
  }

  addInstance(sectionId: string, label: string) {
    return this.run(() => this.repo.addInstance(this.visit()!.id, sectionId, label));
  }

  renameInstance(instanceId: string, label: string) {
    return this.run(() => this.repo.renameInstance(this.visit()!.id, instanceId, label));
  }

  moveInstance(instanceId: string, delta: -1 | 1) {
    return this.run(() => this.repo.moveInstance(this.visit()!.id, instanceId, delta));
  }

  async duplicateInstance(instanceId: string, label: string) {
    const copy = await this.run(() => this.repo.duplicateInstance(this.visit()!.id, instanceId, label));
    if (copy) {
      const answers = await this.repo.getAnswers(this.visit()!.id);
      this.answers.set(new Map(answers.map((a) => [answerKey(a.instanceId, a.itemId), a])));
    }
    return copy;
  }

  async deleteInstance(instanceId: string) {
    await this.run(() => this.repo.deleteInstance(this.visit()!.id, instanceId));
    const map = new Map([...this.answers()].filter(([, a]) => a.instanceId !== instanceId));
    this.answers.set(map);
    await this.loadPhotos();
  }

  countPhotos(instanceId: string): Promise<number> {
    return this.repo.countPhotos(this.visit()!.projectId, instanceId);
  }

  // ---- statut et navigation -------------------------------------------------

  close() {
    return this.run(() => this.repo.closeVisit(this.visit()!.id));
  }

  reopen() {
    return this.run(() => this.repo.reopenVisit(this.visit()!.id));
  }

  saveCursor(cursor: VisitCursor): void {
    const visit = this.visit();
    if (!visit) return;
    visit.cursor = cursor; // pas de signal : n'affecte pas l'affichage
    void this.repo.setCursor(visit.id, cursor);
  }
}
