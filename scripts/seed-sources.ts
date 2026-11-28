import { disconnectPrisma } from "../src/database/prisma.js";
import { seedCandidateSources } from "../src/ingestion/source-manager.js";

/** Seeds candidate feeds; each is fetched and parsed, and enabled only if it verifies. Safe to re-run. */
async function main(): Promise<void> {
  const results = await seedCandidateSources();
  for (const r of results) console.log(`${r.enabled ? "ENABLED " : "disabled"}  ${r.name}  -  ${r.detail}`);
  console.log("\nTip: manage sources later with /sources in Discord.");
}

main()
  .catch((err: unknown) => {
    console.error("Seeding failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => void disconnectPrisma());
