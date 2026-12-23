import type { Env } from "./env";
import { activeAccounts, now, DAY, HOUR } from "./db";
import { resumeDue, notify } from "./engine";
import { fetchMe, refreshToken } from "./meta";
import { encrypt } from "./crypto";
import { startBroadcast } from "./api/broadcasts";
import { cleanupConnect } from "./connect";

export async function cron(env: Env, at: number): Promise<void> {
  const minute = Math.floor(at / 60_000);
  const accounts = await activeAccounts(env);
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      console.error(`cron ${name} failed`, e);
    }
  };

  if (accounts.length)
    await step("broadcasts", async () => {
      const due = await env.DB.prepare("SELECT id FROM broadcasts WHERE status = 'scheduled' AND scheduled_at <= ?1").bind(now()).all<{ id: number }>();
      for (const b of due.results) await startBroadcast(env, b.id);
    });
  // A broadcast that is still "sending" after a day lost a queue message; everyone's 24-hour window has closed.
  if (minute % 60 === 23)
    await step("stuck broadcasts", () => env.DB.prepare("UPDATE broadcasts SET status = 'sent', failed = MAX(failed, total - sent) WHERE status = 'sending' AND sent_at < ?1").bind(now() - DAY).run());
  for (const acct of accounts) {
    await step("resume", () => resumeDue(env, acct));
    // Keep each brand's name, followers and profile picture fresh (Instagram picture URLs expire).
    if (minute % 360 === 13)
      await step("profile", async () => {
        const me = await fetchMe(env, acct.conn);
        await env.DB.prepare("UPDATE ig_accounts SET username = COALESCE(?2, username), name = COALESCE(?3, name), picture = COALESCE(?4, picture), followers = COALESCE(?5, followers) WHERE id = ?1")
          .bind(acct.id, me.username ?? null, me.name ?? null, me.profile_picture_url ?? null, me.followers_count ?? null)
          .run();
      });
    // Long-lived tokens last 60 days; refresh when fewer than 10 remain (checked hourly).
    if (minute % 60 === 7)
      await step("token", async () => {
        if (acct.token_expires_at - now() > 10 * DAY) return;
        if (acct.mode === "unified") {
          // System-user tokens are not refreshed by API; warn so the owner can reconnect in time.
          if (minute % 1440 === 7) await notify(env, "error", `The Instagram connection for @${acct.username ?? acct.id} expires soon. Reconnect it in Settings → Brands.`, null);
          return;
        }
        try {
          const t = await refreshToken(acct.token);
          await env.DB.prepare("UPDATE ig_accounts SET token_enc = ?2, token_expires_at = ?3 WHERE id = ?1").bind(acct.id, await encrypt(env.ENCRYPTION_KEY, t.token), now() + t.expiresIn * 1000).run();
        } catch (e) {
          await notify(env, "error", `Instagram token refresh failed for @${acct.username ?? acct.id}. Reconnect it in Settings → Brands.`, null);
          throw e;
        }
      });
  }

  // Housekeeping once an hour.
  if (minute % 60 === 31)
    await step("cleanup", async () => {
      const t = now();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(t),
        env.DB.prepare("DELETE FROM login_attempts WHERE at < ?1").bind(t - DAY),
        env.DB.prepare("DELETE FROM oauth_states WHERE created_at < ?1").bind(t - HOUR),
        env.DB.prepare("DELETE FROM webhook_seen WHERE at < ?1").bind(t - 7 * DAY),
        env.DB.prepare("DELETE FROM send_log WHERE at < ?1").bind(t - 30 * DAY),
        env.DB.prepare("DELETE FROM audit_log WHERE at < ?1").bind(t - 365 * DAY),
        env.DB.prepare("DELETE FROM automation_runs WHERE status IN ('done','cancelled','failed') AND updated_at < ?1").bind(t - 180 * DAY),
      ]);
      await cleanupConnect(env);
    });
}
