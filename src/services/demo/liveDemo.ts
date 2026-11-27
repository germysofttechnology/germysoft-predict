/**
 * Direct en mode DÉMONSTRATION : déroulé FICTIF et déterministe des rencontres du jour.
 * Les buts sont tirés une fois par rencontre (loi de Poisson sur les buts attendus du
 * moteur de démonstration, minutes uniformes), puis révélés selon l'heure courante.
 * Aucun de ces scores n'a eu lieu.
 */
import { hashSeed, mulberry32 } from "@engine/math.ts";
import type { MatchInsight, MatchStatus } from "@/types/domain";
import type { LiveMatch } from "@/types/live";

function poissonDraw(lambda: number, u: () => number): number {
  const l = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= u();
  } while (p > l && k < 12);
  return k - 1;
}

/** Minute de jeu et phase selon les minutes écoulées depuis le coup d'envoi (mi-temps de 15 minutes). */
export function demoClock(elapsed: number): { status: MatchStatus; minute: number | null; phase: string | null } {
  if (elapsed < 0) return { status: "scheduled", minute: null, phase: null };
  if (elapsed <= 47) return { status: "live", minute: Math.max(1, Math.floor(elapsed)), phase: "1H" };
  if (elapsed <= 62) return { status: "live", minute: 45, phase: "HT" };
  if (elapsed <= 110) return { status: "live", minute: Math.min(93, Math.floor(elapsed - 17)), phase: "2H" };
  return { status: "finished", minute: null, phase: null };
}

export function demoLive(i: MatchInsight, now = new Date()): LiveMatch {
  const kickoff = new Date(i.match.kickoff).getTime();
  const elapsed = (now.getTime() - kickoff) / 60_000;
  const clock = demoClock(elapsed);
  const xg = i.engine?.expectedGoals ?? { home: 1.4, away: 1.1 };
  const rng = mulberry32(hashSeed(`germysoft-demo-live:${i.match.id}`));
  const goals = [
    ...Array.from({ length: poissonDraw(xg.home, rng) }, () => ({ side: "home" as const, minute: 1 + Math.floor(rng() * 93) })),
    ...Array.from({ length: poissonDraw(xg.away, rng) }, () => ({ side: "away" as const, minute: 1 + Math.floor(rng() * 93) })),
  ];
  const played = clock.status === "finished" ? 999 : (clock.minute ?? -1);
  const score =
    clock.status === "scheduled"
      ? null
      : {
          home: goals.filter((g) => g.side === "home" && g.minute <= played).length,
          away: goals.filter((g) => g.side === "away" && g.minute <= played).length,
        };
  return {
    insight: { ...i, match: { ...i.match, status: clock.status } },
    status: clock.status,
    score,
    minute: clock.minute,
    phase: clock.phase,
    updatedAt: clock.status === "scheduled" ? null : new Date(Math.min(now.getTime(), kickoff + 110 * 60_000)).toISOString(),
  };
}
