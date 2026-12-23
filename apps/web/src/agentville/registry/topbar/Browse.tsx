import { useState } from "react";
import "../../browser/panel.css";
import { BrowserPanel } from "../../browser/BrowserPanel";
import { Artifacts } from "../../artifacts/Artifacts";

export default function Browse() {
  const [covered, setCovered] = useState(false);
  return (
    <>
      <BrowserPanel covered={covered} />
      <Artifacts onOpenChange={setCovered} />
    </>
  );
}
