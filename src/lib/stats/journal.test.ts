import { describe, expect, it } from "vitest";
import { journalSummary, settleBet, type BetInput } from "./journal";

const finished = (home: number, away: number) => ({
  status: "finished",
  home,
  away,
  decidedIn: "regular" as const,
  regularHome: home,
  regularAway: away,
  competitionKind: "league",
});

const bet = (selection: string, odds: number, stake: number, facts: BetInput["facts"]): BetInput => ({
  market: "FT_1X2",
  selection,
  odds,
  stake,
  facts,
});

describe("settleBet", () => {
  it("calcule le gain net d'une sélection gagnée", () => {
    const r = settleBet(bet("home", 2.1, 50, finished(2, 1)));
    expect(r.status).toBe("won");
    expect(r.net).toBe(55);
  });

  it("compte la mise perdue", () => {
    const r = settleBet(bet("away", 3.5, 20, finished(2, 1)));
    expect(r.status).toBe("lost");
    expect(r.net).toBe(-20);
  });

  it("rembourse une rencontre annulée sans résultat", () => {
    const r = settleBet(bet("home", 2, 10, { ...finished(0, 0), status: "cancelled" }));
    expect(r.status).toBe("void");
    expect(r.net).toBe(0);
  });

  it("laisse en attente une rencontre non terminée, sans résultat inventé", () => {
    const r = settleBet(
      bet("draw", 3.2, 10, { ...finished(0, 0), status: "scheduled", home: null, away: null, regularHome: null, regularAway: null }),
    );
    expect(r.status).toBe("unsettled");
    expect(r.net).toBeNull();
  });

  it("règle sur le score réglementaire, pas sur le vainqueur de prolongation", () => {
    const r = settleBet(bet("draw", 3.0, 10, { ...finished(2, 2), decidedIn: "extra_time", regularHome: 1, regularAway: 1 }));
    expect(r.status).toBe("won");
    expect(r.net).toBe(20);
  });
});

describe("journalSummary", () => {
  it("n'agrège que les sélections réglées pour le retour sur mise", () => {
    const s = journalSummary([
      { status: "won", stake: 50, net: 55 },
      { status: "lost", stake: 20, net: -20 },
      { status: "void", stake: 10, net: 0 },
      { status: "unsettled", stake: 30, net: null },
    ]);
    expect(s).toMatchObject({ count: 4, won: 1, lost: 1, void: 1, pending: 1, stakedSettled: 70, net: 35 });
    expect(s.roi).toBeCloseTo(35 / 70, 10);
  });

  it("n'annonce aucun retour sans mise réglée", () => {
    const s = journalSummary([{ status: "unsettled", stake: 30, net: null }]);
    expect(s.roi).toBeNull();
    expect(s.net).toBe(0);
  });
});
