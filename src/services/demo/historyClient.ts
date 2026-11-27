/**
 * Accès à l'historique fictif : calcul dans un Web Worker (quelques secondes),
 * repli sur le fil principal si les workers sont indisponibles. Un seul calcul par jour.
 */
import { demoHistory, type DemoHistory } from "./historyDemo";

let pending: { day: string; promise: Promise<DemoHistory> } | null = null;

function inWorker(now: number): Promise<DemoHistory> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./historyWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<DemoHistory>) => {
      resolve(e.data);
      worker.terminate();
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error(e.message || "Worker indisponible"));
    };
    worker.postMessage({ now });
  });
}

export function loadDemoHistory(now: Date = new Date()): Promise<DemoHistory> {
  const day = now.toDateString();
  if (pending?.day === day) return pending.promise;
  const t = now.getTime();
  const promise =
    typeof Worker === "undefined"
      ? Promise.resolve().then(() => demoHistory(now))
      : inWorker(t).catch(() => new Promise<DemoHistory>((resolve) => setTimeout(() => resolve(demoHistory(now)), 0)));
  pending = { day, promise };
  return promise;
}
