import { useEffect, useState, type ReactNode } from "react";
import { SplashScreen } from "@/components/brand/SplashScreen";
import { isSplashDone, SPLASH_MIN_MS } from "@/lib/boot";
import { useAuth } from "@/providers/AuthProvider";

/**
 * Affiche l'écran de démarrage au lancement, puis rend l'application.
 * Sans session, la redirection vers la connexion se fait ensuite par le garde des pages protégées.
 */
export function BootGate({ children }: { children: ReactNode }) {
  const { loading } = useAuth();
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => setElapsed(Date.now() - started), 100);
    return () => window.clearInterval(timer);
  }, []);

  if (!isSplashDone(loading, elapsed, SPLASH_MIN_MS)) return <SplashScreen />;
  return <>{children}</>;
}
