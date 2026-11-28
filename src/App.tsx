import { BrowserRouter, HashRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { ThemeProvider, useTheme } from "@/providers/ThemeProvider";
import { AuthProvider } from "@/providers/AuthProvider";
import { DataSourceProvider } from "@/providers/DataSourceProvider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/layout/AppLayout";
import { RequireAuth, RequireRole } from "@/routes/guards";
import { ALL_NAV_ITEMS } from "@/config/navigation";
import { env } from "@/config/env";
import Login from "@/pages/Login";
import Dashboard from "@/pages/Dashboard";
import MatchesToday from "@/pages/MatchesToday";
import ModulePage from "@/pages/ModulePage";
import Signup from "@/pages/Signup";
import ResetPassword from "@/pages/ResetPassword";
import Profile from "@/pages/Profile";
import Settings from "@/pages/Settings";
import Favorites from "@/pages/Favorites";
import Subscriptions from "@/pages/Subscriptions";
import NotificationsPage from "@/pages/Notifications";
import Admin from "@/pages/Admin";
import AllMatches from "@/pages/AllMatches";
import DeepAnalysis from "@/pages/DeepAnalysis";
import AiPredictions from "@/pages/AiPredictions";
import Consensus from "@/pages/Consensus";
import Combinations from "@/pages/Combinations";
import Simulator from "@/pages/Simulator";
import ValueBets from "@/pages/ValueBets";
import History from "@/pages/History";
import Performance from "@/pages/Performance";
import Live from "@/pages/Live";
import NotFound from "@/pages/NotFound";
import Receipt from "@/pages/Receipt";
import { LegalNotice, Privacy, ResponsibleGaming, Terms } from "@/pages/Legal";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false },
  },
});

const Router = env.useHashRouter ? HashRouter : BrowserRouter;

/** Pages déjà opérationnelles ; les autres affichent leur fiche de module. */
const IMPLEMENTED: Record<string, () => JSX.Element | null> = {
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
            <TooltipProvider>
              <Router>
                <Routes>
                  <Route path="/connexion" element={<Login />} />
                  <Route path="/inscription" element={<Signup />} />
                  <Route path="/reinitialisation" element={<ResetPassword />} />
                  <Route path="/mentions-legales" element={<LegalNotice />} />
                  <Route path="/conditions" element={<Terms />} />
                  <Route path="/confidentialite" element={<Privacy />} />
                  <Route path="/jeu-responsable" element={<ResponsibleGaming />} />
                  <Route
                    path="/recu/:id"
                    element={
                      <RequireAuth>
                        <Receipt />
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
                    <Route index element={<Dashboard />} />
                    {ALL_NAV_ITEMS.filter((i) => i.path !== "/").map((item) => {
                      const Page = IMPLEMENTED[item.path];
                      const element = Page ? <Page /> : <ModulePage item={item} />;
                      return (
                        <Route
                          key={item.path}
                          path={item.path.slice(1)}
                          element={item.roles ? <RequireRole roles={item.roles}>{element}</RequireRole> : element}
                        />
                      );
                    })}
                    <Route path="*" element={<NotFound />} />
                  </Route>
                </Routes>
              </Router>
              <ThemedToaster />
            </TooltipProvider>
          </DataSourceProvider>
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
