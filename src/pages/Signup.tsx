import { LoaderCircle, MailCheck, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { AuthShell, passwordIssues } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { env } from "@/config/env";
import { useAuth } from "@/providers/AuthProvider";

export default function Signup() {
  const { session, signUp } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [adult, setAdult] = useState(false);
  const [terms, setTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  if (session) return <Navigate to="/" replace />;
  if (!env.isSupabaseConfigured) return <Navigate to="/connexion" replace />;

  const issues = passwordIssues(password);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fullName.trim() || !email.trim()) return setError("Renseignez votre nom et votre adresse e-mail.");
    if (issues.length) return setError(`Mot de passe : ${issues.join(", ")}.`);
    if (password !== confirm) return setError("Les deux mots de passe ne correspondent pas.");
    if (!adult) return setError("GermySoft-Predict est réservé aux personnes majeures.");
    if (!terms) return setError("Acceptez les conditions d'utilisation et la politique de confidentialité pour continuer.");
    setSubmitting(true);
    const res = await signUp({ email: email.trim(), password, fullName: fullName.trim() });
    setSubmitting(false);
    if (res.error) setError(res.error);
    else if (res.needsConfirmation) setSentTo(email.trim());
  };

  if (sentTo) {
    return (
      <AuthShell title="Confirmez votre adresse e-mail">
        <div className="flex gap-3 rounded-lg border border-success/30 bg-success/[0.06] p-4 text-sm">
          <MailCheck className="mt-0.5 size-5 shrink-0 text-success" />
          <p>
            Un lien de confirmation a été envoyé à <span className="font-medium">{sentTo}</span>. Ouvrez-le pour activer votre compte, puis
            connectez-vous.
          </p>
        </div>
        <p className="mt-4 text-[13px] text-muted-foreground">Rien reçu après quelques minutes ? Vérifiez vos courriers indésirables.</p>
        <Button asChild variant="secondary" className="mt-6 w-full">
          <Link to="/connexion">Aller à la connexion</Link>
        </Button>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Créer un compte" subtitle="Accès gratuit à l'offre Free. Aucune carte bancaire demandée.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <div className="space-y-1.5">
          <label htmlFor="fullName" className="text-sm font-medium">
            Nom complet
          </label>
          <Input
            id="fullName"
            autoComplete="name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            maxLength={80}
            disabled={submitting}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-sm font-medium">
            Adresse e-mail
          </label>
          <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={submitting} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="password" className="text-sm font-medium">
            Mot de passe
          </label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
            aria-describedby="pw-hint"
          />
          <p id="pw-hint" className="text-[12px] text-muted-foreground">
            {password && issues.length ? `Encore requis : ${issues.join(", ")}.` : "8 caractères minimum, avec au moins une lettre et un chiffre."}
          </p>
        </div>
        <div className="space-y-1.5">
          <label htmlFor="confirm" className="text-sm font-medium">
            Confirmer le mot de passe
          </label>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            disabled={submitting}
          />
        </div>

        <fieldset className="space-y-2.5 pt-1">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} className="mt-0.5 size-4 accent-[#2563EB]" />
            <span>Je certifie avoir au moins 18 ans.</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 size-4 accent-[#2563EB]" />
            <span>
              J'accepte les{" "}
              <Link to="/conditions" target="_blank" className="underline underline-offset-2">
                conditions générales
              </Link>{" "}
              et la{" "}
              <Link to="/confidentialite" target="_blank" className="underline underline-offset-2">
                politique de confidentialité
              </Link>
              , et je comprends que les probabilités affichées ne garantissent aucun gain.
            </span>
          </label>
        </fieldset>

        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting ? <LoaderCircle className="animate-spin" /> : <UserPlus />}
          {submitting ? "Création du compte…" : "Créer mon compte"}
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-muted-foreground">
        Déjà inscrit ?{" "}
        <Link to="/connexion" className="font-medium text-link underline underline-offset-4 hover:no-underline">
          Se connecter
        </Link>
      </p>
    </AuthShell>
  );
}
