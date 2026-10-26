import type {
  IafVofInvestigationClassificationOwnerSelection,
  IafVofInvestigationClassificationPolicy,
} from '@/config/iaf-vof-investigation-classification';
import { normalizeSupportManagementResourcePath } from '@/config/supportmanagement-path';
import { HttpException } from '@/exceptions/HttpException';

import { JsonObject } from './schema-bound-json.service';

interface RequestedClassification {
  readonly category: string;
  readonly type: string;
}

const readJsonPointer = (value: JsonObject, pointer: string): unknown =>
  pointer
    .slice(1)
    .split('/')
    .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce<unknown>(
      (current, segment) =>
        typeof current === 'object' && current !== null && !Array.isArray(current)
          ? (current as Readonly<Record<string, unknown>>)[segment]
          : undefined,
      value,
    );

/**
 * Enforces the policy-owned legal-base invariant at the backend write boundary, and returns the
 * classification group of each requested classification, in request order.
 * Metadata still resolves the complete CATEGORY path; this rule decides which owning category paths
 * the exact versioned document allows. Every group one of its legal bases belongs to is classified
 * exactly once - no group is left out, and none is classified twice.
 */
export const assertSupportInvestigationClassificationContext = (
  policy: IafVofInvestigationClassificationPolicy,
  owner: IafVofInvestigationClassificationOwnerSelection,
  documentKey: string,
  documentValue: JsonObject,
  classifications: readonly RequestedClassification[],
): string[] => {
  if (documentKey !== owner.documentKey) {
    throw new HttpException(422, 'Det här dokumentet bestämmer inte ärendets kategorisering.');
  }

  const rawLegalBases = readJsonPointer(documentValue, policy.legalBasesPointer);
  if (!Array.isArray(rawLegalBases) || rawLegalBases.length === 0 || rawLegalBases.some(value => typeof value !== 'string')) {
    throw new HttpException(422, 'Välj minst ett lagrum innan kategoriseringen sparas.');
  }

  const normalizedLegalBases = (rawLegalBases as string[]).map(legalBase => legalBase.trim().toUpperCase());
  if (new Set(normalizedLegalBases).size !== normalizedLegalBases.length) {
    throw new HttpException(422, 'Dokumentet anger samma lagrum flera gånger.');
  }

  // LEX chooses which of SoL and LSS a reported misconduct falls under; HSL is not a lex Sarah legal base.
  if (owner.mode === 'reported-misconduct') {
    const allowedLegalBases = new Set(policy.reportedMisconductLegalBases.map(legalBase => legalBase.trim().toUpperCase()));
    if (normalizedLegalBases.some(legalBase => !allowedLegalBases.has(legalBase))) {
      throw new HttpException(422, 'Ett missförhållande utreds enligt SoL eller LSS, aldrig enligt HSL.');
    }
  }

  const rules = new Map(policy.legalBaseRules.map(rule => [rule.legalBase.toUpperCase(), rule]));
  const groupByLegalBase = new Map(
    policy.classificationGroups.flatMap(group => group.legalBases.map(legalBase => [legalBase.trim().toUpperCase(), group.key] as const)),
  );
  // The group each category the document's legal bases allow is chosen in.
  const groupByAllowedCategory = new Map<string, string>();
  for (const [index, normalizedLegalBase] of normalizedLegalBases.entries()) {
    const rule = rules.get(normalizedLegalBase);
    const group = groupByLegalBase.get(normalizedLegalBase);
    if (!rule || !group) {
      throw new HttpException(422, `Lagrummet ${(rawLegalBases as string[])[index]} stöds inte.`);
    }
    rule.allowedClassificationCategories.forEach(category => groupByAllowedCategory.set(normalizeSupportManagementResourcePath(category), group));
  }

  const groups = classifications.map(classification => {
    const group = groupByAllowedCategory.get(normalizeSupportManagementResourcePath(classification.category));
    if (!group) {
      throw new HttpException(422, 'Kategoriseringen stämmer inte med valda lagrum.');
    }
    return group;
  });
  if (new Set(groups).size !== groups.length) {
    throw new HttpException(422, 'Välj bara en kategorisering per lagrumsgrupp.');
  }
  if ([...new Set(groupByAllowedCategory.values())].some(group => !groups.includes(group))) {
    throw new HttpException(422, 'Välj en kategorisering för varje valt lagrum.');
  }
  return groups;
};

/**
 * Which of the requested classifications fills the errand's own classification field, which holds only
 * one: the one in the group the policy ranks first. The others are kept as labels.
 */
export const selectErrandClassificationIndex = (
  policy: Pick<IafVofInvestigationClassificationPolicy, 'errandClassificationGroupPriority'>,
  groups: readonly string[],
): number => {
  const rank = (group: string) => {
    const index = policy.errandClassificationGroupPriority.indexOf(group);
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  return groups.reduce((best, group, index) => (rank(group) < rank(groups[best]) ? index : best), 0);
};
