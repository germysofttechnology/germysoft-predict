import { NavLink } from "react-router-dom";
import { NAV_GROUPS } from "@/config/navigation";
import { CURRENT_PHASE } from "@/config/roadmap";
import { useAuth } from "@/providers/AuthProvider";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export function SidebarNav({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const { session } = useAuth();
  const role = session?.user.role;

  return (
    <nav aria-label="Navigation principale" className="flex flex-col gap-5 px-3">
      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((i) => !i.roles || (role && i.roles.includes(role)));
        if (!items.length) return null;
        return (
          <div key={group.label}>
            {!collapsed ? (
              <p className="mb-1.5 px-2.5 text-[12px] font-medium text-muted-foreground/80">{group.label}</p>
            ) : (
              <div className="mx-auto mb-2 h-px w-6 bg-sidebar-border" />
            )}
            <ul className="space-y-0.5">
              {items.map((item) => {
                const link = (
                  <NavLink
                    to={item.path}
                    end={item.path === "/"}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        "group relative flex h-9 items-center gap-3 rounded-md px-2.5 text-[14px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground",
                        collapsed && "justify-center px-0",
                        isActive && "bg-sidebar-active font-medium text-foreground hover:bg-sidebar-active",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute -left-3 top-1.5 h-6 w-[3px] rounded-r-full bg-primary" aria-hidden />}
                        <item.icon className={cn("size-[18px] shrink-0", isActive && "text-primary")} strokeWidth={isActive ? 2.2 : 1.8} />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                        {!collapsed && item.phase > CURRENT_PHASE && (
                          <span
                            className="ml-auto text-[10px] tabular text-muted-foreground/50"
                            title={`Module opérationnel à partir de la phase ${item.phase}`}
                          >
                            P{item.phase}
                          </span>
                        )}
                      </>
                    )}
                  </NavLink>
                );
                return (
                  <li key={item.path}>
                    {collapsed ? (
                      <Tooltip content={item.label} side="right">
                        {link}
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}
