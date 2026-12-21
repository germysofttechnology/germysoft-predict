import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { BrowserRouter, HashRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";
import { AuthProvider } from "@/providers/AuthProvider";
import { BootGate } from "@/routes/BootGate";
import { DataSourceProvider } from "@/providers/DataSourceProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/layout/AppLayout";
import { RequireAuth, RequireRole } from "@/routes/guards";
import { ALL_NAV_ITEMS } from "@/config/navigation";
import { env } from "@/config/env";
import Login from "@/pages/Login";
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const MatchesToday = lazy(() => import("@/pages/MatchesToday"));
const ModulePage = lazy(() => import("@/pages/ModulePage"));
const Signup = lazy(() => import("@/pages/Signup"));
const ResetPassword = lazy(() => import("@/pages/ResetPassword"));
const Profile = lazy(() => import("@/pages/Profile"));
const Settings = lazy(() => import("@/pages/Settings"));
const Favorites = lazy(() => import("@/pages/Favorites"));
const BetJournal = lazy(() => import("@/pages/BetJournal"));
const OddsAlerts = lazy(() => import("@/pages/OddsAlerts"));
const WeeklyReport = lazy(() => import("@/pages/WeeklyReport"));
const Subscriptions = lazy(() => import("@/pages/Subscriptions"));
const NotificationsPage = lazy(() => import("@/pages/Notifications"));
const Admin = lazy(() => import("@/pages/Admin"));
const AllMatches = lazy(() => import("@/pages/AllMatches"));
const DeepAnalysis = lazy(() => import("@/pages/DeepAnalysis"));
const AiPredictions = lazy(() => import("@/pages/AiPredictions"));
const Consensus = lazy(() => import("@/pages/Consensus"));
const Combinations = lazy(() => import("@/pages/Combinations"));
const Simulator = lazy(() => import("@/pages/Simulator"));
const ValueBets = lazy(() => import("@/pages/ValueBets"));
const History = lazy(() => import("@/pages/History"));
const Performance = lazy(() => import("@/pages/Performance"));
const Live = lazy(() => import("@/pages/Live"));
const NotFound = lazy(() => import("@/pages/NotFound"));
const Receipt = lazy(() => import("@/pages/Receipt"));
const LegalNotice = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.LegalNotice })));
const Privacy = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Privacy })));
const ResponsibleGaming = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.ResponsibleGaming })));
const Terms = lazy(() => import("@/pages/Legal").then((m) => ({ default: m.Terms })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
  },
});

const Router = env.useHashRouter ? HashRouter : BrowserRouter;

/** Affiché pendant le chargement d'une page (le menu reste visible dans l'espace connecté). */
function PageLoading({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="grid min-h-[40vh] place-items-center text-sm text-muted-foreground">Chargement…</div>}>{children}</Suspense>
  );
}

/** Pages déjà opérationnelles ; les autres affichent leur fiche de module. */
const IMPLEMENTED: Record<string, ComponentType> = {
  "/matchs-du-jour": MatchesToday,
  "/matchs": AllMatches,
  "/predictions": AiPredictions,
  "/consensus": Consensus,
  "/combinaisons": Combinations,
  "/simulateur": Simulator,
  "/value-bets": ValueBets,
  "/live": Live,
  "/historique": History,
  "/performance": Performance,
  "/analyse": DeepAnalysis,
  "/favoris": Favorites,
  "/journal": BetJournal,
  "/alertes-cotes": OddsAlerts,
  "/rapport-hebdomadaire": WeeklyReport,
  "/notifications": NotificationsPage,
  "/abonnements": Subscriptions,
  "/profil": Profile,
  "/parametres": Settings,
  "/admin": Admin,
};

function ThemedToaster() {
  const { theme } = useTheme();
  return <Toaster theme={theme} position="bottom-right" richColors closeButton />;
}

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <DataSourceProvider>
            <BootGate>
              <TooltipProvider>
                <Router>
                  <Routes>
                    <Route path="/connexion" element={<Login />} />
                    <Route
                      path="/inscription"
                      element={
                        <PageLoading>
                          <Signup />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/reinitialisation"
                      element={
                        <PageLoading>
                          <ResetPassword />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/mentions-legales"
                      element={
                        <PageLoading>
                          <LegalNotice />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/conditions"
                      element={
                        <PageLoading>
                          <Terms />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/confidentialite"
                      element={
                        <PageLoading>
                          <Privacy />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/jeu-responsable"
                      element={
                        <PageLoading>
                          <ResponsibleGaming />
                        </PageLoading>
                      }
                    />
                    <Route
                      path="/recu/:id"
                      element={
                        <RequireAuth>
                          <PageLoading>
                            <Receipt />
                          </PageLoading>
                        </RequireAuth>
                      }
                    />
                    <Route
                      element={
                        <RequireAuth>
                          <AppLayout />
                        </RequireAuth>
                      }
                    >
                      <Route
                        index
                        element={
                          <PageLoading>
                            <Dashboard />
                          </PageLoading>
                        }
                      />
                      {ALL_NAV_ITEMS.filter((i) => i.path !== "/").map((item) => {
                        const Page = IMPLEMENTED[item.path];
                        const element = <PageLoading>{Page ? <Page /> : <ModulePage item={item} />}</PageLoading>;
                        return (
                          <Route
                            key={item.path}
                            path={item.path.slice(1)}
                            element={item.roles ? <RequireRole roles={item.roles}>{element}</RequireRole> : element}
                          />
                        );
                      })}
                      <Route
                        path="*"
                        element={
                          <PageLoading>
                            <NotFound />
                          </PageLoading>
                        }
                      />
                    </Route>
                  </Routes>
                </Router>
                <ThemedToaster />
              </TooltipProvider>
            </BootGate>
          </DataSourceProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
