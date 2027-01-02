import { stripControlChars } from '../syllabus-import/sanitize-untrusted-text';
import type { QuestionFormat } from './question-bank.types';
import {
  FORBIDDEN_PROTO_KEYS,
  type NormalizedQuestionTaxonomy,
  type TaxonomyAlias,
  type TaxonomyDimension,
} from './taxonomy.types';

export interface TaxonomyAliasTarget {
  readonly canonicalKey: string;
  readonly displayLabel: string;
}

export const DEFAULT_BOARD_ALIASES: Readonly<Record<string, TaxonomyAliasTarget>> = {
  cespe: { canonicalKey: 'cebraspe', displayLabel: 'CEBRASPE' },
  'cespe-unb': { canonicalKey: 'cebraspe', displayLabel: 'CEBRASPE' },
  'cespe-cebraspe': { canonicalKey: 'cebraspe', displayLabel: 'CEBRASPE' },
  'cebraspe-cespe': { canonicalKey: 'cebraspe', displayLabel: 'CEBRASPE' },
  cebraspe: { canonicalKey: 'cebraspe', displayLabel: 'CEBRASPE' },
  fgv: { canonicalKey: 'fgv', displayLabel: 'FGV' },
  'fundacao-getulio-vargas': { canonicalKey: 'fgv', displayLabel: 'FGV' },
  'fundacao-getulio-vargas-fgv': { canonicalKey: 'fgv', displayLabel: 'FGV' },
  fcc: { canonicalKey: 'fcc', displayLabel: 'FCC' },
  'fundacao-carlos-chagas': { canonicalKey: 'fcc', displayLabel: 'FCC' },
  vunesp: { canonicalKey: 'vunesp', displayLabel: 'VUNESP' },
  'fundacao-vunesp': { canonicalKey: 'vunesp', displayLabel: 'VUNESP' },
  idecan: { canonicalKey: 'idecan', displayLabel: 'IDECAN' },
  quadrix: { canonicalKey: 'quadrix', displayLabel: 'QUADRIX' },
  iades: { canonicalKey: 'iades', displayLabel: 'IADES' },
  cesgranrio: { canonicalKey: 'cesgranrio', displayLabel: 'CESGRANRIO' },
  'fundacao-cesgranrio': { canonicalKey: 'cesgranrio', displayLabel: 'CESGRANRIO' },
  'instituto-aocp': { canonicalKey: 'instituto-aocp', displayLabel: 'Instituto AOCP' },
  aocp: { canonicalKey: 'instituto-aocp', displayLabel: 'Instituto AOCP' },
  ibfc: { canonicalKey: 'ibfc', displayLabel: 'IBFC' },
  fepese: { canonicalKey: 'fepese', displayLabel: 'FEPESE' },
};

export const DEFAULT_AGENCY_ALIASES: Readonly<Record<string, TaxonomyAliasTarget>> = {
  pf: { canonicalKey: 'pf', displayLabel: 'PF' },
  'policia-federal': { canonicalKey: 'pf', displayLabel: 'PF' },
  prf: { canonicalKey: 'prf', displayLabel: 'PRF' },
  'policia-rodoviaria-federal': { canonicalKey: 'prf', displayLabel: 'PRF' },
  tcu: { canonicalKey: 'tcu', displayLabel: 'TCU' },
  'tribunal-de-contas-da-uniao': { canonicalKey: 'tcu', displayLabel: 'TCU' },
  inss: { canonicalKey: 'inss', displayLabel: 'INSS' },
  rfb: { canonicalKey: 'rfb', displayLabel: 'Receita Federal' },
  'receita-federal': { canonicalKey: 'rfb', displayLabel: 'Receita Federal' },
  'receita-federal-do-brasil': { canonicalKey: 'rfb', displayLabel: 'Receita Federal' },
};

const DANGEROUS_HTML_TAG_REGEX =
  /<\s*\/?\s*(?:script|iframe|object|embed|svg|math|style|link|meta|base|form|input|button|textarea|select|video|audio|source|body|html|head)\b/i;
const DANGEROUS_EVENT_ATTR_REGEX = /<\s*[a-z][^>]*\bon[a-z]+\s*=/i;
const DANGEROUS_IMG_URI_REGEX = /<\s*img\b[^>]*\b(?:src\s*=\s*['"]?\s*(?:javascript|vbscript|data)\s*:|onerror\s*=)/i;
const DANGEROUS_URI_SCHEME_REGEX = /\b(?:javascript|vbscript)\s*:|\bdata\s*:\s*text\/html/i;

const TRF_FULL_NAME_REGEX = /^tribunal-regional-federal-da-(\d+)(?:a|o)?-regiao$/;
const TRF_SHORT_REGION_REGEX = /^trf-(\d+)(?:a|o)?-regiao$/;
const TRT_FULL_NAME_REGEX = /^tribunal-regional-do-trabalho-da-(\d+)(?:a|o)?-regiao$/;
const TRT_SHORT_REGION_REGEX = /^trt-(\d+)(?:a|o)?-regiao$/;

export function cleanDisplayLabel(raw: string): string {
  return stripControlChars(raw).replace(/\s+/g, ' ').trim();
}

export function normalizeTaxonomyToken(raw: string): string {
  return stripControlChars(raw)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

export function hasDangerousHtmlOrScript(raw: string): boolean {
  return (
    DANGEROUS_HTML_TAG_REGEX.test(raw) ||
    DANGEROUS_EVENT_ATTR_REGEX.test(raw) ||
    DANGEROUS_IMG_URI_REGEX.test(raw) ||
    DANGEROUS_URI_SCHEME_REGEX.test(raw)
  );
}

export function containsForbiddenPrototypeKey(value: unknown, seen = new WeakSet<object>()): boolean {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);

  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      return true;
    }
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsForbiddenPrototypeKey(item, seen)) {
        return true;
      }
    }
    return false;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (containsForbiddenPrototypeKey(record[key], seen)) {
      return true;
    }
  }
  return false;
}

export interface ResolveTaxonomyInput {
  readonly board: string;
  readonly agency: string;
  readonly role: string;
  readonly year: number;
  readonly subject?: string | undefined;
  readonly topic?: string | undefined;
}

export interface ResolveTaxonomyOptions {
  readonly accountId?: string;
  readonly aliases?: readonly TaxonomyAlias[];
}

function findCustomAlias(
  dimension: TaxonomyDimension,
  aliasKey: string,
  options?: ResolveTaxonomyOptions,
): TaxonomyAlias | undefined {
  if (!options?.aliases || options.aliases.length === 0) {
    return undefined;
  }
  for (const alias of options.aliases) {
    if (alias.deletedAt) {
      continue;
    }
    if (options.accountId !== undefined && alias.accountId !== options.accountId) {
      continue;
    }
    if (alias.dimension === dimension && normalizeTaxonomyToken(alias.aliasKey) === aliasKey) {
      return alias;
    }
  }
  return undefined;
}

function resolveDefaultAgencyTarget(token: string): TaxonomyAliasTarget | undefined {
  const direct = DEFAULT_AGENCY_ALIASES[token];
  if (direct) {
    return direct;
  }
  const trfFull = TRF_FULL_NAME_REGEX.exec(token) ?? TRF_SHORT_REGION_REGEX.exec(token);
  if (trfFull?.[1]) {
    const region = trfFull[1];
    return { canonicalKey: `trf-${region}`, displayLabel: `TRF-${region}` };
  }
  const trtFull = TRT_FULL_NAME_REGEX.exec(token) ?? TRT_SHORT_REGION_REGEX.exec(token);
  if (trtFull?.[1]) {
    const region = trtFull[1];
    return { canonicalKey: `trt-${region}`, displayLabel: `TRT-${region}` };
  }
  return undefined;
}

function resolveDimensionValue(
  dimension: TaxonomyDimension,
  rawLabel: string,
  options?: ResolveTaxonomyOptions,
): { readonly label: string; readonly key: string } {
  const cleanedLabel = cleanDisplayLabel(rawLabel);
  const rawToken = normalizeTaxonomyToken(cleanedLabel);

  const custom = findCustomAlias(dimension, rawToken, options);
  if (custom) {
    return {
      key: normalizeTaxonomyToken(custom.canonicalKey) || rawToken,
      label: cleanDisplayLabel(custom.displayLabel) || cleanedLabel,
    };
  }

  if (dimension === 'board') {
    const preset = DEFAULT_BOARD_ALIASES[rawToken];
    if (preset) {
      return { key: preset.canonicalKey, label: preset.displayLabel };
    }
  }

  if (dimension === 'agency') {
    const preset = resolveDefaultAgencyTarget(rawToken);
    if (preset) {
      return { key: preset.canonicalKey, label: cleanedLabel || preset.displayLabel };
    }
  }

  return { key: rawToken, label: cleanedLabel };
}

export function resolveTaxonomyKeys(
  input: ResolveTaxonomyInput,
  options?: ResolveTaxonomyOptions,
): NormalizedQuestionTaxonomy {
  const boardResolved = resolveDimensionValue('board', input.board, options);
  const agencyResolved = resolveDimensionValue('agency', input.agency, options);
  const roleResolved = resolveDimensionValue('role', input.role, options);

  const subjectKey =
    typeof input.subject === 'string' && input.subject.trim().length > 0
      ? resolveDimensionValue('subject', input.subject, options).key
      : undefined;
  const topicKey =
    typeof input.topic === 'string' && input.topic.trim().length > 0
      ? resolveDimensionValue('topic', input.topic, options).key
      : undefined;

  return {
    board: boardResolved.label,
    boardKey: boardResolved.key,
    agency: agencyResolved.label,
    agencyKey: agencyResolved.key,
    role: roleResolved.label,
    roleKey: roleResolved.key,
    year: input.year,
    ...(subjectKey ? { subjectKey } : {}),
    ...(topicKey ? { topicKey } : {}),
  };
}

export function buildExamPackageCanonicalKey(
  taxonomy: Pick<NormalizedQuestionTaxonomy, 'boardKey' | 'agencyKey' | 'year' | 'roleKey'>,
  format: QuestionFormat,
): string {
  return [
    taxonomy.boardKey,
    taxonomy.agencyKey,
    String(taxonomy.year),
    taxonomy.roleKey,
    format,
  ].join('|');
}
