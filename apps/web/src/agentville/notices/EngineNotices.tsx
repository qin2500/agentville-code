/**
 * What the village's top bar tells and the person must know anywhere: an automatic account switch
 * and the account notice, once each, and on the other pages the warnings that hold until fixed.
 */
import { SpendReport, UsagePause } from "@t3tools/agentville-client";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useAccountNoticeToast } from "../accounts/accountNotice";
import { blockedText } from "../accounts/logic";
import { useFleetNudge } from "../fleet/nudge";
import { useHandoffNotice } from "../handoffs/waiting";
import { openSurface } from "../settings/surfaces";
import { useSwitchAnnouncement } from "../usage/announce";
import { banner } from "../usage/display";
import { useReading } from "../usage/engine";
import { villageStore } from "../village/store";
import { useEngineProblem } from "./engineProblem";
import { endOutage, noteOutage, outageBefore } from "./outage";

/** Failed polls in a row, about half a minute: an engine that restarts is back before that. */
const DOWN_AFTER = 7;

interface Notice {
  /** A change of what is wrong changes the id, so a notice that was closed comes back for it. */
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly action: string;
  readonly run: () => void;
}

/** A toast that stays while its trouble does, or until it is closed. */
function Standing({ notice, hidden }: { notice: Notice; hidden: boolean }) {
  const { title, detail, action } = notice;
  const toast = useRef<string | null>(null);
  const closed = useRef(false);
  const run = useStableCallback(notice.run);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the toast lives outside React and follows this notice
  useEffect(() => {
    if (hidden || closed.current) return;
    const id = toastManager.add({
      type: "warning",
      title,
      description: detail,
      timeout: 0,
      actionProps: { children: action, onClick: run },
      onClose: () => {
        if (toast.current === id) closed.current = true;
      },
    });
    toast.current = id;
    return () => {
      toast.current = null;
      toastManager.close(id);
    };
  }, [action, detail, hidden, run, title]);
  return null;
}

/**
 * How often in a row the engine did not answer, and whether it had answered before. After a reload
 * the count goes on with the first poll that fails again.
 */
function useEngineDown() {
  const [down, setDown] = useState({ failed: 0, answered: false });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts the failed polls of the engine store
  useEffect(() => {
    let failed = 0;
    const unsubscribe = villageStore.subscribe(() => {
      const { error, snapshot } = villageStore.getState();
      if (error === null) endOutage();
      const before = outageBefore();
      failed = error === null ? 0 : Math.max(failed, before.failed) + 1;
      const next = { failed, answered: snapshot !== null || before.answered };
      noteOutage(next);
      setDown(next);
    });
    return () => {
      unsubscribe();
      noteOutage({ failed: 0 });
    };
  }, []);
  return down;
}

export function EngineNotices() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  // The village's own top bar and panel show the same.
  const hidden = useLocation({ select: ({ pathname }) => pathname.startsWith("/village") });
  const { failed, answered } = useEngineDown();
  const problem = useEngineProblem(failed > 0);
  const nudge = useFleetNudge();
  const paused = banner(useReading("usage-pause", UsagePause, 30_000).data, m);
  const autoSwitch = useReading("spend?minutes=60", SpendReport, 15_000).data?.autoSwitch;
  const blocked = autoSwitch?.blocked;

  const village = () => void navigate({ to: "/village" });
  const accounts = () =>
    void navigate({ to: "/village" })
      .then(() => openSurface("[data-acct-trigger]"))
      .catch(() => undefined);
  useSwitchAnnouncement(autoSwitch?.last);
  useAccountNoticeToast(accounts);
  useHandoffNotice();

  // A reason has already waited its half minute. Without a first answer there is nothing to miss,
  // unless an engine itself says why it waits: the village says how to set one up.
  if ((problem || failed >= DOWN_AFTER) && (answered || problem?.fromEngine)) {
    const id = `down:${problem?.id ?? ""}`;
    // The rest is as old as its last answer.
    return (
      <Standing
        key={id}
        hidden={hidden}
        notice={{
          id,
          title: problem?.title ?? gt`Can't reach the Agentville engine. Retrying…`,
          detail:
            problem?.step ?? gt`Agents, messages and accounts are out of date until it answers.`,
          action: gt`Village`,
          run: village,
        }}
      />
    );
  }
  const notices: Notice[] = [];
  if (paused) notices.push({ id: "paused", title: paused, action: gt`Village`, run: village });
  if (nudge) notices.push({ id: nudge.id, title: nudge.text, action: gt`Village`, run: village });
  // A login that is too big has its own place in the Accounts menu.
  if (blocked && blocked.reason !== "too_big" && !paused)
    notices.push({
      id: `blocked:${blocked.why}`,
      title: blockedText(blocked, m),
      action: gt`Accounts`,
      run: accounts,
    });
  return notices.map((notice) => <Standing key={notice.id} notice={notice} hidden={hidden} />);
}
