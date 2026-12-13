import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, FolderPlus, Loader2, Trash2 } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";

/**
 * Import agent experience. Lessons and category proposals only decide WHERE
 * material goes (categories and subpages); texts, photos and other data are
 * never changed by them.
 */

export type CategoryProposal = {
  name: string;
  reason: string;
  sectionKey: string;
  besideCategoryId: string;
  besideCategoryLabel: string;
  entries: Array<{ id: string; title: string }>;
};

export type ChatLesson = { subject: string; sectionKey: "stay" | "offer" | "explore" | "services"; categoryLabel: string; note: string };

type Lesson = {
  id: string;
  kind: "placement" | "category" | "rule";
  subject: string;
  sectionKey: string;
  categoryLabel: string;
  fromCategoryLabel: string | null;
  note: string | null;
  source: "correction" | "operator" | "proposal";
  createdAt: string;
};

export const SECTION_LABELS: Record<string, string> = {
  stay: "Nastanitev",
  offer: "Ponudba",
  explore: "Okolica",
  services: "Storitve",
};

const SOURCE_LABELS: Record<Lesson["source"], string> = {
  correction: "vaš popravek",
  operator: "naučeno v pogovoru",
  proposal: "sprejet predlog",
};

const formBase = (tenantId: string) => `/api/admin/tenants/${tenantId}/host/onboarding/form`;

function proposalError(status: number): string {
  if (status === 409) return "Predlog ni več mogoč (obrazec se je medtem spremenil ali je oddan). Osvežite in ponovite uvoz.";
  if (status === 400) return "Predlog ni veljaven.";
  return "Kategorije ni bilo mogoče ustvariti. Poskusite znova.";
}

/** Proposed new categories from one import; created only on the operator's click. */
export function CategoryProposalList({ tenantId, proposals }: { tenantId: string; proposals: CategoryProposal[] }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<Record<number, { busy?: boolean; done?: string; error?: string }>>({});
  if (!proposals.length) return null;

  const accept = async (index: number, proposal: CategoryProposal) => {
    setState((prev) => ({ ...prev, [index]: { busy: true } }));
    try {
      const res = await fetch(`${formBase(tenantId)}/import/category-proposal`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: proposal.name,
          besideCategoryId: proposal.besideCategoryId,
          itemIds: proposal.entries.map((entry) => entry.id),
          reason: proposal.reason,
        }),
      });
      if (!res.ok) {
        setState((prev) => ({ ...prev, [index]: { error: proposalError(res.status) } }));
        return;
      }
      const result = await res.json() as { created: boolean; label: string; moved: Array<{ title: string }> };
      setState((prev) => ({
        ...prev,
        [index]: { done: `${result.created ? "Kategorija ustvarjena v obrazcu" : "Uporabljena obstoječa kategorija"} »${result.label}«; premaknjenih vnosov: ${result.moved.length}. V vodnik pride ob »Prenesi v vodnik«.` },
      }));
      void queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey(`${formBase(tenantId)}`) });
    } catch {
      setState((prev) => ({ ...prev, [index]: { error: "Povezava ni uspela. Poskusite znova." } }));
    }
  };

  return <section className="mt-4" data-testid="import-category-proposals">
    <h3 className="text-sm font-semibold text-[#121A14]">Predlogi novih kategorij <span className="text-[#66716A] font-normal">({proposals.length})</span></h3>
    <p className="mt-1 text-xs text-[#66716A]">Agent je vnose razporedil v obstoječe kategorije. Če predlog sprejmete, se kategorija ustvari v obrazcu in vnosi se premaknejo vanjo; besedila, fotografije in drugi podatki ostanejo nespremenjeni.</p>
    <ul className="mt-2 space-y-2 text-sm">
      {proposals.map((proposal, index) => {
        const row = state[index] ?? {};
        return <li key={index} className="rounded-[8px] border border-[#E8EBE6] px-3 py-2" data-testid="import-category-proposal">
          <p className="font-semibold text-[#121A14] break-words">{SECTION_LABELS[proposal.sectionKey] ?? proposal.sectionKey} → nova kategorija »{proposal.name}«</p>
          <p className="text-xs text-[#66716A] mt-0.5 break-words">Zdaj v »{proposal.besideCategoryLabel}«: {proposal.entries.map((entry) => entry.title).join(", ")}</p>
          {proposal.reason && <p className="text-xs text-[#66716A] mt-0.5 break-words">{proposal.reason}</p>}
          {row.error && <p role="alert" className="mt-2 rounded-[8px] border px-2 py-1.5 text-xs" style={{ borderColor: "#DD9A2B" }}>{row.error}</p>}
          {row.done
            ? <p className="mt-2 text-xs font-semibold text-[#157347]">{row.done}</p>
            : <div className="mt-2 flex justify-end">
              <Button size="sm" variant="outline" disabled={row.busy} onClick={() => void accept(index, proposal)} data-testid="button-accept-category-proposal">
                {row.busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FolderPlus className="w-4 h-4 mr-2" />}Ustvari in premakni
              </Button>
            </div>}
        </li>;
      })}
    </ul>
  </section>;
}

/** A placement rule the agent heard in the chat; saved only on »Zapomni si«. */
export function LessonCard({ tenantId, lesson }: { tenantId: string; lesson: ChatLesson }) {
  const [state, setState] = useState<"open" | "busy" | "saved" | "dismissed">("open");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setState("busy");
    setError(null);
    try {
      const res = await fetch(`${formBase(tenantId)}/import/lessons`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...lesson, note: lesson.note || null }),
      });
      if (!res.ok) {
        setState("open");
        setError("Pravila ni bilo mogoče shraniti.");
        return;
      }
      setState("saved");
    } catch {
      setState("open");
      setError("Povezava ni uspela. Poskusite znova.");
    }
  };
  return <section className="w-full max-w-[88%] rounded-[12px] border-2 border-[#157347]/40 bg-white px-3 py-3 text-sm text-[#121A14]" data-testid="import-chat-lesson">
    <h3 className="flex items-center gap-2 font-semibold"><BookmarkPlus className="w-4 h-4" />Pravilo za razvrščanje</h3>
    <p className="mt-1.5 break-words">»{lesson.subject}« → {SECTION_LABELS[lesson.sectionKey]} › {lesson.categoryLabel}</p>
    {lesson.note && <p className="mt-0.5 text-xs text-[#66716A] break-words">{lesson.note}</p>}
    {error && <p role="alert" className="mt-2 rounded-[8px] border px-2 py-1.5" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
    {state === "saved" && <p className="mt-2 font-semibold text-[#157347]">Zapomnjeno. Velja pri vseh naslednjih uvozih.</p>}
    {state === "dismissed" && <p className="mt-2 text-[#66716A]">Ni shranjeno.</p>}
    {(state === "open" || state === "busy") && <div className="mt-3 flex justify-end gap-2">
      <Button variant="outline" size="sm" disabled={state === "busy"} onClick={() => setState("dismissed")}>Ne</Button>
      <Button size="sm" disabled={state === "busy"} onClick={() => void save()} data-testid="button-save-lesson">
        {state === "busy" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Zapomni si
      </Button>
    </div>}
  </section>;
}

/** Everything the agent has learned (all guides), with »Pozabi«. */
export function ImportLessonsPanel({ tenantId }: { tenantId: string }) {
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`${formBase(tenantId)}/import/lessons`, { credentials: "include" });
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json() as { lessons: Lesson[] };
        if (!cancelled) setLessons(body.lessons);
      } catch {
        if (!cancelled) setError("Izkušenj ni bilo mogoče naložiti.");
      }
    })();
    return () => { cancelled = true; };
  }, [tenantId]);

  const forget = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const res = await fetch(`${formBase(tenantId)}/import/lessons/${id}`, { method: "DELETE", credentials: "include" });
      if (!res.ok && res.status !== 404) {
        setError("Pravila ni bilo mogoče pozabiti. Poskusite znova.");
        return;
      }
      setLessons((prev) => prev?.filter((row) => row.id !== id) ?? prev);
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(null);
    }
  };

  return <div className="space-y-3" data-testid="import-lessons">
    <p className="text-sm text-[#66716A]">
      Agent se uči iz vaših popravkov: ko uvoženi vnos v vodniku premaknete v drugo kategorijo, ko sprejmete predlog nove kategorije ali ko mu pravilo poveste v pogovoru (»Zapomni si«). Izkušnje veljajo za vse vodnike in vplivajo samo na razvrščanje v kategorije in podstrani ter na predloge novih kategorij; besedil, slik in drugih podatkov ne spreminjajo.
    </p>
    {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2 text-[#121A14]" style={{ borderColor: "#DD9A2B" }}>{error}</p>}
    {!lessons && !error && <p className="flex items-center gap-2 text-sm text-[#66716A]"><Loader2 className="w-4 h-4 animate-spin" />Nalagam …</p>}
    {lessons && !lessons.length && <p className="text-sm text-[#66716A]">Agent se še ni ničesar naučil.</p>}
    {lessons && lessons.length > 0 && <ul className="space-y-1.5 text-sm">
      {lessons.map((lesson) => <li key={lesson.id} className="flex items-start gap-2 rounded-[8px] border border-[#E8EBE6] px-3 py-2" data-testid="import-lesson">
        <div className="min-w-0 flex-1">
          <p className="break-words text-[#121A14]">
            {lesson.kind === "rule"
              ? <>Pravilo: »{lesson.subject}«</>
              : <>{lesson.kind === "category" ? "Kategorija se je izkazala za koristno: " : ""}»{lesson.subject}« → {SECTION_LABELS[lesson.sectionKey] ?? lesson.sectionKey} › {lesson.categoryLabel}</>}
          </p>
          <p className="text-xs text-[#66716A] mt-0.5 break-words">
            {SOURCE_LABELS[lesson.source]}{lesson.fromCategoryLabel ? ` · ne v »${lesson.fromCategoryLabel}«` : ""}{lesson.note ? ` · ${lesson.note}` : ""} · {new Date(lesson.createdAt).toLocaleDateString("sl-SI")}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy === lesson.id} onClick={() => void forget(lesson.id)} aria-label={`Pozabi pravilo ${lesson.subject}`} data-testid="button-forget-lesson">
          {busy === lesson.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}<span className="ml-1.5">Pozabi</span>
        </Button>
      </li>)}
    </ul>}
  </div>;
}
