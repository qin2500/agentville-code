/**
 * The server's side of the desktop app's per-launch secret. A heap snapshot writes every value in
 * memory to disk, `Redacted` ones too, so the server keeps the secret's SHA-256 only, and takes the
 * secret out of each request that carries it: an open connection holds on to its last request.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's Digest is effectful; startup and each request hash one short value synchronously.
import * as NodeCrypto from "node:crypto";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { AGENTVILLE_HUMAN_HEADER } from "@t3tools/shared/agentvilleHumanActions";
import type { HttpServerRequest } from "effect/http";

export const hashHumanSecret = (secret: string): Uint8Array =>
  NodeCrypto.createHash("sha256").update(secret).digest();

/** The hash of what the request presents as the secret, if it presents anything. */
export function takeHumanSecretHash(
  request: HttpServerRequest.HttpServerRequest,
): Uint8Array | undefined {
  const presented = request.headers[AGENTVILLE_HUMAN_HEADER];
  if (presented === undefined) return undefined;
  const { headers, rawHeaders } = NodeHttpServerRequest.toIncomingMessage(request);
  delete headers[AGENTVILLE_HUMAN_HEADER];
  // A middleware that changed the request's headers left it a copy of its own.
  delete (request.headers as Record<string, string>)[AGENTVILLE_HUMAN_HEADER];
  for (let name = 0; name < rawHeaders.length; name += 2) {
    if (rawHeaders[name]!.toLowerCase() === AGENTVILLE_HUMAN_HEADER) rawHeaders[name + 1] = "";
  }
  return hashHumanSecret(presented);
}
