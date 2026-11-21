import { KeyRound, LoaderCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AuthShell, passwordIssues } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/providers/AuthProvider";

/** Écran atteint via le lien « mot de passe oublié » envoyé par Supabase. */
export default function ResetPassword() {
  const { session, passwordRecovery, updatePassword, loading } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canReset = passwordRecovery || session?.mode === "live";
  const issues = passwordIssues(password);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (issues.length) return setError(`Mot de passe : ${issues.join(", ")}.`);
    if (password !== confirm) return setError("Les deux mots de passe ne correspondent pas.");
    setSubmitting(true);
    const res = await updatePassword(password);
    setSubmitting(false);
    if (res.error) return setError(res.error);
    toast.success("Mot de passe mis à jour");
    navigate("/", { replace: true });
  };

  if (loading)
    return (
      <AuthShell title="Nouveau mot de passe" subtitle="Vérification du lien…">
        {null}
      </AuthShell>
    );

  if (!canReset) {
    return (
      <AuthShell title="Lien invalide ou expiré" subtitle="Ce lien de réinitialisation n'est plus valable.">
        <p className="text-sm text-muted-foreground">Demandez un nouveau lien depuis l'écran de connexion, avec « Mot de passe oublié ? ».</p>
        <Button asChild variant="secondary" className="mt-6 w-full">
          <Link to="/connexion">Retour à la connexion</Link>
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Nouveau mot de passe" subtitle="Choisissez un mot de passe que vous n'utilisez pas ailleurs.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="password" className="text-sm font-medium">
            Nouveau mot de passe
          </label>
          <Input id="password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="text-[12px] text-muted-foreground">
            {password && issues.length ? `Encore requis : ${issues.join(", ")}.` : "8 caractères minimum, avec au moins une lettre et un chiffre."}
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="confirm" className="text-sm font-medium">
            Confirmer
          </label>
          <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? <LoaderCircle className="animate-spin" /> : <KeyRound />}
          {submitting ? "Enregistrement…" : "Enregistrer le mot de passe"}
        </Button>
      </form>
    </AuthShell>
  );
}
