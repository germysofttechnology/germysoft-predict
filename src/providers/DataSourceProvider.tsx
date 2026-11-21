import { createContext, useContext, type ReactNode } from "react";
import type { DataSource } from "@/services/data/DataSource";
import { demoDataSource } from "@/services/data/demoDataSource";
import { liveDataSource } from "@/services/data/liveDataSource";
import { useAuth } from "./AuthProvider";

const DataSourceContext = createContext<DataSource>(liveDataSource);

export function DataSourceProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const source = session?.mode === "demo" ? demoDataSource : liveDataSource;
  return <DataSourceContext.Provider value={source}>{children}</DataSourceContext.Provider>;
}

export const useDataSource = () => useContext(DataSourceContext);
