import { UserRound } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { env } from "@/config/env";
import { useAuth } from "@/providers/AuthProvider";

/** Affiché en mode démo pour les fonctions qui exigent un vrai compte. */
export function AccountRequired({ feature }: { feature: string }) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  return (
    <div className="panel flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center">
      <div className="grid size-10 shrink-0 place-items-center rounded-full border bg-muted">
        <UserRound className="size-5 text-muted-foreground" />
      </div>
      <div className="flex-1">
        <p className="font-medium">{feature} nécessite un compte</p>
        <p className="mt-0.5 text-sm text-muted-foreground">
          La démonstration n'enregistre aucune donnée personnelle.{" "}
          {env.isSupabaseConfigured ? "Créez un compte gratuit pour utiliser cette fonction." : "L'inscription n'est pas disponible dans cet aperçu."}
        </p>
      </div>
      {env.isSupabaseConfigured && (
        <Button
          onClick={async () => {
            await signOut();
            navigate("/inscription");
          }}
        >
          Créer un compte
        </Button>
      )}
    </div>
  );
}
