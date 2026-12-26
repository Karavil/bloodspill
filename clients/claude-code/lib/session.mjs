import { join } from "node:path";

/** Present when guard.sh is in the session's environment file. @param {string} sessionId */
export const guardedSessionFile = (sessionId) => join(process.env.CLAUDE_PLUGIN_DATA ?? "", "guarded", sessionId);

/** A comment line that tells guard.sh to run the command as it is. @param {string} sessionId */
export const unhideMark = (sessionId) => "bloodspill-unhide:" + sessionId;
