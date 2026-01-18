// Fallback typing shim to keep builds deterministic even if @types/node-cron is not installed.
// If @types/node-cron is present, it will provide richer typings.
declare module "node-cron";
