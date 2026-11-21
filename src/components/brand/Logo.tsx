import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * Logo GermySoft-Predict : un ballon (anneau + pièce pentagonale et couture)
 * dont la moitié gauche dessine les circonvolutions d'un cerveau (l'IA)
 * et la moitié droite un graphique en barres croissantes (les statistiques).
 */
export function LogoMark({ className, title = "GermySoft-Predict" }: { className?: string; title?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 40 40" fill="none" className={cn("size-9 shrink-0", className)} role="img" aria-label={title}>
      <defs>
        <linearGradient id={`g-${id}`} x1="6" y1="6" x2="34" y2="34" gradientUnits="userSpaceOnUse">
          <stop stopColor="#2563EB" />
          <stop offset="1" stopColor="#06B6D4" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="10" fill="#0B1220" />
      <rect x="0.5" y="0.5" width="39" height="39" rx="9.5" stroke="white" strokeOpacity="0.08" />
      <circle cx="20" cy="20" r="13.5" stroke={`url(#g-${id})`} strokeWidth="2.4" />
      <path
        d="M19 10.4c-3.1.2-5.2 2-5.3 4.3-2.4.6-3.6 2.8-2.8 4.9-1.6 1.6-1.2 4.5 1.2 5.3.4 2.6 2.9 4.4 6 4.2"
        stroke="#E6ECF5"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path d="M14.6 16.2c1.6-.1 3 .9 3.2 2.3M13.3 21.6c1.9-.6 3.7.3 4.2 2" stroke="#E6ECF5" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M20 11v21" stroke={`url(#g-${id})`} strokeWidth="1.2" strokeDasharray="1.5 2" />
      <polygon
        points="20.00,3.50 22.95,5.64 21.82,9.11 18.18,9.11 17.05,5.64"
        fill="#E6ECF5"
        stroke="#0B1220"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <rect x="21.6" y="22.6" width="2.4" height="4.4" rx="1" fill="#06B6D4" />
      <rect x="24.8" y="18.8" width="2.4" height="8.2" rx="1" fill="#2563EB" />
      <rect x="28" y="15.6" width="2.2" height="11.4" rx="1" fill="#16A34A" />
    </svg>
  );
}

export function Logo({ collapsed = false, className }: { collapsed?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      {!collapsed && (
        <div className="leading-none">
          <div className="text-[15px] font-semibold tracking-tight">
            GermySoft<span className="text-muted-foreground">-</span>Predict
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground">par GermySoft-Technology</div>
        </div>
      )}
    </div>
  );
}
