import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProviderDriverKind } from "@t3tools/contracts";
import { AGENTVILLE_CODE_USER_GUIDES_URL } from "@t3tools/shared/agentvilleCodeIdentity";
import { T } from "gt-react";
import { InfoIcon } from "lucide-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { Alert, AlertDescription } from "../ui/alert";

const MULTIPLE_ACCOUNTS_FAQ_URL = `${AGENTVILLE_CODE_USER_GUIDES_URL}/faq.md#can-i-add-a-bunch-of-accounts-for-one-provider`;

/**
 * Shown while adding a second Claude provider on this computer. The Account menu keeps this
 * computer's Claude logins only, so the note would be wrong for Codex and for other machines.
 */
export function MultipleAccountsNote({
  environmentId,
  driver,
}: {
  readonly environmentId: EnvironmentId;
  readonly driver: ProviderDriverKind;
}) {
  const hasAccountMenu = usePrimaryEnvironmentId() === environmentId && driver === "claudeAgent";
  const hasSignedInAccount = useAtomValue(
    providersIgnoringCheckedAtAtom(environmentId),
    (providers) =>
      hasAccountMenu &&
      providers.some(
        (provider) => provider.driver === driver && provider.auth.status === "authenticated",
      ),
  );
  if (!hasSignedInAccount) return null;
  return (
    <Alert variant="info" role="note">
      <InfoIcon aria-hidden />
      <AlertDescription>
        <p>
          <T>
            You can keep several Claude accounts in the Village's Account menu. You don't need a
            second provider for that.{" "}
            <a
              href={MULTIPLE_ACCOUNTS_FAQ_URL}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              More info
            </a>
          </T>
        </p>
      </AlertDescription>
    </Alert>
  );
}
