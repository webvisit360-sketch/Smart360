import React, { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Eraser, Loader2 } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getHostOnboardingQueryKey, getOwnerOnboardingQueryKey } from "@/hooks/use-host-onboarding";

export type KeepArea = "accommodationName" | "address" | "guestPhone" | "guestEmail" | "website" | "checkInFrom" | "checkOutUntil"
  | "events" | "contacts" | "offers" | "recommendations" | "photos";
export type Removed = {
  fields: string[];
  contacts: number;
  offers: number;
  events: number;
  recommendations: number;
  entries: number;
  newEntries: number;
  media: number;
  customCategories: number;
  photos: number;
};

const KEEP_OPTIONS: Array<{ key: KeepArea; label: string }> = [
  { key: "accommodationName", label: "Ime nastanitve" },
  { key: "guestPhone", label: "Telefon za goste" },
  { key: "guestEmail", label: "E-pošta za goste" },
  { key: "events", label: "Dogodki (s podrobnostmi in slikami)" },
  { key: "contacts", label: "Kontakti" },
  { key: "offers", label: "Ponudba in cene" },
  { key: "recommendations", label: "Kraji v okolici" },
  { key: "photos", label: "Splošne fotografije obrazca" },
];

const FIELD_LABELS: Record<string, string> = {
  accommodationName: "ime nastanitve",
  address: "naslov",
  guestPhone: "telefon za goste",
  guestEmail: "e-pošta za goste",
  website: "spletna stran",
  checkInFrom: "prijava od",
  checkOutUntil: "odjava do",
  wifiName: "ime Wi-Fi",
  wifiPassword: "geslo Wi-Fi",
  houseRulesParking: "hišni red",
};

export function summaryLines(removed: Removed): string[] {
  const lines: string[] = [];
  if (removed.fields.length) lines.push(`Polja: ${removed.fields.map((key) => FIELD_LABELS[key] ?? key).join(", ")}`);
  const counts: Array<[number, string]> = [
    [removed.events, "Dogodki"],
    [removed.contacts, "Kontakti"],
    [removed.offers, "Ponudba"],
    [removed.recommendations, "Kraji v okolici"],
    [removed.entries, "Vnosi nastanitve"],
    [removed.newEntries, "Novi vnosi"],
    [removed.media, "Slike v obrazcu"],
    [removed.customCategories, "Lastne kategorije"],
    [removed.photos, "Splošne fotografije"],
  ];
  for (const [count, label] of counts) if (count > 0) lines.push(`${label}: ${count}`);
  return lines;
}

/** Operator-only: removes unchecked areas from the form; the transfer then deletes them from the guide draft. */
export function HostFormReset({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [keep, setKeep] = useState<Set<KeepArea>>(new Set(["accommodationName", "events"]));
  const [preview, setPreview] = useState<Removed | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const call = async (dryRun: boolean): Promise<Removed | null> => {
    const res = await fetch(`/api/admin/tenants/${tenantId}/host/onboarding/form/reset`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keep: [...keep], dryRun }),
    });
    if (!res.ok) {
      setError(res.status === 409
        ? "Oddanega obrazca ni več mogoče spreminjati."
        : res.status === 404 ? "Obrazec za to namestitev še ni odprt." : "Čiščenje ni uspelo. Poskusite znova.");
      return null;
    }
    return ((await res.json()) as { removed: Removed }).removed;
  };

  useEffect(() => {
    if (!open || done) return;
    let cancelled = false;
    setPreview(null);
    setError(null);
    void call(true).then((removed) => { if (!cancelled) setPreview(removed); })
      .catch(() => { if (!cancelled) setError("Povezava ni uspela. Poskusite znova."); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, keep, done]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const removed = await call(false);
      if (!removed) return;
      setPreview(removed);
      setDone(true);
      void queryClient.invalidateQueries({ queryKey: getOwnerOnboardingQueryKey(tenantId) });
      void queryClient.invalidateQueries({ queryKey: getHostOnboardingQueryKey(`/api/admin/tenants/${tenantId}/host/onboarding/form`) });
    } catch {
      setError("Povezava ni uspela. Poskusite znova.");
    } finally {
      setBusy(false);
    }
  };

  const lines = preview ? summaryLines(preview) : [];
  const toggle = (key: KeepArea, checked: boolean) => setKeep((prev) => {
    const next = new Set(prev);
    if (checked) next.add(key); else next.delete(key);
    return next;
  });

  return <>
    <Button variant="outline" onClick={() => { setDone(false); setOpen(true); }} data-testid="button-reset-host-form">
      <Eraser className="w-4 h-4 mr-2" />Počisti obrazec
    </Button>
    <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{done ? "Obrazec je počiščen" : "Počisti obrazec"}</DialogTitle>
          <DialogDescription>
            Vse, kar ni označeno, se odstrani iz obrazca. Ob »Prenesi v vodnik« se ti vnosi, kraji in polja izbrišejo tudi iz vodnika (vnosi gredo v koš s slikami vred), na novo dodano pa se doda. Gostje spremembe vidijo šele po Objavi.
          </DialogDescription>
        </DialogHeader>

        {!done && <fieldset className="space-y-2.5" disabled={busy}>
          <legend className="text-sm font-semibold text-[#121A14] mb-2">Obdrži</legend>
          {KEEP_OPTIONS.map((option) => <label key={option.key} className="flex items-center gap-3 text-sm text-[#121A14] cursor-pointer min-h-8">
            <Checkbox
              checked={keep.has(option.key)}
              onCheckedChange={(checked) => toggle(option.key, checked === true)}
              data-testid={`checkbox-keep-${option.key}`}
            />
            {option.label}
          </label>)}
        </fieldset>}

        <section className="mt-2" data-testid="reset-summary">
          <h3 className="text-sm font-semibold text-[#121A14]">{done ? "Odstranjeno iz obrazca (iz vodnika ob prenosu)" : "Odstranjeno bo iz obrazca, ob prenosu tudi iz vodnika"}</h3>
          {!preview && !error && <p className="mt-2 text-sm text-[#66716A] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Preverjam …</p>}
          {preview && (lines.length
            ? <ul className="mt-2 space-y-1 text-sm text-[#121A14] list-disc pl-5">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
            : <p className="mt-2 text-sm text-[#66716A]">Ni ničesar za odstranitev.</p>)}
        </section>

        {error && <p role="alert" className="text-sm rounded-[10px] border px-3 py-2 text-[#121A14]" style={{ borderColor: "#DD9A2B" }}>{error}</p>}

        <div className="mt-2 flex justify-end gap-2">
          {done
            ? <Button onClick={() => setOpen(false)}>Zapri</Button>
            : <>
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Prekliči</Button>
              <Button
                variant="destructive"
                disabled={busy || !preview || lines.length === 0}
                onClick={() => void run()}
                data-testid="button-confirm-reset"
              >
                {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Počisti
              </Button>
            </>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
