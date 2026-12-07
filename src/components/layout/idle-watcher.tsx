"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

const EVENTS = ["pointerdown", "keydown", "scroll", "touchstart", "mousemove"] as const;
const PING_EVERY_MS = 60_000;
const WARN_BEFORE_MS = 60_000;

/**
 * D52: signs the user out after `minutes` without activity, warning a minute
 * before. Activity that makes no request (typing a long note) is reported to
 * the server at most once a minute so the server-side limit, which is what
 * actually protects the session, sees it too.
 */
export function IdleWatcher({ minutes }: { minutes: number }) {
  const t = useTranslations("security");
  const router = useRouter();
  const limit = minutes * 60_000;
  const lastActivity = useRef(0);
  const lastPing = useRef(0);
  const [warning, setWarning] = useState(false);
  const signingOut = useRef(false);

  const ping = useCallback(() => {
    lastPing.current = Date.now();
    void fetch("/api/session/activity", { method: "POST", cache: "no-store" });
  }, []);

  const onActivity = useCallback(() => {
    const now = Date.now();
    lastActivity.current = now;
    if (now - lastPing.current > PING_EVERY_MS) ping();
  }, [ping]);

  useEffect(() => {
    lastActivity.current = Date.now();
    lastPing.current = Date.now();
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
    const timer = window.setInterval(() => {
      const idle = Date.now() - lastActivity.current;
      if (idle >= limit && !signingOut.current) {
        signingOut.current = true;
        void fetch("/api/session/signout", { method: "POST" }).finally(() =>
          router.replace("/login?reason=idle"),
        );
      } else {
        setWarning(idle >= limit - WARN_BEFORE_MS);
      }
    }, 5_000);
    return () => {
      for (const e of EVENTS) window.removeEventListener(e, onActivity);
      window.clearInterval(timer);
    };
  }, [limit, onActivity, router]);

  if (!warning) return null;
  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-labelledby="idle-title"
      aria-describedby="idle-body"
      className="bg-card fixed right-4 bottom-4 z-50 max-w-sm space-y-3 rounded-xl border p-4 shadow-lg"
    >
      <p id="idle-title" className="text-primary font-semibold">
        {t("idleTitle")}
      </p>
      <p id="idle-body" className="text-sm">
        {t("idleBody")}
      </p>
      <Button
        onClick={() => {
          onActivity();
          ping();
          setWarning(false);
        }}
      >
        {t("idleStay")}
      </Button>
    </div>
  );
}
