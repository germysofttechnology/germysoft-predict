export const NOTE_MAX_LENGTH = 1000;

export type NoteResult = { ok: true; value: string } | { ok: false; message: string };

/** Valide une note : texte non vide après découpage, 1000 caractères au plus (même borne que la base). */
export function validateNote(raw: string): NoteResult {
  const value = raw.trim();
  if (!value) return { ok: false, message: "La note est vide." };
  if (value.length > NOTE_MAX_LENGTH) return { ok: false, message: `La note ne peut pas dépasser ${NOTE_MAX_LENGTH} caractères.` };
  return { ok: true, value };
}
