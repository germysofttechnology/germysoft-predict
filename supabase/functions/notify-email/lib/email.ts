/**
 * Envoi des notifications par e-mail via Resend (https://resend.com/docs/api-reference).
 * Logique pure, testée par Vitest ; l'Edge Function ne fait que l'orchestrer.
 */

export interface PendingEmail {
  id: string;
  email: string | null;
  display_name: string | null;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
}

export interface EmailSettings {
  from: string | null;
  appUrl: string | null;
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class EmailError extends Error {
  constructor(
    message: string,
    readonly kind: "missing_config" | "auth" | "rate_limit" | "rejected" | "unavailable",
  ) {
    super(message);
  }
}

const RESEND = "https://api.resend.com";

export function parseEmailSettings(v: unknown): EmailSettings {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  return {
    from: typeof o.from === "string" && o.from.trim() ? o.from.trim() : null,
    appUrl: typeof o.appUrl === "string" && /^https:\/\//.test(o.appUrl) ? o.appUrl.replace(/\/+$/, "") : null,
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Lien absolu vers l'application (liens internes uniquement), sinon null. */
export function absoluteLink(link: string | null, appUrl: string | null): string | null {
  if (!link || !appUrl || !link.startsWith("/") || link.startsWith("//")) return null;
  return `${appUrl}/#${link}`;
}

export function renderEmail(n: PendingEmail, settings: EmailSettings): { subject: string; text: string; html: string } {
  const link = absoluteLink(n.link, settings.appUrl);
  const prefs = absoluteLink("/parametres", settings.appUrl);
  const greeting = n.display_name ? `Bonjour ${n.display_name},` : "Bonjour,";
  const footer =
    "Vous recevez cet e-mail car l'envoi par e-mail est activé dans Paramètres › Notifications de GermySoft-Predict. " +
    "Les probabilités affichées sont des estimations statistiques, jamais des certitudes. Réservé aux personnes majeures.";
  const text = [
    greeting,
    "",
    n.title,
    n.body,
    link ? `\nVoir dans GermySoft-Predict : ${link}` : "",
    "",
    "—",
    footer,
    prefs ? `Gérer les notifications : ${prefs}` : "",
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n")
    .trim();
  const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:24px;background:#f4f6fa;font-family:Arial,Helvetica,sans-serif;color:#0b1220">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;border:1px solid #dde3ee">
<tr><td style="padding:20px 24px;border-bottom:1px solid #dde3ee;font-weight:bold;font-size:15px">GermySoft-Predict</td></tr>
<tr><td style="padding:24px">
<p style="margin:0 0 12px;font-size:14px">${escapeHtml(greeting)}</p>
<p style="margin:0 0 8px;font-size:17px;font-weight:bold">${escapeHtml(n.title)}</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.5">${escapeHtml(n.body)}</p>
${link ? `<p style="margin:0 0 4px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px">Voir dans GermySoft-Predict</a></p>` : ""}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #dde3ee;font-size:12px;line-height:1.5;color:#5b6474">${escapeHtml(footer)}${
    prefs ? ` <a href="${escapeHtml(prefs)}" style="color:#5b6474">Gérer les notifications</a>.` : ""
  }</td></tr></table></body></html>`;
  return { subject: n.title.slice(0, 180), text, html };
}

function classify(status: number, message: string): EmailError {
  if (status === 401 || status === 403) return new EmailError(`Resend : clé refusée (HTTP ${status}). ${message}`.trim(), "auth");
  if (status === 429) return new EmailError("Resend : limite d'envoi atteinte, nouvel essai au prochain passage.", "rate_limit");
  if (status === 400 || status === 422) return new EmailError(`Resend : envoi refusé (${message || `HTTP ${status}`}).`, "rejected");
  return new EmailError(`Resend : service indisponible (HTTP ${status}).`, "unavailable");
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const b = await res.json();
    return typeof b?.message === "string" ? b.message.slice(0, 200) : "";
  } catch {
    return "";
  }
}

/** Test de connexion réel : liste des domaines (aucun e-mail envoyé). */
export async function resendHealth(key: string, from: string | null, fetcher: Fetch): Promise<string> {
  const res = await fetcher(`${RESEND}/domains`, { headers: { Authorization: `Bearer ${key}` } });
  if (!res.ok) throw classify(res.status, await errorMessage(res));
  const body = await res.json().catch(() => ({}));
  const domains: { name?: string; status?: string }[] = Array.isArray(body?.data) ? body.data : [];
  if (!from) return `Clé valide (${domains.length} domaine${domains.length > 1 ? "s" : ""}). Renseignez l'expéditeur pour activer l'envoi.`;
  const domain = /@([^>\s]+)>?$/.exec(from)?.[1]?.toLowerCase();
  const d = domains.find((x) => x.name?.toLowerCase() === domain);
  if (!d) throw new EmailError(`Resend : le domaine ${domain ?? "de l'expéditeur"} n'est pas ajouté au compte.`, "missing_config");
  if (d.status !== "verified")
    throw new EmailError(`Resend : le domaine ${domain} n'est pas encore vérifié (${d.status ?? "état inconnu"}).`, "missing_config");
  return `Clé valide, domaine ${domain} vérifié.`;
}

export async function sendEmail(
  key: string,
  from: string,
  to: string,
  mail: { subject: string; text: string; html: string },
  fetcher: Fetch,
): Promise<string> {
  const res = await fetcher(`${RESEND}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject: mail.subject, text: mail.text, html: mail.html }),
  });
  if (!res.ok) throw classify(res.status, await errorMessage(res));
  const body = await res.json().catch(() => ({}));
  return typeof body?.id === "string" ? body.id : "";
}

export interface DispatchDeps {
  claim(limit: number): Promise<PendingEmail[]>;
  mark(id: string, ok: boolean, error?: string): Promise<void>;
  /** Remet un message en attente (limite de débit, clé refusée, service indisponible). */
  release(id: string): Promise<void>;
  send(n: PendingEmail): Promise<void>;
  pause?(ms: number): Promise<void>;
}

/** Envoie un lot ; s'arrête au premier problème global (débit, clé, service) : le reste est remis en attente. */
export async function dispatch(deps: DispatchDeps, limit = 40): Promise<{ sent: number; failed: number; deferred: number; stop?: string }> {
  const batch = await deps.claim(limit);
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < batch.length; i++) {
    const n = batch[i];
    if (!n.email) {
      await deps.mark(n.id, false, "Adresse e-mail inconnue.");
      failed++;
      continue;
    }
    try {
      await deps.send(n);
      await deps.mark(n.id, true);
      sent++;
    } catch (e) {
      const err = e instanceof EmailError ? e : new EmailError(String(e), "unavailable");
      if (err.kind === "rate_limit" || err.kind === "auth" || err.kind === "unavailable") {
        // Problème global : ce message et les suivants repartent en attente (abandonnés après 24 h par la maintenance)
        for (const rest of batch.slice(i)) await deps.release(rest.id);
        return { sent, failed, deferred: batch.length - i, stop: err.message };
      }
      await deps.mark(n.id, false, err.message);
      failed++;
    }
    if (deps.pause && i < batch.length - 1) await deps.pause(550);
  }
  return { sent, failed, deferred: 0 };
}
