import { Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState } from "@/components/common/states";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <EmptyState icon={Compass} title="Cette page n'existe pas" className="py-24">
      <p>Vérifiez l'adresse ou revenez au tableau de bord.</p>
      <Button asChild className="mt-4">
        <Link to="/">Retour au Dashboard</Link>
      </Button>
    </EmptyState>
  );
}
