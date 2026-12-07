"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { forgetFplEntry, saveFplEntryId } from "@/app/fplActions";
import { Card, Eyebrow } from "../../ui";

/**
 * Livio's FPL team: just the public team ID. Nothing to log in to - the FPL
 * tab reads what anyone can see of the team, and plans the rest itself.
 */
export function FplPanel({ entryId }: { entryId: number | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [value, setValue] = useState(entryId ? String(entryId) : "");
  const [message, setMessage] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const res = await saveFplEntryId(value);
      if (res.ok) {
        setMessage({ tone: "ok", text: `Following ${res.name}.` });
        router.refresh();
      } else {
        setMessage({ tone: "bad", text: res.error });
      }
    });
  };

  return (
    <Card className="p-5">
      <Eyebrow>Fantasy Premier League</Eyebrow>
      <p className="mt-1.5 flex items-center gap-2 text-[14px] font-semibold text-n-800">
        <span
          aria-hidden
          className="h-2 w-2 rounded-full"
          style={{ background: entryId ? "var(--color-ok)" : "var(--color-n-300)" }}
        />
        {entryId ? `Team ${entryId}` : "No team yet"}
      </p>
      <p className="mt-1 text-[12.5px] leading-5 text-n-500">
        Your team ID is the number after <span className="font-num text-n-700">/entry/</span> in your FPL points link. A pasted link works too.
      </p>

      <form onSubmit={save} className="mt-4 flex flex-wrap items-center gap-2">
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="165213"
          inputMode="numeric"
          spellCheck={false}
          aria-label="FPL team ID"
          className="w-[220px] rounded-md border border-n-200 bg-n-0 px-3 py-2 font-num text-[13px] text-n-800 outline-none transition-colors placeholder:text-n-400 focus:border-rust-400"
        />
        <button
          type="submit"
          disabled={pending || !value.trim() || value.trim() === String(entryId ?? "")}
          className="rounded-md bg-rust-500 px-3.5 py-2 text-[12.5px] font-semibold text-white transition-colors duration-[120ms] hover:bg-rust-600 disabled:bg-n-300"
        >
          {pending ? "Checking…" : "Save"}
        </button>
        {entryId && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (!confirm("Forget this team? Your transfer plan goes with it.")) return;
              startTransition(async () => {
                await forgetFplEntry();
                setValue("");
                router.refresh();
              });
            }}
            className="rounded-md border border-n-200 px-3 py-2 text-[12.5px] font-semibold text-n-600 transition-colors duration-[120ms] hover:bg-n-50 disabled:opacity-50"
          >
            Forget
          </button>
        )}
      </form>
      {message && (
        <p className={`animate-fade-in mt-2 text-[12.5px] font-medium ${message.tone === "ok" ? "text-ok" : "text-danger"}`}>{message.text}</p>
      )}
    </Card>
  );
}
