import { news } from "./news.js";
import { pause } from "./pause.js";
import { resume } from "./resume.js";
import { setchannel } from "./setchannel.js";
import { sources } from "./sources.js";
import { stats } from "./stats.js";
import { status } from "./status.js";
import { test } from "./test.js";
import type { Command } from "./types.js";

export const commands: readonly Command[] = [news, status, setchannel, sources, pause, resume, stats, test];
export const commandMap = new Map(commands.map((c) => [c.data.name, c]));
