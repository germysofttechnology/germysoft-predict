/**
 * Pages légales publiques (Phase 10) : mentions légales, conditions générales, confidentialité, jeu responsable.
 * Les informations sur l'éditeur viennent d'Administration › Paramètres ; un champ vide est affiché « Non renseigné ».
 * Ces textes sont des modèles à faire valider par un conseil juridique avant l'ouverture au public.
 */
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { Logo } from "@/components/brand/Logo";
import { usePublicSettings } from "@/hooks/useAccountQueries";
import { useAuth } from "@/providers/AuthProvider";
import { DEFAULT_PUBLIC_SETTINGS, type LegalInfo, LEGAL_LABELS } from "@/services/billing";
import { cn } from "@/lib/utils";

export const LEGAL_UPDATED = "28 novembre 2026";

export const LEGAL_LINKS = [
  { to: "/mentions-legales", label: "Mentions légales" },
  { to: "/conditions", label: "Conditions générales" },
  { to: "/confidentialite", label: "Confidentialité" },
  { to: "/jeu-responsable", label: "Jeu responsable" },
] as const;

function LegalLayout({ title, children }: { title: string; children: ReactNode }) {
  const { session } = useAuth();
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <Link to={session ? "/" : "/connexion"} aria-label="Accueil GermySoft-Predict">
            <Logo />
          </Link>
          <Link to={session ? "/" : "/connexion"} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> {session ? "Retour à l'application" : "Connexion"}
          </Link>
        </div>
        <nav aria-label="Pages légales" className="mx-auto flex max-w-3xl flex-wrap gap-x-5 gap-y-1 px-5 pb-3 text-[13px]">
          {LEGAL_LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              className={({ isActive }) => cn("py-1 text-muted-foreground hover:text-foreground", isActive && "font-medium text-foreground")}
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-3xl px-5 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">Dernière mise à jour : {LEGAL_UPDATED}</p>
        <div className="legal mt-8 space-y-8 text-[15px] leading-7 [&_h2]:text-lg [&_h2]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p+p]:mt-3 [&_ul]:mt-2 [&_ul]:space-y-1">
          {children}
        </div>
      </main>
      <footer className="border-t">
        <p className="mx-auto max-w-3xl px-5 py-6 text-[12px] text-muted-foreground">
          GermySoft-Predict est un service d'analyse statistique réservé aux personnes majeures. Il ne place aucun pari et ne garantit aucun gain.
        </p>
      </footer>
    </div>
  );
}

function useLegal(): { legal: LegalInfo; helpText: string | null; coolingOffHours: number } {
  const settings = usePublicSettings();
  const s = settings.data ?? DEFAULT_PUBLIC_SETTINGS;
  return { legal: s.legal, helpText: s.responsibleGaming.helpText, coolingOffHours: s.responsibleGaming.coolingOffHours };
}

function Value({ v }: { v: string | null | undefined }) {
  return v ? <>{v}</> : <span className="italic text-muted-foreground">Non renseigné</span>;
}

function Company({ legal }: { legal: LegalInfo }) {
  return legal.companyName ? <>{legal.companyName}</> : <>l'éditeur</>;
}

export function LegalNotice() {
  const { legal } = useLegal();
  const fields: (keyof LegalInfo)[] = ["companyName", "legalForm", "capital", "rccm", "taxId", "address", "city", "phone", "email"];
  return (
    <LegalLayout title="Mentions légales">
      <section>
        <h2>Éditeur</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-[220px_1fr]">
          {fields.map((k) => (
            <div key={k} className="contents">
              <dt className="text-muted-foreground">{LEGAL_LABELS[k]}</dt>
              <dd>
                <Value v={legal[k]} />
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h2>Directeur de la publication</h2>
        <p className="mt-2">
          <Value v={legal.director} />
        </p>
      </section>
      <section>
        <h2>Hébergement</h2>
        <p className="mt-2">
          Application : <Value v={legal.host} />
        </p>
        <p>Base de données, authentification et fonctions serveur : Supabase (région Union européenne, Irlande).</p>
      </section>
      <section>
        <h2>Propriété intellectuelle</h2>
        <p className="mt-2">
          La marque GermySoft-Predict, l'interface, les textes et les modèles statistiques sont la propriété de <Company legal={legal} />. Toute
          reproduction sans autorisation est interdite. Les noms de compétitions et d'équipes appartiennent à leurs titulaires respectifs.
        </p>
      </section>
      <section>
        <h2>Nature du service</h2>
        <p className="mt-2">
          GermySoft-Predict fournit des analyses et des estimations statistiques sur des rencontres sportives. Ce n'est pas un opérateur de paris : il
          ne prend aucune mise, ne place aucun pari et ne garantit aucun résultat.
        </p>
      </section>
    </LegalLayout>
  );
}

export function Terms() {
  const { legal, coolingOffHours } = useLegal();
  return (
    <LegalLayout title="Conditions générales d'utilisation et de vente">
      <section>
        <h2>1. Objet</h2>
        <p className="mt-2">
          Les présentes conditions régissent l'utilisation de GermySoft-Predict, édité par <Company legal={legal} />, et la vente des abonnements
          payants. Créer un compte ou souscrire un abonnement vaut acceptation de ces conditions.
        </p>
      </section>
      <section>
        <h2>2. Nature du service et absence de garantie</h2>
        <ul>
          <li>
            Les probabilités affichées sont des estimations statistiques, jamais des certitudes. Un résultat passé ne préjuge pas des résultats
            futurs.
          </li>
          <li>
            Le service ne place aucun pari, ne conseille aucune mise et ne garantit aucun gain. Toute décision de parier relève de votre seule
            responsabilité.
          </li>
          <li>Les données sportives et les cotes proviennent de fournisseurs tiers et peuvent comporter des retards ou des erreurs.</li>
        </ul>
      </section>
      <section>
        <h2>3. Accès et compte</h2>
        <p className="mt-2">
          Le service est réservé aux personnes majeures (18 ans et plus). Vous êtes responsable de la confidentialité de vos identifiants. Un compte
          peut être suspendu en cas de fraude, d'usage abusif ou de non-respect des présentes conditions ; le motif vous est indiqué.
        </p>
      </section>
      <section>
        <h2>4. Offres, prix et paiement</h2>
        <ul>
          <li>Les offres, leurs quotas et leurs prix en francs CFA (XOF) sont affichés sur la page Abonnements au moment de l'achat.</li>
          <li>Les abonnements sont prépayés : chaque mois acheté correspond à 30 jours. Il n'y a aucun renouvellement ni prélèvement automatique.</li>
          <li>
            Le paiement est réalisé sur la page sécurisée d'un prestataire de paiement. GermySoft-Predict ne voit ni ne conserve vos codes de
            paiement.
          </li>
          <li>L'offre est activée dès que le prestataire confirme le paiement, pour le montant exact de la commande. Un reçu numéroté est émis.</li>
          <li>
            Prolonger la même offre ajoute la période à l'échéance en cours. Passer à une offre supérieure prend effet immédiatement ; les jours
            restants sont convertis au prorata des prix mensuels.
          </li>
        </ul>
      </section>
      <section>
        <h2>5. Remboursement et réclamations</h2>
        <p className="mt-2">
          Toute réclamation ou demande de remboursement est à adresser à <Value v={legal.email} />. Elle est examinée au cas par cas. Un remboursement
          accordé met fin à la période d'abonnement correspondante.
        </p>
      </section>
      <section>
        <h2>6. Jeu responsable</h2>
        <p className="mt-2">
          Des outils sont à votre disposition dans votre profil : rappel du temps passé, limite quotidienne, pause et auto-exclusion. Une limite se
          resserre immédiatement et ne peut être relevée qu'après un délai de réflexion de {coolingOffHours} heures. Aucun achat n'est possible
          pendant une auto-exclusion.
        </p>
      </section>
      <section>
        <h2>7. Données personnelles</h2>
        <p className="mt-2">
          Le traitement de vos données est décrit dans la{" "}
          <Link to="/confidentialite" className="underline underline-offset-2">
            politique de confidentialité
          </Link>
          .
        </p>
      </section>
      <section>
        <h2>8. Responsabilité</h2>
        <p className="mt-2">
          <Company legal={legal} /> met en œuvre les moyens raisonnables pour assurer la disponibilité et l'exactitude du service, sans pouvoir
          garantir une disponibilité continue. Sa responsabilité ne saurait être engagée pour des pertes liées à des paris.
        </p>
      </section>
      <section>
        <h2>9. Modification et droit applicable</h2>
        <p className="mt-2">
          Ces conditions peuvent évoluer ; la date de mise à jour figure en haut de cette page. Elles sont soumises au droit ivoirien.
        </p>
      </section>
    </LegalLayout>
  );
}

export function Privacy() {
  const { legal } = useLegal();
  return (
    <LegalLayout title="Politique de confidentialité">
      <section>
        <h2>Responsable du traitement</h2>
        <p className="mt-2">
          <Company legal={legal} />, <Value v={legal.address ?? legal.city} />. Contact : <Value v={legal.email} />. Déclaration ou autorisation
          auprès de l'ARTCI : <Value v={legal.dataProtection} />.
        </p>
        <p>Cadre applicable : loi n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel.</p>
      </section>
      <section>
        <h2>Données traitées</h2>
        <ul>
          <li>Compte : adresse e-mail, nom affiché, pays, fuseau horaire, confirmation de majorité et d'acceptation des conditions.</li>
          <li>Utilisation : quotas consommés, temps d'utilisation quotidien, favoris, combinaisons enregistrées, préférences de notification.</li>
          <li>Jeu responsable : limites choisies, pause ou auto-exclusion.</li>
          <li>
            Paiements : commandes, montants, statut, moyen de paiement indiqué par le prestataire et reçus. Aucun code de paiement n'est reçu ni
            conservé.
          </li>
          <li>Sécurité : journal des actions d'administration.</li>
        </ul>
      </section>
      <section>
        <h2>Finalités</h2>
        <ul>
          <li>Fournir le service, appliquer les quotas de votre offre et les outils de jeu responsable.</li>
          <li>Encaisser les abonnements et émettre les reçus.</li>
          <li>Envoyer les notifications que vous avez activées.</li>
          <li>Prévenir la fraude et sécuriser les comptes.</li>
        </ul>
      </section>
      <section>
        <h2>Destinataires</h2>
        <ul>
          <li>Supabase : hébergement de la base de données et authentification (Union européenne).</li>
          <li>Le prestataire de paiement choisi (CinetPay ou Paystack) : uniquement pour les paiements.</li>
          <li>Le service d'envoi d'e-mails, si vous activez les notifications par e-mail.</li>
          <li>Les fournisseurs d'intelligence artificielle ne reçoivent que des données sportives, jamais vos données personnelles.</li>
        </ul>
      </section>
      <section>
        <h2>Durées de conservation</h2>
        <p className="mt-2">
          Les données du compte sont conservées tant que le compte existe. Les commandes payées et les reçus sont conservés pour les obligations
          comptables, même après la suppression du compte, sans lien avec celui-ci.
        </p>
      </section>
      <section>
        <h2>Vos droits</h2>
        <p className="mt-2">
          Vous pouvez accéder à vos données, les rectifier, les exporter et supprimer votre compte depuis votre profil. Pour toute autre demande,
          écrivez à <Value v={legal.email} />.
        </p>
      </section>
    </LegalLayout>
  );
}

export function ResponsibleGaming() {
  const { helpText, coolingOffHours } = useLegal();
  return (
    <LegalLayout title="Jeu responsable">
      <section>
        <p>
          Parier comporte un risque de perte. Les estimations de GermySoft-Predict décrivent des probabilités, pas des certitudes : même un événement
          très probable peut ne pas se produire.
        </p>
      </section>
      <section>
        <h2>Vos outils</h2>
        <ul>
          <li>Rappel du temps passé : une notification à intervalle régulier.</li>
          <li>Limite quotidienne : au-delà, l'accès est suspendu jusqu'à minuit (UTC), sur tous vos appareils.</li>
          <li>Délai de réflexion : une limite se resserre immédiatement mais ne se relève ou ne se retire qu'après {coolingOffHours} heures.</li>
          <li>
            Pause (1 ou 3 jours) et auto-exclusion (7 jours à 1 an) : l'accès est bloqué jusqu'au terme choisi, sans levée anticipée possible, et
            aucun achat n'est possible.
          </li>
        </ul>
        <p className="mt-3">
          Ces réglages se trouvent dans votre{" "}
          <Link to="/profil" className="underline underline-offset-2">
            profil
          </Link>
          .
        </p>
      </section>
      <section>
        <h2>Signes d'alerte</h2>
        <ul>
          <li>Miser plus que prévu ou chercher à « se refaire » après une perte.</li>
          <li>Emprunter ou utiliser l'argent destiné à d'autres dépenses pour parier.</li>
          <li>Penser aux paris en permanence, cacher son activité à ses proches.</li>
          <li>Ressentir de l'irritabilité lorsqu'on essaie de réduire.</li>
        </ul>
      </section>
      <section>
        <h2>Trouver de l'aide</h2>
        {helpText ? (
          <p className="mt-2 whitespace-pre-line">{helpText}</p>
        ) : (
          <p className="mt-2">Parlez-en à un proche, à votre médecin ou à un professionnel de santé.</p>
        )}
      </section>
    </LegalLayout>
  );
}
