import { formatOdds, formatPercent } from "@/lib/format";
import { compareBookmakers } from "@/lib/odds/compare";
import type { OddsSnapshot } from "@/types/domain";

const OUTCOMES = ["home", "draw", "away"] as const;

/** Cotes 1X2 de chaque bookmaker pour un match, la meilleure de chaque issue en évidence. */
export function BookmakerComparison({ books }: { books: OddsSnapshot[] }) {
  const { rows, best } = compareBookmakers(books);
  if (rows.length === 0) return null;
  if (rows.length === 1) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">Un seul bookmaker relève des cotes complètes pour ce match : pas de comparaison possible.</p>
    );
  }

  return (
    <div className="mt-4">
      <h4 className="text-sm font-semibold">Comparateur de bookmakers</h4>
      <div className="mt-2 overflow-x-auto rounded-md border" tabIndex={0}>
        <table className="w-full text-sm">
          <caption className="sr-only">Cotes 1X2 par bookmaker, meilleure cote de chaque issue en gras</caption>
          <thead className="bg-panel-raised text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-2 py-1.5 text-left font-medium">
                Bookmaker
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                1
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                X
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                2
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-medium">
                Marge
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.bookmaker} className="border-t">
                <th scope="row" className="px-2 py-1.5 text-left font-normal">
                  {row.bookmaker}
                </th>
                {OUTCOMES.map((k) => (
                  <td
                    key={k}
                    className={`px-2 py-1.5 text-right tabular ${best?.[k].bookmaker === row.bookmaker ? "font-semibold text-primary" : ""}`}
                  >
                    {formatOdds(row[k])}
                  </td>
                ))}
                <td className="px-2 py-1.5 text-right tabular text-muted-foreground">{formatPercent(row.margin, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Triés par marge croissante. Une marge plus basse signifie un prélèvement plus faible du bookmaker.
      </p>
    </div>
  );
}
