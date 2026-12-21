import {
  BellRing,
  BookOpenText,
  BadgePercent,
  Bell,
  CalendarDays,
  CreditCard,
  FlaskConical,
  Gauge,
  History,
  LayoutDashboard,
  Layers,
  ListOrdered,
  Microscope,
  Radio,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { UserRole } from "@/types/domain";

export interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  /** Phase de la feuille de route où le module devient opérationnel */
  phase: number;
  description: string;
  /** Ce dont le module a besoin pour fonctionner avec des données réelles */
  requires: string[];
  roles?: UserRole[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Analyse",
    items: [
      {
        path: "/",
        label: "Dashboard",
        icon: LayoutDashboard,
        phase: 1,
        description: "Vue d'ensemble des matchs, prédictions, opportunités et santé des services.",
        requires: [],
      },
      {
        path: "/matchs-du-jour",
        label: "Matchs du jour",
        icon: CalendarDays,
        phase: 1,
        description: "Programme du jour avec probabilités estimées, cotes et qualité des données.",
        requires: ["Fournisseur de données sportives (Phase 3)"],
      },
      {
        path: "/matchs",
        label: "Tous les matchs",
        icon: ListOrdered,
        phase: 3,
        description: "Calendrier complet par sport, compétition et date, avec filtres avancés.",
        requires: ["API-Football, Sportmonks ou football-data.org", "Synchronisation et cache Supabase"],
      },
      {
        path: "/predictions",
        label: "Prédictions IA",
        icon: Sparkles,
        phase: 5,
        description: "Analyses structurées des agents GPT, Claude et DeepSeek, validées par schéma JSON strict.",
        requires: ["Clés API dans Supabase Secrets", "GermySoft AI Orchestrator (Edge Function)"],
      },
      {
        path: "/consensus",
        label: "Consensus IA",
        icon: Scale,
        phase: 6,
        description: "Tableau comparatif GPT, Claude, DeepSeek et modèle statistique : moyenne pondérée, médiane, écart et indice de désaccord.",
        requires: ["Prédictions IA (Phase 5)", "Historique de calibration (Phase 9)"],
      },
      {
        path: "/analyse",
        label: "Analyse approfondie",
        icon: Microscope,
        phase: 4,
        description:
          "Sorties complètes du moteur statistique pour une rencontre : modèles comparés, matrice des scores, marchés, simulations et incertitudes.",
        requires: ["Données sportives (Phase 3)", "Moteur statistique (Phase 4)"],
      },
    ],
  },
  {
    label: "Outils",
    items: [
      {
        path: "/combinaisons",
        label: "Générateur de combinaisons",
        icon: Layers,
        phase: 7,
        description: "Combinaisons de 2 à 8 sélections en mode exhaustif ou optimisé, avec détection des événements corrélés.",
        requires: ["Moteur statistique (Phase 4)", "Cotes (Phase 3)"],
      },
      {
        path: "/journal",
        label: "Journal de paris",
        icon: BookOpenText,
        phase: 10,
        description: "Sélections notées avant le coup d'envoi, réglées sur le score réglementaire ; résultat net mesuré, sans placement de pari.",
        requires: ["Authentification Supabase (Phase 2)", "Résultats réglés (Phase 9)"],
      },
      {
        path: "/alertes-cotes",
        label: "Alertes de cotes",
        icon: BellRing,
        phase: 10,
        description: "Alerte quand une cote atteint votre seuil avant le coup d'envoi ; une seule notification par alerte, sans placement de pari.",
        requires: ["Cotes (Phase 3)", "Notifications (Phase 9)"],
      },
      {
        path: "/rapport-hebdomadaire",
        label: "Rapport hebdomadaire",
        icon: CalendarDays,
        phase: 10,
        description: "Bilan des 7 derniers jours : sélections du journal, résultat net mesuré et alertes de cotes. Pas d'envoi par e-mail pour le moment.",
        requires: ["Journal de paris (Phase 10)", "Alertes de cotes (Phase 10)"],
      },
      {
        path: "/value-bets",
        label: "Value Bets",
        icon: BadgePercent,
        phase: 8,
        description: "Comparaison des probabilités de marché sans marge avec les estimations GermySoft et calcul de l'EV.",
        requires: ["The Odds API ou équivalent", "Moteur statistique (Phase 4)"],
      },
      {
        path: "/simulateur",
        label: "Simulateur",
        icon: FlaskConical,
        phase: 7,
        description: "Simulations Monte-Carlo (10 000 à 100 000 tirages selon l'offre) et scénarios hypothétiques, séparés des événements réels.",
        requires: ["Moteur statistique (Phase 4)"],
      },
      {
        path: "/live",
        label: "Matchs en direct",
        icon: Radio,
        phase: 8,
        description: "Score et minute de jeu en direct, avec l'estimation d'avant-match du moteur et une estimation indicative en cours de match.",
        requires: ["Fournisseur de données sportives (minute de jeu : API-Football)"],
      },
    ],
  },
  {
    label: "Suivi",
    items: [
      {
        path: "/historique",
        label: "Historique",
        icon: History,
        phase: 9,
        description: "Prédictions enregistrées avant le coup d'envoi, jamais modifiées, réglées sur le résultat officiel, avec leur autopsie.",
        requires: ["Base Supabase (Phase 2)", "Résultats officiels (Phase 3)"],
      },
      {
        path: "/performance",
        label: "Performance Lab",
        icon: Gauge,
        phase: 9,
        description:
          "Log loss, Brier, calibration, comparaison au marché, rendement et CLV des value bets, backtests du moteur, avec intervalles de confiance.",
        requires: ["Historique vérifié (Phase 9)"],
      },
      {
        path: "/favoris",
        label: "Favoris",
        icon: Star,
        phase: 2,
        description: "Équipes, compétitions et combinaisons enregistrées.",
        requires: ["Authentification Supabase (Phase 2)"],
      },
      {
        path: "/notifications",
        label: "Notifications",
        icon: Bell,
        phase: 2,
        description: "Value bets et mouvements de cotes sur vos favoris, coups d'envoi, buts et scores finals, analyses terminées.",
        requires: ["Favoris : rencontres, équipes ou compétitions suivies"],
      },
    ],
  },
  {
    label: "Compte",
    items: [
      {
        path: "/abonnements",
        label: "Abonnements",
        icon: CreditCard,
        phase: 2,
        description: "Formules Free, Starter, Premium et Expert : paiement Mobile Money prépayé, reçus et quotas appliqués côté serveur.",
        requires: ["Rôles et quotas (Phase 2)", "Prestataire de paiement (Phase 10)"],
      },
      {
        path: "/profil",
        label: "Mon profil",
        icon: UserRound,
        phase: 2,
        description: "Informations personnelles, historique et outils de jeu responsable.",
        requires: ["Authentification Supabase (Phase 2)"],
      },
      {
        path: "/parametres",
        label: "Paramètres",
        icon: Settings,
        phase: 2,
        description: "Thème, langue, fuseau horaire, préférences de notifications.",
        requires: ["Authentification Supabase (Phase 2)"],
      },
    ],
  },
  {
    label: "Administration",
    items: [
      {
        path: "/admin",
        label: "Administration",
        icon: ShieldCheck,
        phase: 2,
        description:
          "Utilisateurs et suspensions, offres, prix et paiements, fournisseurs IA et sportifs, paramètres légaux, journal d'audit et santé des services.",
        requires: ["Compte disposant du rôle administrateur (vérifié côté serveur)"],
        roles: ["admin"],
      },
    ],
  },
];

export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export const findNavItem = (path: string) => ALL_NAV_ITEMS.find((i) => i.path === path);
