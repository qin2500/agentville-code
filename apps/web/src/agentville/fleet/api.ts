import { EngineRequestError } from "@t3tools/agentville-client";
import { villageFetch, type villageStore } from "../village/store";

export type Snapshot = NonNullable<ReturnType<typeof villageStore.getState>["snapshot"]>;
export type Recipient = { id: string; name: string };
export type Result = { id: string; status: string; detail?: string };

async function request(path: string, body?: unknown) {
  const response = await villageFetch(
    "/api/agentville/" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  if (!response.ok)
    throw new EngineRequestError(path, response.status, await response.json().catch(() => null));
  return response;
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  return (await request(path, body)).json();
}

export async function broadcast(
  body: { confirm: string; ids: string[]; text: string },
  update: (result: Result) => void,
) {
  const stream = (await request("broadcast/send", body)).body;
  if (!stream) throw new Error("Missing delivery stream");
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Connection lost. Some agents may have received the message.");
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.done) return;
        if (event.id) update(event);
      }
    }
  } finally {
    reader.releaseLock();
  }
}
