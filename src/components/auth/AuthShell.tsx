import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

/** Mise en page sobre des écrans d'inscription et de réinitialisation. */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-[440px]">
        <Link to="/connexion" aria-label="Retour à la connexion">
          <Logo />
        </Link>
        <div className="panel mt-8 p-6 sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
        <p className="mt-6 text-center text-[12px] leading-relaxed text-muted-foreground">
          Réservé aux personnes majeures. Les estimations ne garantissent aucun gain et parier comporte un risque de perte.
        </p>
        <LegalLinks className="mt-2 justify-center" />
      </div>
    </div>
  );
}

export function passwordIssues(pw: string): string[] {
  const issues: string[] = [];
  if (pw.length < 8) issues.push("8 caractères minimum");
  if (!/[A-Za-z]/.test(pw)) issues.push("au moins une lettre");
  if (!/\d/.test(pw)) issues.push("au moins un chiffre");
  return issues;
}

const LINKS = [
  { to: "/mentions-legales", label: "Mentions légales" },
  { to: "/conditions", label: "Conditions générales" },
  { to: "/confidentialite", label: "Confidentialité" },
  { to: "/jeu-responsable", label: "Jeu responsable" },
];

/** Liens vers les pages légales publiques, affichés sur les écrans de connexion et d'inscription. */
export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Informations légales" className={cn("flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground", className)}>
      {LINKS.map((l) => (
        <Link key={l.to} to={l.to} className="underline-offset-4 hover:text-foreground hover:underline">
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
