import { normalizeSlugKey } from '../syllabus/syllabus.types';

export function normalizeKey(value: string): string {
  return normalizeSlugKey(value);
}
