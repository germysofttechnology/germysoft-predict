import { Bell, LogOut, Menu, Moon, Search, Settings, Sun, UserRound } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMatchesOfDay, useNotifications } from "@/hooks/useData";
import { useNotificationsRealtime } from "@/hooks/useNotificationsRealtime";
import { useAuth } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { isSetupRequired } from "@/services/data/DataSource";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatRelative, formatTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ROLE_LABELS } from "./roles";
import { ALL_NAV_ITEMS } from "@/config/navigation";
import { normalizeSearch, searchPages } from "@/lib/search/pages";

type SearchResult =
  | { kind: "page"; path: string; label: string }
  | { kind: "match"; id: string; homeName: string; awayName: string; competition: string; kickoff: string };

function GlobalSearch() {
  const navigate = useNavigate();
  const { data } = useMatchesOfDay();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Raccourci clavier Ctrl/⌘ + K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = useMemo<SearchResult[]>(() => {
    const term = q.trim();
    if (!term) return [];
    const pages: SearchResult[] = searchPages(ALL_NAV_ITEMS, term, 4).map((p) => ({ kind: "page", path: p.path, label: p.label }));
    const matches: SearchResult[] =
      !data || isSetupRequired(data)
        ? []
        : data
            .filter((i) => [i.match.home.name, i.match.away.name, i.competition.name].some((s) => normalizeSearch(s).includes(normalizeSearch(term))))
            .slice(0, 6)
            .map((i) => ({
              kind: "match",
              id: i.match.id,
              homeName: i.match.home.name,
              awayName: i.match.away.name,
              competition: i.competition.name,
              kickoff: i.match.kickoff,
            }));
    return [...pages, ...matches];
  }, [q, data]);

  const go = (r: SearchResult | null) => {
    setOpen(false);
    if (r?.kind === "page") return navigate(r.path);
    navigate(`/matchs-du-jour?q=${encodeURIComponent(r ? r.homeName : q.trim())}`);
  };

  return (
    <div className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        ref={inputRef}
        type="search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && q.trim()) {
            go(results[active] ?? null);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        placeholder="Rechercher une page, une équipe ou un match"
        aria-label="Rechercher une page, une équipe ou un match"
        className="h-10 w-full rounded-lg border border-input bg-panel pl-9 pr-16 text-sm placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 hidden -translate-y-1/2 rounded border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground sm:block">
        Ctrl K
      </kbd>
      {open && q.trim() && (
        <div className="absolute left-0 right-0 top-12 z-40 overflow-hidden rounded-lg border bg-panel shadow-2xl shadow-black/30">
          {results.length ? (
            <ul role="listbox">
              {results.map((r, i) => (
                <li key={r.kind === "page" ? `page-${r.path}` : `match-${r.id}`}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => go(r)}
                    className={cn("flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm", i === active && "bg-muted")}
                  >
                    {r.kind === "page" ? (
                      <>
                        <span className="truncate">{r.label}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">Page</span>
                      </>
                    ) : (
                      <>
                        <span className="truncate">
                          {r.homeName} – {r.awayName}
                        </span>
                        <span className="shrink-0 text-xs tabular text-muted-foreground">
                          {r.competition}, {formatTime(r.kickoff)}
                        </span>
                      </>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-3 text-sm text-muted-foreground">Aucune page ni match du jour ne correspond à « {q.trim()} ».</p>
          )}
        </div>
      )}
    </div>
  );
}

function Notifications() {
  useNotificationsRealtime();
  const { data = [] } = useNotifications();
  const navigate = useNavigate();
  const unread = data.filter((n) => !n.read).length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications${unread ? `, ${unread} non lues` : ""}`}>
          <Bell className="size-[18px]" />
          {unread > 0 && (
            <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-4 text-primary-foreground tabular">
              {unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2.5">
          <p className="text-sm font-semibold">Notifications</p>
          {unread > 0 && <span className="text-xs text-muted-foreground">{unread} non lues</span>}
        </div>
        {data.length ? (
          <div className="max-h-80 overflow-y-auto p-1">
            {data.map((n) => (
              <DropdownMenuItem
                key={n.id}
                className="items-start gap-3 py-2.5"
                onSelect={() => navigate(n.link && n.link.startsWith("/") ? n.link : "/notifications")}
              >
                <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.read ? "bg-transparent" : "bg-primary")} />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{n.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{n.body}</span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">{formatRelative(n.createdAt)}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </div>
        ) : (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Aucune notification pour le moment.</p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ProfileMenu() {
  const { session, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  if (!session) return null;
  const initials = session.user.displayName
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 transition-colors hover:bg-muted">
          <span className="sr-only">Menu du profil : </span>
          <span
            className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-signal to-cyan text-[12px] font-semibold text-white"
            aria-hidden="true"
          >
            {initials}
          </span>
          <span className="hidden text-left leading-tight md:block">
            <span className="block text-sm font-medium">{session.user.displayName}</span>
            <span className="block text-[11px] text-muted-foreground">{ROLE_LABELS[session.user.role]}</span>
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>
          <span className="block font-medium">{session.user.displayName}</span>
          <span className="block truncate text-xs text-muted-foreground">{session.user.email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate("/profil")}>
          <UserRound /> Mon profil
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate("/parametres")}>
          <Settings /> Paramètres
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={toggleTheme}>
          {theme === "dark" ? <Sun /> : <Moon />} {theme === "dark" ? "Passer en mode clair" : "Passer en mode sombre"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={async () => {
            await signOut();
            navigate("/connexion");
          }}
        >
          <LogOut /> {session.mode === "demo" ? "Quitter la démo" : "Se déconnecter"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Topbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const { theme, toggleTheme } = useTheme();
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Ouvrir le menu">
        <Menu className="size-5" />
      </Button>
      <GlobalSearch />
      <div className="ml-auto flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Passer en mode clair" : "Passer en mode sombre"}
          className="hidden sm:inline-flex"
        >
          {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
        </Button>
        <Notifications />
        <div className="mx-1 hidden h-6 w-px bg-border sm:block" />
        <ProfileMenu />
      </div>
    </header>
  );
}
