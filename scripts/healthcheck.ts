/** Used by the Docker HEALTHCHECK. Exits 0 when GET /health returns 200. */
const port = process.env["HEALTH_PORT"] || "3000";
fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(4000) })
  .then((r) => process.exit(r.ok ? 0 : 1))
  .catch(() => process.exit(1));
