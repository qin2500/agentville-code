import { brandText } from "@t3tools/shared/agentvilleBrand";
import { CliOutput } from "effect/cli";

/**
 * Upstream's help strings keep their "T3 Code" copy so they merge cleanly, and the build-time
 * brand transform does not cover the server, so the rendered help is branded here.
 */
export const agentvilleHelpLayer = (
  formatter: CliOutput.Formatter = CliOutput.defaultFormatter(),
) =>
  CliOutput.layer({
    ...formatter,
    formatHelpDoc: (doc) => brandText(formatter.formatHelpDoc(doc)),
  });
