/// <reference lib="webworker" />
// Calcul de l'historique fictif hors du fil principal (le moteur est ajusté pour chaque ligue).
import { demoHistory } from "./historyDemo";

self.onmessage = (e: MessageEvent<{ now: number }>) => {
  postMessage(demoHistory(new Date(e.data.now)));
};
