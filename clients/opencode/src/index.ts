import { setup } from "./v2.ts";
import { server } from "./v1.ts";

/** OpenCode 2 reads "id" and "setup". OpenCode 1.18.29 and later reads "server". */
export default { id: "bloodspill", setup, server };
