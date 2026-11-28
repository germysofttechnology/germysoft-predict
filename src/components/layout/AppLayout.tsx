import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { Link, Outlet, useNavigate } from "react-router-dom";
import { Logo } from "@/components/brand/Logo";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/providers/AuthProvider";
import { cn, safeStorage } from "@/lib/utils";
import { env } from "@/config/env";
import { Sidebar } from "./Sidebar";
import { SidebarNav } from "./SidebarNav";
import { Topbar } from "./Topbar";
import { UsageReminder } from "./ResponsibleGate";
import { LEGAL_LINKS } from "@/pages/Legal";

function DemoBanner() {
  const { session, signOut } = useAuth();
  const navigate = useNavigate();
  if (session?.mode !== "demo") return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/25 bg-warning/[0.07] px-4 py-2 text-[13px] sm:px-6">
      <FlaskConical className="size-4 shrink-0 text-warning" />
      <p className="text-foreground/90">
        <span className="font-semibold text-warning">Mode démonstration.</span> Équipes, cotes, prédictions et estimations « IA » sont fictives ;
        aucune API n'est appelée.
      </p>
      <button
        type="button"
        onClick={async () => {
          await signOut();
          navigate("/connexion");
        }}
        className="ml-auto text-[13px] font-medium text-warning underline-offset-4 hover:underline"
      >
        Quitter la démo
      </button>
    </div>
  );
}

function ResponsibleFooter() {
  return (
    <footer className="mt-10 border-t px-4 py-6 text-[12px] leading-relaxed text-muted-foreground sm:px-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <p className="max-w-3xl">
          <span className="mr-2 inline-grid h-5 place-items-center rounded border border-muted-foreground/40 px-1 text-[11px] font-semibold text-foreground">
            18+
          </span>
          Les probabilités affichées sont des estimations statistiques, jamais des certitudes. Parier comporte un risque de perte et aucun gain n'est
          garanti. GermySoft-Predict ne place aucun pari à votre place. Si le jeu devient un problème, demandez de l'aide auprès d'un service
          spécialisé.
        </p>
        <div className="shrink-0 space-y-1.5 md:text-right">
          <p>GermySoft-Predict v{env.appVersion}, édité par GermySoft-Technology</p>
          <nav aria-label="Informations légales" className="flex flex-wrap gap-x-3 gap-y-1 md:justify-end">
            {LEGAL_LINKS.map((l) => (
              <Link key={l.to} to={l.to} className="underline-offset-4 hover:text-foreground hover:underline">
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </footer>
  );
}

export function AppLayout() {
  const [collapsed, setCollapsed] = useState(() => safeStorage.get("gsp-sidebar") === "collapsed");
  const [mobileOpen, setMobileOpen] = useState(false);

  const toggle = () =>
    setCollapsed((c) => {
      safeStorage.set("gsp-sidebar", c ? "expanded" : "collapsed");
      return !c;
    });

  return (
    <div className="min-h-screen">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground"
      >
        Aller au contenu
      </a>
      <Sidebar collapsed={collapsed} onToggle={toggle} />

      <Dialog open={mobileOpen} onOpenChange={setMobileOpen}>
        <DialogContent side="left" className="flex flex-col bg-sidebar p-0">
          <DialogTitle className="sr-only">Menu principal</DialogTitle>
          <DialogDescription className="sr-only">Navigation entre les modules de GermySoft-Predict</DialogDescription>
          <div className="flex h-16 items-center border-b border-sidebar-border px-5">
            <Link to="/" onClick={() => setMobileOpen(false)}>
              <Logo />
            </Link>
          </div>
          <div className="scrollbar-thin flex-1 overflow-y-auto py-5">
            <SidebarNav onNavigate={() => setMobileOpen(false)} />
          </div>
        </DialogContent>
      </Dialog>

      <div className={cn("flex min-h-screen min-w-0 flex-col transition-[padding] duration-200", collapsed ? "lg:pl-[72px]" : "lg:pl-[264px]")}>
        <Topbar onOpenMobileNav={() => setMobileOpen(true)} />
        <DemoBanner />
        <main id="contenu" className="min-w-0 flex-1 px-4 py-6 sm:px-6 lg:py-8">
          <div className="mx-auto w-full max-w-[1440px]">
            <Outlet />
          </div>
        </main>
        <ResponsibleFooter />
      </div>
      <UsageReminder />
    </div>
  );
}
