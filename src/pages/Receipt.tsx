import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Logo } from "@/components/brand/Logo";
import { ErrorState } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { fetchReceipt, formatXof, type LegalInfo, LEGAL_LABELS, PROVIDER_LABELS } from "@/services/billing";
import { formatDateShort, formatDateTime } from "@/lib/format";

interface Line {
  label: string;
  quantity: number;
  unit_price_xof: number;
  total_xof: number;
  period_start: string | null;
  period_end: string | null;
}

const SELLER_FIELDS: (keyof LegalInfo)[] = ["legalForm", "capital", "address", "city", "rccm", "taxId", "phone", "email"];

/** Reçu de paiement imprimable. Les informations du vendeur sont celles enregistrées au moment du paiement. */
export default function Receipt() {
  const { id = "" } = useParams();
  const receipt = useQuery({ queryKey: ["receipt", id], queryFn: () => fetchReceipt(id), enabled: /^[0-9a-f-]{36}$/i.test(id) });
  const r = receipt.data;
  const seller = (r?.seller ?? {}) as LegalInfo;
  const buyer = (r?.buyer ?? {}) as { name?: string | null; email?: string | null };
  const lines = (Array.isArray(r?.lines) ? r?.lines : []) as unknown as Line[];

  return (
    <div className="min-h-screen bg-background px-4 py-6 print:bg-white print:p-0 sm:px-8">
      <div className="mx-auto mb-5 flex max-w-3xl items-center justify-between gap-3 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link to="/abonnements">
            <ArrowLeft /> Abonnements
          </Link>
        </Button>
        {r && (
          <Button size="sm" onClick={() => window.print()}>
            <Printer /> Imprimer ou enregistrer en PDF
          </Button>
        )}
      </div>

      <article className="panel mx-auto max-w-3xl p-6 print:border-0 print:shadow-none sm:p-10">
        {receipt.isLoading && <Skeleton className="h-96" />}
        {receipt.isError && <ErrorState error={receipt.error} onRetry={() => receipt.refetch()} />}
        {!receipt.isLoading && !receipt.isError && !r && (
          <p className="text-sm text-muted-foreground">Reçu introuvable ou inaccessible avec ce compte.</p>
        )}
        {r && (
          <>
            <header className="flex flex-wrap items-start justify-between gap-6 border-b pb-6">
              <div>
                <Logo />
                <p className="mt-4 text-sm font-semibold">{seller.companyName ?? "GermySoft-Technology"}</p>
                <dl className="mt-1 space-y-0.5 text-[13px] text-muted-foreground">
                  {SELLER_FIELDS.filter((k) => seller[k]).map((k) => (
                    <div key={k}>
                      {k === "address" || k === "city" || k === "phone" || k === "email" ? (
                        <dd>{seller[k]}</dd>
                      ) : (
                        <dd>
                          {LEGAL_LABELS[k]} : {seller[k]}
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              </div>
              <div className="text-right">
                <h1 className="text-xl font-semibold">Reçu de paiement</h1>
                <p className="mt-1 text-sm tabular">{r.number}</p>
                <p className="mt-1 text-[13px] text-muted-foreground">Émis le {formatDateTime(r.issued_at)}</p>
              </div>
            </header>

            <section className="grid gap-6 border-b py-6 sm:grid-cols-2">
              <div>
                <h2 className="text-[12px] font-medium text-muted-foreground">Client</h2>
                <p className="mt-1 text-sm">{buyer.name || "—"}</p>
                <p className="text-sm text-muted-foreground">{buyer.email || ""}</p>
              </div>
              <div>
                <h2 className="text-[12px] font-medium text-muted-foreground">Paiement</h2>
                <p className="mt-1 text-sm">
                  {PROVIDER_LABELS[r.provider] ?? r.provider}
                  {r.payment_method ? ` · ${r.payment_method}` : ""}
                </p>
                {r.provider_tx && <p className="text-[13px] text-muted-foreground">Référence de transaction : {r.provider_tx}</p>}
              </div>
            </section>

            <table className="mt-6 w-full text-sm">
              <thead>
                <tr className="border-b text-left text-[12px] text-muted-foreground">
                  <th className="pb-2 font-medium">Désignation</th>
                  <th className="pb-2 text-right font-medium">Qté</th>
                  <th className="pb-2 text-right font-medium">Prix unitaire</th>
                  <th className="pb-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="border-b align-top">
                    <td className="py-3 pr-3">
                      {l.label}
                      {l.period_start && l.period_end && (
                        <span className="block text-[12px] text-muted-foreground">
                          Période du {formatDateShort(l.period_start)} au {formatDateShort(l.period_end)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right tabular">{l.quantity}</td>
                    <td className="py-3 text-right tabular whitespace-nowrap">{formatXof(l.unit_price_xof)}</td>
                    <td className="py-3 text-right tabular whitespace-nowrap">{formatXof(l.total_xof)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="pt-4 text-right font-medium">
                    Total payé
                  </td>
                  <td className="pt-4 text-right text-lg font-semibold tabular whitespace-nowrap">{formatXof(r.total_xof)}</td>
                </tr>
              </tfoot>
            </table>

            <footer className="mt-10 space-y-1.5 text-[12px] leading-relaxed text-muted-foreground">
              <p>
                Ce reçu atteste un paiement reçu par {seller.companyName ?? "GermySoft-Technology"}. Il ne remplace pas une facture normalisée lorsque
                celle-ci est exigée.
              </p>
              <p>
                Abonnement prépayé, sans renouvellement automatique. L'abonnement donne accès à des analyses statistiques et ne garantit aucun gain.
              </p>
            </footer>
          </>
        )}
      </article>
    </div>
  );
}
