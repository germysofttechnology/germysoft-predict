import { Eye, EyeOff, FlaskConical, KeyRound, LoaderCircle, Plug, ShieldCheck } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Logo } from "@/components/brand/Logo";
import { LegalLinks } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { env } from "@/config/env";
import { brand } from "@/config/brand";
import { useAuth } from "@/providers/AuthProvider";
import { DEMO_LEAGUES } from "@/services/demo/catalog";
import { footballMarkets } from "@/lib/stats/poisson";
import { cn } from "@/lib/utils";

/** Ruban de probabilités : chaque barre = répartition 1X2 calculée d'un match fictif. */
function ProbabilityRibbon() {
  const bars = useMemo(() => {
    const out: { home: number; draw: number; away: number }[] = [];
    for (const l of DEMO_LEAGUES) {
      for (let i = 0; i < l.teams.length; i++) {
        const h = l.teams[i];
        const a = l.teams[(i + 3) % l.teams.length];
        if (h.id === a.id) continue;
        out.push(footballMarkets(l.baseHome * h.attack * a.defense, l.baseAway * a.attack * h.defense));
      }
    }
    return out.slice(0, 36);
  }, []);
  return (
    <figure>
      <div className="flex h-36 items-end gap-[5px]" aria-hidden>
        {bars.map((p, i) => (
          <div
            key={i}
            className="flex h-full w-full origin-bottom animate-bar-rise flex-col gap-[2px] overflow-hidden rounded-[3px]"
            style={{ animationDelay: `${i * 28}ms` }}
          >
            <div className="bg-outcome-home" style={{ height: `${p.home * 100}%` }} />
            <div className="bg-outcome-draw" style={{ height: `${p.draw * 100}%` }} />
            <div className="bg-outcome-away" style={{ height: `${p.away * 100}%` }} />
          </div>
        ))}
      </div>
      <figcaption className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-[#8A97AD]">
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-outcome-home" aria-hidden /> Domicile
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-outcome-draw" aria-hidden /> Nul
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="size-2 rounded-full bg-outcome-away" aria-hidden /> Extérieur
        </span>
        <span className="basis-full text-[#66738A]">Chaque barre répartit un match fictif selon le modèle de Poisson.</span>
      </figcaption>
    </figure>
  );
}

export default function Login() {
  const { session, signIn, enterDemo, requestPasswordReset, passwordRecovery } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (passwordRecovery) return <Navigate to="/reinitialisation" replace />;
  if (session) return <Navigate to={from} replace />;

  const configured = env.isSupabaseConfigured;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email || !password) {
      setError("Saisissez votre adresse e-mail et votre mot de passe.");
      return;
    }
    setSubmitting(true);
    const { error: err } = await signIn(email, password);
    setSubmitting(false);
    if (err) setError(err);
    else navigate(from, { replace: true });
  };

  const onResetPassword = async () => {
    setError(null);
    if (!email) {
      setError("Saisissez d'abord votre adresse e-mail pour recevoir le lien de réinitialisation.");
      return;
    }
    const { error: err } = await requestPasswordReset(email);
    if (err) setError(err);
    else toast.success("Lien de réinitialisation envoyé", { description: `Si un compte existe pour ${email}, un e-mail vient de partir.` });
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      {/* Panneau de marque */}
      <section className="relative hidden overflow-hidden border-r bg-[#0B1220] text-[#E6ECF5] lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35]"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(37,99,235,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(37,99,235,0.08) 1px, transparent 1px)",
            backgroundSize: "48px 48px",
            maskImage: "radial-gradient(ellipse at 30% 40%, black 30%, transparent 75%)",
          }}
        />
        <Logo className="relative [&_.text-muted-foreground]:text-[#8A97AD]" />

        <div className="relative max-w-xl">
          <h1 className="text-[64px] leading-[0.98] tracking-[-0.035em] xl:text-[76px]">
            <span className="block font-light text-[#E6ECF5]/70">{brand.tagline[0]}</span>
            <span className="block font-normal text-[#E6ECF5]/85">{brand.tagline[1]}</span>
            <span className="block font-semibold">{brand.tagline[2]}</span>
          </h1>
          <p className="mt-6 max-w-md text-[15px] leading-relaxed text-[#8A97AD]">
            Des probabilités calculées, comparées entre plusieurs modèles et vérifiées après chaque match. Pour décider avec des chiffres, pas avec
            des promesses.
          </p>
        </div>

        <div className="relative [&_figcaption]:text-[#8A97AD]">
          <ProbabilityRibbon />
        </div>
      </section>

      {/* Formulaire */}
      <section className="flex flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-[400px]">
          <Logo className="mb-10 lg:hidden" />
          <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.02em]">Connexion</h2>
          <p className="mt-2 text-[15px] text-muted-foreground">Accédez à vos analyses, favoris et alertes.</p>

          {!configured && (
            <div className="mt-6 flex gap-3 rounded-lg border border-warning/30 bg-warning/[0.06] p-3.5 text-[13px]">
              <Plug className="mt-0.5 size-4 shrink-0 text-warning" />
              <div>
                <p className="font-medium">Configuration requise</p>
                <p className="mt-0.5 text-muted-foreground">
                  {env.isPreview
                    ? "Cet aperçu est hébergé dans un environnement isolé, sans accès au serveur d'authentification. Utilisez la démo ci-dessous."
                    : "L'authentification Supabase n'est pas branchée sur ce déploiement. Renseignez VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY."}
                </p>
              </div>
            </div>
          )}

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div className="space-y-1.5">
              <label htmlFor="email" className="text-[13px] font-medium text-foreground/90">
                Adresse e-mail
              </label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="vous@exemple.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={!configured || submitting}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="password" className="text-[13px] font-medium text-foreground/90">
                  Mot de passe
                </label>
                <button
                  type="button"
                  onClick={onResetPassword}
                  disabled={!configured}
                  className="text-[13px] text-link underline underline-offset-4 hover:no-underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
                >
                  Mot de passe oublié ?
                </button>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={!configured || submitting}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded-md p-2 text-muted-foreground hover:text-foreground"
                  aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}
                  disabled={!configured}
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
                {error}
              </p>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={!configured || submitting}>
              {submitting ? <LoaderCircle className="animate-spin" /> : <KeyRound />}
              {submitting ? "Connexion…" : "Se connecter"}
            </Button>
          </form>

          {configured && (
            <p className="mt-5 text-center text-sm text-muted-foreground">
              Pas encore de compte ?{" "}
              <Link to="/inscription" className="font-medium text-link underline underline-offset-4 hover:no-underline">
                Créer un compte
              </Link>
            </p>
          )}

          {env.demoEnabled && (
            <>
              <div className="my-7 flex items-center gap-3 text-xs text-muted-foreground">
                <div className="h-px flex-1 bg-border" />
                ou explorez l'interface
                <div className="h-px flex-1 bg-border" />
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <Button variant="secondary" onClick={() => enterDemo("premium")} className={cn("h-auto flex-col items-start gap-0.5 py-3 text-left")}>
                  <span className="flex items-center gap-2 font-medium">
                    <FlaskConical className="text-warning" /> Démo analyste
                  </span>
                  <span className="text-[12px] font-normal text-muted-foreground">Profil Premium</span>
                </Button>
                <Button variant="secondary" onClick={() => enterDemo("admin")} className="h-auto flex-col items-start gap-0.5 py-3 text-left">
                  <span className="flex items-center gap-2 font-medium">
                    <ShieldCheck className="text-warning" /> Démo administrateur
                  </span>
                  <span className="text-[12px] font-normal text-muted-foreground">Accès à l'administration</span>
                </Button>
              </div>
              <p className="mt-3 text-[12px] text-muted-foreground">La démo utilise uniquement des données fictives. Aucune API n'est appelée.</p>
            </>
          )}

          <p className="mt-10 border-t pt-5 text-[12px] leading-relaxed text-muted-foreground">
            Réservé aux personnes majeures. Les estimations ne garantissent aucun gain et parier comporte un risque de perte.
          </p>
          <LegalLinks className="mt-2" />
        </div>
      </section>
    </div>
  );
}
