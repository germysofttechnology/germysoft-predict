import { LogoMark } from "@/components/brand/Logo";

/** Écran de démarrage plein écran, affiché le temps de vérifier la session. */
export function SplashScreen() {
  return (
    <div role="status" aria-live="polite" className="grid min-h-screen place-items-center bg-background px-6">
      <div className="flex w-full max-w-xs flex-col items-center gap-5 text-center">
        <LogoMark className="size-14" />
        <div className="space-y-1">
          <p className="text-base font-semibold text-foreground">GermySoft-Predict</p>
          <p className="text-sm text-muted-foreground">Analyser. Anticiper. Décider.</p>
        </div>
        <div className="relative h-1 w-48 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="absolute inset-y-0 left-0 w-1/3 rounded-full bg-primary animate-shimmer" />
        </div>
        <span className="sr-only">Chargement de l'application…</span>
      </div>
    </div>
  );
}
