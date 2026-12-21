/** Recherche de pages : insensible à la casse et aux accents, sur le libellé et la description. */
export interface SearchablePage {
  path: string;
  label: string;
  description?: string;
}

export const normalizeSearch = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

export function searchPages<T extends SearchablePage>(items: readonly T[], term: string, limit = 4): T[] {
  const t = normalizeSearch(term);
  if (!t) return [];
  return items.filter((i) => normalizeSearch(i.label).includes(t) || normalizeSearch(i.description ?? "").includes(t)).slice(0, limit);
}
