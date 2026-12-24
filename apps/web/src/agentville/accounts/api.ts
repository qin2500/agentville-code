import { createAccountsApi } from "@t3tools/agentville-client";
import { engineFetch } from "../engineFetch";

export const accountsApi = createAccountsApi({
  fetch: (path, init) => engineFetch(String(path), init),
});
