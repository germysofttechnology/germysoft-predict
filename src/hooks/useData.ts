import { useQuery } from "@tanstack/react-query";
import { useDataSource } from "@/providers/DataSourceProvider";

const today = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

export function useDashboard() {
  const source = useDataSource();
  const day = today();
  return useQuery({
    queryKey: ["dashboard", source.kind, day.toISOString()],
    queryFn: () => source.getDashboard(day),
  });
}

export function useMatchesOfDay() {
  const source = useDataSource();
  const day = today();
  return useQuery({
    queryKey: ["matches-of-day", source.kind, day.toISOString()],
    queryFn: () => source.getMatchesOfDay(day),
  });
}

export function useProviderStatuses() {
  const source = useDataSource();
  return useQuery({
    queryKey: ["provider-statuses", source.kind],
    queryFn: () => source.getProviderStatuses(),
    refetchInterval: 60_000,
  });
}

export function useNotifications() {
  const source = useDataSource();
  return useQuery({
    queryKey: ["notifications", source.kind],
    queryFn: () => source.getNotifications(),
  });
}
