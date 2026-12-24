import { expect, it } from "vite-plus/test";

import { searchSettings } from "../../components/settings/settingsSearch";

it.each([
  ["auto-switch", "agentville-usage"],
  ["low priority", "agentville-usage"],
  ["free reset", "agentville-usage"],
  ["compact large idle jobs", "agentville-usage"],
  ["chime when an agent stalls", "agentville-notifications"],
  ["homes per city", "agentville-village"],
  ["routing", "agentville-gateway"],
])("the settings search finds %s", (query, section) => {
  expect(searchSettings(query).map((item) => item.id)).toContain(section);
});
