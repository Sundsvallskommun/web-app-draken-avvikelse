import type { Label } from '@common/data-contracts/supportmanagement/data-contracts';
import type { SeenSupportErrand } from '@supportmanagement/services/support-errand-facts';
import { supportErrandRefusalMessage } from '@supportmanagement/services/support-errand-write-error';
import type { AxiosError } from 'axios';

import type {
  AvvikelseClassificationLabelTree,
  AvvikelseClassificationLegalBaseRule,
} from './avvikelse-classification-policy';
import type { InvestigationDocumentKey, InvestigationFormData } from './investigation-document';
import {
  applyAvvikelseGroupedClassificationSelection,
  type AvvikelseClassificationGroup,
  type AvvikelseGroupedClassificationModel,
  type AvvikelseGroupedClassificationUpdate,
  createAvvikelseGroupedClassificationModel,
  getAvvikelseGroupedClassificationSelection,
  getPersistedAvvikelseGroupedClassificationState,
} from './label-classification';
import {
  buildSupportInvestigationClassificationRequest,
  isSupportInvestigationClassificationConflict,
  saveSupportInvestigationClassification,
  type SupportInvestigationClassificationResponse,
} from './support-investigation-classification-service';
import {
  isSupportInvestigationAccessDenied,
  isSupportInvestigationDocumentConflict,
  type LoadedSupportInvestigationDocument,
  saveSupportInvestigationDocument,
} from './support-investigation-service';

export interface InvestigationClassificationDraft {
  readonly labels: Label[];
  readonly category: string;
  readonly type: string;
  readonly subType: string;
  readonly classificationHasSubTypes: boolean;
}

export interface PreparedInvestigationClassification {
  readonly model: AvvikelseGroupedClassificationModel;
  readonly update: AvvikelseGroupedClassificationUpdate;
}

interface PrepareClassificationInput {
  readonly required: boolean;
  /**
   * Whether this save marks the investigation finished. The errand's classification is what the
   * finished investigation is filed under, so it is demanded then - not on every draft in between,
   * the same way the schema asks nothing of a half-written document.
   */
  readonly completed: boolean;
  readonly canEditClassification: boolean;
  readonly dirty: boolean;
  readonly labelTree?: AvvikelseClassificationLabelTree;
  readonly labelStructure: readonly Label[] | undefined;
  readonly legalBases: readonly string[];
  readonly legalBaseRules: readonly AvvikelseClassificationLegalBaseRule[];
  readonly classificationGroups: readonly AvvikelseClassificationGroup[];
  readonly errandClassificationGroupPriority: readonly string[];
  readonly persistedClassification: InvestigationClassificationDraft;
  readonly triggerValidation: () => Promise<boolean>;
  readonly getDraft: () => InvestigationClassificationDraft;
}

const persistedClassificationError = (
  state: ReturnType<typeof getPersistedAvvikelseGroupedClassificationState>
): string | undefined => {
  if (state === 'known-valid' || state === 'legacy-unknown') return undefined;
  if (state === 'known-disallowed-legal-base') {
    return 'Den befintliga kategoriseringen stämmer inte med valda lagrum. Välj en giltig typ och underkategori för varje valt lagrum.';
  }
  if (state === 'known-missing-required-type')
    return 'Välj underkategori för varje valt lagrum innan utredningen sparas.';
  return 'Välj typ och underkategori för varje valt lagrum innan utredningen sparas.';
};

type PersistedClassificationInput = Pick<
  PrepareClassificationInput,
  | 'labelStructure'
  | 'legalBases'
  | 'legalBaseRules'
  | 'classificationGroups'
  | 'errandClassificationGroupPriority'
  | 'persistedClassification'
> &
  Readonly<{ labelTree: AvvikelseClassificationLabelTree }>;

const getPersistedClassificationState = ({
  labelStructure,
  labelTree,
  legalBases,
  legalBaseRules,
  classificationGroups,
  errandClassificationGroupPriority,
  persistedClassification,
}: PersistedClassificationInput) =>
  getPersistedAvvikelseGroupedClassificationState(
    labelStructure,
    labelTree,
    legalBases,
    persistedClassification,
    legalBaseRules,
    classificationGroups,
    errandClassificationGroupPriority
  );

/** The same prerequisite is shown before editing and enforced again before either save step. */
export function investigationClassificationWriteBlock({
  required,
  completed,
  canEditClassification,
  dirty,
  labelTree,
  ...persisted
}: Omit<PrepareClassificationInput, 'triggerValidation' | 'getDraft'>): string | undefined {
  if (!required || canEditClassification) return undefined;
  if (dirty) return 'Du saknar behörighet att spara ändrad kategorisering. Dina ändringar finns kvar på sidan.';
  // An untouched classification is only in the way once the investigation is marked finished.
  if (!completed) return undefined;
  if (!labelTree)
    return 'Kategoriseringen kan inte kontrolleras just nu. Försök igen när klassificeringsprofilen har laddats.';
  const state = getPersistedClassificationState({ ...persisted, labelTree });
  if (persistedClassificationError(state)) {
    return 'Dokumentet kräver en giltig kategorisering för valda lagrum. Du saknar behörighet att ändra kategoriseringen. Behåll lagrum som stämmer med kategoriseringen eller be en behörig handläggare att uppdatera den.';
  }
  return undefined;
}

export async function prepareInvestigationClassification({
  triggerValidation,
  getDraft,
  ...input
}: PrepareClassificationInput): Promise<PreparedInvestigationClassification | undefined> {
  const { required, completed, dirty, labelTree, labelStructure, legalBases, legalBaseRules } = input;
  if (!required) return undefined;
  const writeBlock = investigationClassificationWriteBlock(input);
  if (writeBlock) throw new Error(writeBlock);

  // A draft is saved as it stands. A classification the handler has edited is still written and
  // still has to be valid - what waits for the completion mark is the demand that one exists.
  if (!dirty && !completed) return undefined;

  if (!dirty && labelTree) {
    const persistedState = getPersistedClassificationState({ ...input, labelTree });
    const errorMessage = persistedClassificationError(persistedState);
    if (errorMessage) {
      await triggerValidation();
      throw new Error(errorMessage);
    }
    return undefined;
  }

  if (!dirty) return undefined;
  if (!labelTree) {
    throw new Error('Klassificeringsprofilens labelträd saknas. Ladda om sidan innan utredningen sparas.');
  }
  if (!(await triggerValidation())) {
    throw new Error('Välj typ och underkategori för varje valt lagrum innan utredningen sparas.');
  }

  const draft = getDraft();
  const model = createAvvikelseGroupedClassificationModel(
    labelStructure,
    labelTree,
    legalBases,
    legalBaseRules,
    input.classificationGroups,
    input.errandClassificationGroupPriority
  );
  const selections = getAvvikelseGroupedClassificationSelection(model, draft.labels, draft);

  return {
    model,
    update: applyAvvikelseGroupedClassificationSelection(model, draft.labels, selections),
  };
}

interface SaveDocumentStepInput {
  readonly errandId: string;
  readonly documentKey: InvestigationDocumentKey;
  readonly schemaId: string;
  readonly value: InvestigationFormData;
  readonly persisted: boolean;
  readonly etag?: string;
  readonly documentDirty: boolean;
  readonly classificationDirty: boolean;
  readonly documentSavedPendingClassification: boolean;
}

export async function saveInvestigationDocumentStep({
  errandId,
  documentKey,
  schemaId,
  value,
  persisted,
  etag,
  documentDirty,
  classificationDirty,
  documentSavedPendingClassification,
}: SaveDocumentStepInput): Promise<LoadedSupportInvestigationDocument | undefined> {
  const mustCreateDocumentBeforeClassification = !persisted && classificationDirty;
  const shouldWriteDocument = documentDirty || mustCreateDocumentBeforeClassification;
  if (documentSavedPendingClassification || !shouldWriteDocument) return undefined;

  // The document's own ETag is its precondition; the errand around it has nothing to do with it.
  return saveSupportInvestigationDocument(errandId, documentKey, { schemaId, value }, etag);
}

interface SaveClassificationStepInput {
  readonly errandId: string;
  readonly documentKey: InvestigationDocumentKey;
  readonly prepared?: PreparedInvestigationClassification;
  /** The errand as the handler saw it; the classification they changed is checked against it. */
  readonly seen: SeenSupportErrand | undefined;
  readonly documentETag: string | undefined;
}

export async function saveInvestigationClassificationStep({
  errandId,
  documentKey,
  prepared,
  seen,
  documentETag,
}: SaveClassificationStepInput): Promise<SupportInvestigationClassificationResponse | undefined> {
  if (!prepared) return undefined;
  const request = buildSupportInvestigationClassificationRequest(prepared.update, seen, documentKey, documentETag);
  return saveSupportInvestigationClassification(errandId, request);
}

/**
 * What the handler calls the document, capitalised for the start of a sentence. The investigation
 * wording is the default; the decision tab passes its own.
 */
export interface InvestigationDocumentWording {
  readonly noun: string;
  readonly kind: string;
}

export const investigationDocumentWording: InvestigationDocumentWording = Object.freeze({
  noun: 'Utredningen',
  kind: 'utredningsdokumentet',
});

export const decisionDocumentWording: InvestigationDocumentWording = Object.freeze({
  noun: 'Beslutet',
  kind: 'beslutsdokumentet',
});

/** The step of a save that failed: writing the document, or the classification saved with it. */
export type InvestigationSaveStep = 'document' | 'classification';

interface SaveErrorMessageInput {
  readonly error: unknown;
  readonly failedStep: InvestigationSaveStep;
  readonly documentSavedForClassification: boolean;
  readonly classificationDirty: boolean;
  readonly classificationRequired: boolean;
  readonly wording?: InvestigationDocumentWording;
}

/**
 * What the handler is told when a save failed. A conflict - somebody else changed what was written first - is never
 * resolved by saving again over it: the message says what was saved and what was not, and that the change is made
 * anew once the errand is reloaded, which throws away what is on the page. A refusal (422) says why in the BFF's own
 * words, after what was not saved.
 */
export function investigationSaveErrorMessage({
  error,
  failedStep,
  documentSavedForClassification,
  classificationDirty,
  classificationRequired,
  wording = investigationDocumentWording,
}: SaveErrorMessageInput): string {
  if (isSupportInvestigationAccessDenied(error)) {
    return `Support Management nekade åtkomst till det här ${wording.kind}.`;
  }
  if (failedStep === 'classification' && isSupportInvestigationClassificationConflict(error)) {
    const unsaved = documentSavedForClassification
      ? `${wording.noun} har sparats, men inte kategoriseringen`
      : 'Kategoriseringen sparades inte';
    return `${unsaved}: någon annan har ändrat ärendets klassificering sedan du öppnade det. Notera dina val, ladda om ärendet och gör om kategoriseringen.`;
  }
  if (failedStep === 'document' && isSupportInvestigationDocumentConflict(error)) {
    const alsoUnsaved = classificationDirty ? ' Inte heller kategoriseringen sparades.' : '';
    return `${wording.noun} sparades inte: någon annan har ändrat ${wording.kind} sedan du öppnade det.${alsoUnsaved} Kopiera det du vill behålla, ladda om ärendet och gör om ändringarna.`;
  }
  const refusal = supportErrandRefusalMessage(error);
  if (refusal && failedStep === 'classification') {
    const unsaved = documentSavedForClassification
      ? `${wording.noun} har sparats, men inte kategoriseringen.`
      : 'Kategoriseringen sparades inte.';
    return `${unsaved} ${refusal}`;
  }
  if (refusal) return `${wording.noun} sparades inte. ${refusal}`;
  if (documentSavedForClassification && classificationDirty) {
    return `${wording.noun} har sparats, men ärendets klassificering kunde inte synkroniseras. Försök igen; nästa försök uppdaterar bara klassificeringen.`;
  }

  const apiMessage = (error as AxiosError<{ message?: string }>).response?.data?.message;
  if (apiMessage) return apiMessage;
  if (error instanceof Error) return error.message;
  if (classificationRequired && classificationDirty) {
    return 'Ärendets klassificering kunde inte sparas. Dina ändringar finns kvar och du kan försöka igen.';
  }
  return `${wording.noun} kunde inte sparas. Dina ändringar finns kvar och du kan försöka igen.`;
}
