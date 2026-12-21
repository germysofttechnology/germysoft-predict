import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useMatchNote } from "@/hooks/useMatchNote";
import { NOTE_MAX_LENGTH, validateNote } from "@/lib/notes/note";
import { formatDateTime } from "@/lib/format";
import { useAuth } from "@/providers/AuthProvider";

/** Note personnelle sur une rencontre, visible seulement par son auteur. */
export function MatchNoteEditor({ matchId }: { matchId: string }) {
  const { session } = useAuth();
  const mode = session?.mode === "live" ? "live" : session?.mode === "demo" ? "demo" : null;
  const { note, isLoading, save, remove } = useMatchNote(mode, matchId);
  const [draft, setDraft] = useState("");

  useEffect(() => {
    setDraft(note?.body ?? "");
  }, [note?.body, matchId]);

  if (mode === null) {
    return (
      <div className="border-t px-6 py-4">
        <h3 className="text-sm font-semibold">Note personnelle</h3>
        <p className="mt-1 text-sm text-muted-foreground">Connectez-vous pour écrire une note sur cette rencontre.</p>
      </div>
    );
  }

  const unchanged = draft.trim() === (note?.body ?? "");
  const check = validateNote(draft);

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!check.ok) return toast.error(check.message);
    save.mutate(check.value, {
      onSuccess: () => toast.success("Note enregistrée."),
      onError: (e) => toast.error(e.message),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3 border-t px-6 py-4">
      <div>
        <h3 className="text-sm font-semibold">Note personnelle</h3>
        <p className="text-xs text-muted-foreground">
          Visible seulement par vous.{mode === "demo" ? " Démonstration : la note reste en mémoire." : ""}
          {note?.updatedAt ? ` Dernière modification ${formatDateTime(note.updatedAt)}.` : ""}
        </p>
      </div>
      <label htmlFor={`note-${matchId}`} className="sr-only">
        Votre note sur cette rencontre
      </label>
      <textarea
        id={`note-${matchId}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        maxLength={NOTE_MAX_LENGTH}
        rows={3}
        disabled={isLoading}
        placeholder="Ex. : blessure annoncée à vérifier avant le coup d'envoi"
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs tabular text-muted-foreground" aria-live="polite">
          {draft.length} / {NOTE_MAX_LENGTH}
        </span>
        <div className="flex gap-2">
          {note && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => remove.mutate(undefined, { onError: (e) => toast.error(e.message) })}
              disabled={remove.isPending}
            >
              Supprimer la note
            </Button>
          )}
          <Button type="submit" size="sm" disabled={save.isPending || unchanged || !check.ok}>
            Enregistrer
          </Button>
        </div>
      </div>
    </form>
  );
}
