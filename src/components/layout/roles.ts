import type { UserRole } from "@/types/domain";

export const ROLE_LABELS: Record<UserRole, string> = {
  visitor: "Visiteur",
  free: "Free",
  starter: "Starter",
  premium: "Premium",
  expert: "Expert",
  admin: "Administrateur",
};
