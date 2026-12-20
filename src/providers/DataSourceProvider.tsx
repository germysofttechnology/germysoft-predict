import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { DataSource } from "@/services/data/DataSource";
import { liveDataSource } from "@/services/data/liveDataSource";
import { useAuth } from "./AuthProvider";

const DataSourceContext = createContext<DataSource>(liveDataSource);

/**
 * La source de démonstration (données fictives) n'est chargée qu'en mode démonstration :
 * elle n'alourdit pas le bundle initial des utilisateurs connectés.
 */
export function DataSourceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const isDemo = session?.mode === "demo";
  const [demoSource, setDemoSource] = useState<DataSource | null>(null);

  useEffect(() => {
    if (!isDemo || demoSource) return;
    let active = true;
    import("@/services/data/demoDataSource").then((m) => {
      if (active) setDemoSource(() => m.demoDataSource);
    });
    return () => {
      active = false;
    };
  }, [isDemo, demoSource]);

  // En démonstration, rien ne s'affiche avant la source fictive : aucun appel réel n'est tenté.
  if (isDemo && !demoSource) return <div className="min-h-dvh" aria-busy="true" />;
  const source = isDemo && demoSource ? demoSource : liveDataSource;
  return <DataSourceContext.Provider value={source}>{children}</DataSourceContext.Provider>;
}

export const useDataSource = () => useContext(DataSourceContext);
