import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { ArtifactFrame } from "./ArtifactFrame";
import { filterArtifacts, snapshotPath } from "./model";

it("[parity:E11] keeps web and desktop snapshots sandboxed without allow-same-origin", () => {
  for (const source of [
    { src: "/artifact-view/test/index.html" },
    { srcDoc: "<script>parent.document</script>" },
  ]) {
    const html = renderToStaticMarkup(<ArtifactFrame title="Preview" source={source} />);
    expect(html).toMatch(/<iframe\b/);
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html.toLowerCase()).not.toContain("allow-same-origin");
  }
});

it("[parity:E10] searches local snapshots by title or project and rejects foreign view URLs", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  const item = {
    id,
    title: "Chart",
    project: "/demo",
    updatedAt: 1,
    versions: 1,
    url: "",
    viewable: true,
    viewUrl: `/artifact-view/${id}/index.html`,
  };
  const newer = { ...item, title: "Demo", project: "", updatedAt: 2 };
  expect(filterArtifacts([item, newer], " DEMO ")).toEqual([newer, item]);
  expect(snapshotPath(item)).toBe(item.viewUrl);
  expect(snapshotPath({ ...item, viewUrl: "https://example.org/" })).toBeNull();
  expect(snapshotPath({ ...item, viewable: false })).toBeNull();
  // The engine's own page frames an address with a key in it. This page never does (DECISIONS.md).
  const frameUrl = `/artifact-view/${id}/~${"0".repeat(64)}/index.html`;
  expect(snapshotPath({ ...item, viewUrl: frameUrl })).toBeNull();
});
