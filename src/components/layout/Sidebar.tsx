import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/brand/Logo";
import { useAuth } from "@/providers/AuthProvider";
import { cn } from "@/lib/utils";
import { SidebarNav } from "./SidebarNav";
import { ROLE_LABELS } from "./roles";

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { session } = useAuth();
  return (
    <aside
      className={cn(
        "fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex",
        collapsed ? "w-[72px]" : "w-[264px]",
      )}
    >
      <div className={cn("flex h-16 items-center border-b border-sidebar-border", collapsed ? "justify-center px-0" : "px-5")}>
        <Link to="/" aria-label="Accueil GermySoft-Predict">
          <Logo collapsed={collapsed} />
        </Link>
      </div>

      <div className="scrollbar-thin flex-1 overflow-y-auto py-5">
        <SidebarNav collapsed={collapsed} />
      </div>

      <div className="border-t border-sidebar-border p-3">
        {!collapsed && session && (
          <div className="mb-2 rounded-lg border bg-panel px-3 py-2.5">
            <p className="text-[12px] text-muted-foreground">{session.mode === "demo" ? "Session de démonstration" : "Formule actuelle"}</p>
            <p className="mt-0.5 text-sm font-medium">{ROLE_LABELS[session.user.role]}</p>
          </div>
        )}
        <button
          type="button"
          onClick={onToggle}
          className={cn(
            "flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
            collapsed && "justify-center px-0",
          )}
          aria-label={collapsed ? "Déplier le menu" : "Replier le menu"}
        >
          {collapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
          {!collapsed && <span>Replier le menu</span>}
        </button>
      </div>
    </aside>
  );
}
