/** Dernière phase livrée */
export const CURRENT_PHASE = 2;

export const ROADMAP = [
  { phase: 1, title: "Identité, navigation et Dashboard", status: "done" },
  { phase: 2, title: "Supabase : authentification, rôles, base de données", status: "done" },
  { phase: 3, title: "Fournisseurs de données sportives", status: "next" },
  { phase: 4, title: "Moteur statistique et probabilités", status: "planned" },
  { phase: 5, title: "Intégration OpenAI, Claude et DeepSeek", status: "planned" },
  { phase: 6, title: "Consensus IA", status: "planned" },
  { phase: 7, title: "Générateur de combinaisons et simulateur", status: "planned" },
  { phase: 8, title: "Value Bets, Live et notifications", status: "planned" },
  { phase: 9, title: "Historique, backtests et performances", status: "planned" },
  { phase: 10, title: "Administration, monétisation et sécurité", status: "planned" },
  { phase: 11, title: "Tests fonctionnels, sécurité et optimisation", status: "planned" },
] as const;
