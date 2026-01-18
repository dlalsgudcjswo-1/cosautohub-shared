import cron from "node-cron";
import { config } from "../env";
import { collectGlobalDaily } from "./collectors/globalCollect";
import { collectPersonalForAllUsers } from "./collectors/personalCollect";
import { collectCustomForAllEnabledCollections } from "./collectors/customCollect";

let started = false;

export function startScheduler() {
  if (started) return;
  started = true;

  // Daily global feed (500)
  cron.schedule(
    "0 1 * * *",
    async () => {
      try {
        console.log("[scheduler] collectGlobalDaily start");
        const r = await collectGlobalDaily();
        console.log("[scheduler] collectGlobalDaily done", r);
      } catch (err) {
        console.error("[scheduler] collectGlobalDaily failed", err);
      }
    },
    { timezone: config.timezone }
  );

  // Daily personal feed (10/user)
  cron.schedule(
    "0 2 * * *",
    async () => {
      try {
        console.log("[scheduler] collectPersonalForAllUsers start");
        const r = await collectPersonalForAllUsers();
        console.log("[scheduler] collectPersonalForAllUsers done", r);
      } catch (err) {
        console.error("[scheduler] collectPersonalForAllUsers failed", err);
      }
    },
    { timezone: config.timezone }
  );

  // Daily user custom collections
  cron.schedule(
    "0 3 * * *",
    async () => {
      try {
        console.log("[scheduler] collectCustomForAllEnabledCollections start");
        const r = await collectCustomForAllEnabledCollections();
        console.log("[scheduler] collectCustomForAllEnabledCollections done", r);
      } catch (err) {
        console.error("[scheduler] collectCustomForAllEnabledCollections failed", err);
      }
    },
    { timezone: config.timezone }
  );

  // Optional bootstrap (useful in dev)
  if (config.bootstrapCollectOnStart) {
    (async () => {
      try {
        console.log(
          "[scheduler] BOOTSTRAP_COLLECT_ON_START enabled -> collecting global + personal + custom"
        );
        await collectGlobalDaily();
        await collectPersonalForAllUsers();
        await collectCustomForAllEnabledCollections();
      } catch (err) {
        console.error("[scheduler] bootstrap collection failed", err);
      }
    })();
  }
}
