import React, { useMemo, useState } from "react";
import { format } from "date-fns";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { HostMaterialImport } from "./host-material-import";
import { HostFormReset } from "./host-form-reset";
import { AlertCircle, Image as ImageIcon, Loader2, UserRoundCog } from "lucide-react";
import {
  OwnerOnboardingRound,
  type OwnerPackageChange,
  useGetOwnerOnboarding,
  useOpenOnboarding,
  useReopenOnboarding,
  useTransferOnboarding,
} from "@/hooks/use-host-onboarding";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { AdminCard as Card, AdminCardContent as CardContent, AdminCardHeader as CardHeader, CardTitle } from "@/components/ui/card";
import { AdminButton as Button } from "@/components/ui/button";
import { TabsContent, TabsTrigger } from "@/components/ui/tabs";
import type { tenantPermissions } from "@/lib/tenant-permissions";

type ReviewAccess = Pick<ReturnType<typeof tenantPermissions>, "canReviewOnboarding">;

export function HostOnboardingReviewTrigger({ permissions }: { permissions: ReviewAccess }) {
  if (!permissions.canReviewOnboarding) return null;
  return <TabsTrigger value="onboarding" className="rounded-[10px] text-[#157347]" data-testid="tab-onboarding-review">
    Obrazec za gostitelja
  </TabsTrigger>;
}

export function HostOnboardingReviewPanel({ tenantId, permissions }: { tenantId: string; permissions: ReviewAccess }) {
  // Guard outside the query-bearing component, not only its tab button.
  if (!permissions.canReviewOnboarding) return null;
  return <TabsContent value="onboarding" className="space-y-6">
    <HostOnboardingReview tenantId={tenantId} />
  </TabsContent>;
}

export const hostDraftStatusLabels = {
  created: "Ustvarjen osnutek",
  created_without_coordinates: "Ustvarjen osnutek brez koordinat",
  matched_existing: "Povezano z obstoječim vnosom",
};

type HostDraft = { itemId: string | null; existingArchived?: boolean; materializationStatus: keyof typeof hostDraftStatusLabels | null };

export function hostDraftEntryTarget(entry: HostDraft): "placeItem" | "placeArchived" {
  return entry.existingArchived ? "placeArchived" : "placeItem";
}

export function HostDraftStatus({ entry, onOpenEntry }: { entry: HostDraft; onOpenEntry: (entry: HostDraft) => void }) {
  if (!entry.materializationStatus) return <span className="text-muted-foreground">Obdelava vnosa še poteka</span>;
  const label = entry.existingArchived ? "Povezano z arhiviranim vnosom" : hostDraftStatusLabels[entry.materializationStatus];
  return entry.itemId
    ? <button type="button" className="font-semibold text-primary underline underline-offset-2" onClick={() => onOpenEntry(entry)}>{label} · {entry.existingArchived ? "Odpri arhiv" : "Odpri vnos"}</button>
    : <span className="text-muted-foreground">{label}</span>;
}

function changeValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map((row) => {
      const entry = row as { name?: string; phone?: string; price?: string; date?: string; time?: string };
      return [entry.name, entry.phone, entry.price, entry.date, entry.time].filter(Boolean).join(" · ");
    }).filter(Boolean).join("\n") || "—";
  }
  const entry = value as { title?: string; body?: string };
  return [entry.title, entry.body].filter(Boolean).join("\n") || "—";
}

/** Slovenian dual/plural: 1 sprememba prepiše, 2 spremembi prepišeta, 3–4 spremembe prepišejo, 5+ sprememb prepiše. */
export function overwritesLabel(count: number): string {
  const mod = count % 100;
  if (mod === 1) return `${count} sprememba prepiše`;
  if (mod === 2) return `${count} spremembi prepišeta`;
  if (mod === 3 || mod === 4) return `${count} spremembe prepišejo`;
  return `${count} sprememb prepiše`;
}

function PackageChangeRow({ change }: { change: OwnerPackageChange }) {
  const compare = change.guide !== null || change.package !== null;
  return (
    <li className="rounded-lg border border-[#E8EBE6] bg-white p-3 text-sm" data-testid="package-change">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="min-w-0 break-words">{change.label}</b>
        {change.guideChangedMeanwhile && (
          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
            Vodnik se je medtem spremenil
          </span>
        )}
      </div>
      {compare && (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase text-[#66716A]">Zdaj v vodniku</p>
            <p className="whitespace-pre-wrap break-words text-[#66716A]">{changeValue(change.guide)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase text-[#157347]">Gostitelj predlaga</p>
            <p className="whitespace-pre-wrap break-words">{changeValue(change.package)}</p>
          </div>
        </div>
      )}
    </li>
  );
}

function PackageTransfer({ tenantId, round }: { tenantId: string; round: OwnerOnboardingRound }) {
  const transfer = useTransferOnboarding(tenantId);
  const pkg = round.package;
  if (!pkg) {
    return <p className="text-sm text-muted-foreground">Ta obrazec je bil oddan pred uvedbo pregleda; njegova vsebina je že v vodniku.</p>;
  }
  const overwrites = pkg.changes.filter((change) => change.guideChangedMeanwhile).length;
  return (
    <section data-testid="package-transfer">
      <h3 className="font-semibold border-b pb-2 mb-3">Spremembe za vodnik</h3>
      {pkg.transfer ? (
        <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">
          Preneseno v osnutek vodnika {format(new Date(pkg.transfer.appliedAt), "dd. MM. yyyy HH:mm")}. Gostje spremembe vidijo po objavi.
        </p>
      ) : pkg.superseded ? (
        <p className="mb-3 text-sm text-muted-foreground">Obrazec je bil ponovno odprt; te spremembe se prenesejo z novejšo oddajo.</p>
      ) : round.status !== "submitted" ? (
        <p className="mb-3 text-sm text-muted-foreground">Gostitelj obrazec še izpolnjuje. Spremembe se v vodnik ne zapišejo, dokler jih ne prenesete.</p>
      ) : null}
      {pkg.changes.length ? (
        <ul className="space-y-2">{pkg.changes.map((change, index) => <PackageChangeRow key={`${change.area}-${index}`} change={change} />)}</ul>
      ) : (
        <p className="text-sm text-muted-foreground">Gostitelj ni spremenil vsebine vodnika.</p>
      )}
      {round.status === "submitted" && !pkg.transfer && !pkg.superseded && (
        <div className="mt-4 space-y-2">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button disabled={transfer.isPending} data-testid="button-transfer-onboarding">
                {transfer.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Prenesi v vodnik
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent data-testid="dialog-transfer-onboarding">
              <AlertDialogHeader>
                <AlertDialogTitle>Prenesem obrazec v vodnik?</AlertDialogTitle>
                <AlertDialogDescription className="space-y-2 text-left">
                  <span className="block">Spremembe ({pkg.changes.length}) se zapišejo v osnutek vodnika. Gostje jih vidijo šele po objavi.</span>
                  {overwrites > 0 && <span className="block font-semibold text-[#121A14]">{overwritesLabel(overwrites)} vsebino, ki se je v vodniku medtem spremenila.</span>}
                  <span className="block">Prenos je mogoč samo enkrat.</span>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Prekliči</AlertDialogCancel>
                <AlertDialogAction onClick={() => transfer.mutate(round.id)} data-testid="button-confirm-transfer">
                  Prenesi v vodnik
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          {transfer.error && (
            <div role="alert" className="text-sm text-[#121A14]">
              <p className="font-semibold">{transfer.error.message}</p>
              {transfer.error.missing?.length ? <ul className="mt-1 list-disc pl-5">{transfer.error.missing.map((label) => <li key={label}>{label}</li>)}</ul> : null}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function RoundReview({
  round,
  onOpenEntry,
  tenantId,
}: {
  round: OwnerOnboardingRound;
  onOpenEntry: (entry: HostDraft) => void;
  tenantId?: string;
}) {

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`px-2.5 py-1 text-xs font-semibold rounded-full ${round.status === "draft" ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}>
          {round.status === "draft" ? "V izpolnjevanju" : "Oddano"}
        </span>
        {round.status === "submitted" && round.submittedAt && (
          <span className="text-sm text-muted-foreground">
            {format(new Date(round.submittedAt), "dd. MM. yyyy HH:mm")}
          </span>
        )}
        <span className="text-sm text-muted-foreground">Krog {round.round}</span>
        <span className="text-sm text-muted-foreground sm:ml-auto">Posodobljeno {format(new Date(round.updatedAt), "dd. MM. yyyy HH:mm")}</span>
      </div>

      {tenantId && <PackageTransfer tenantId={tenantId} round={round} />}

      <section>
        <h3 className="font-semibold border-b pb-2 mb-3">Kraji v okolici</h3>
        {round.recommendations.length ? <ul className="space-y-2">{round.recommendations.map((item, index) => (
          <li key={`${item.categoryKey}-${index}`} className="rounded-lg bg-muted/50 p-3 text-sm flex flex-wrap justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 break-words"><span className="text-muted-foreground">{item.categoryKey}:</span> <b>{item.name}</b></span>
            <HostDraftStatus entry={item} onOpenEntry={onOpenEntry} />
          </li>
        ))}</ul> : <p className="text-sm text-muted-foreground">Gostitelj ni dodal krajev v okolici.</p>}
      </section>

      <section>
        <h3 className="font-semibold border-b pb-2 mb-3">Gostiteljeve kategorije</h3>
        {round.customCategories.length ? (
          <div className="space-y-3">
            {round.customCategories.map((category) => (
              <div key={category.id} className="min-w-0 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="min-w-0 break-words font-semibold">{category.name}</h4>
                  <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">
                    Gostiteljeva kategorija
                  </span>
                </div>
                <p className="mt-1 break-words text-xs text-muted-foreground">
                  Izvor: {category.provenance === "host_onboarding" ? "Obrazec gostitelja" : category.provenance}
                  {category.categoryId ? <> · Kategorija ustvarjena: <span className="break-all">{category.categoryId}</span></> : " · Kategorija še ni ustvarjena"}
                </p>
                {category.entries.length ? (
                  <ul className="mt-3 space-y-2">
                    {category.entries.map((entry) => (
                      <li key={entry.id} className="flex flex-wrap justify-between gap-2 rounded-lg bg-white px-3 py-2 text-sm">
                        <b className="min-w-0 break-words">{entry.name}</b>
                        <span className="text-muted-foreground">
                           <HostDraftStatus entry={entry} onOpenEntry={onOpenEntry} />
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">Gostitelj še ni dodal priporočil.</p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Gostitelj ni predlagal svojih kategorij.</p>
        )}
      </section>

      <section>
        <h3 className="font-semibold border-b pb-2 mb-3">Dogodki</h3>
        {round.events.length ? <ul className="space-y-2">{round.events.map((event) => (
          <li key={event.id} className="rounded-lg bg-muted/50 p-3 text-sm flex flex-wrap justify-between gap-2">
            <b className="min-w-0 break-words">{event.name || "Dogodek brez naziva"}</b><span>{event.date || "Brez datuma"} · {event.time || "Brez ure"}</span>
            {event.description && <p className="basis-full whitespace-pre-line break-words text-muted-foreground">{event.description}</p>}
          </li>
        ))}</ul> : <p className="text-sm text-muted-foreground">Ni predlaganih dogodkov.</p>}
      </section>

      <section>
        <h3 className="font-semibold border-b pb-2 mb-3">Fotografije</h3>
        {round.photos.length ? <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{round.photos.map((photo) => (
          <figure key={photo.id} className="min-w-0 rounded-lg border overflow-hidden">
            {photo.status === "uploading" ? <div className="aspect-square flex items-center justify-center"><Loader2 className="animate-spin" /></div> :
              <img src={photo.previewUrl} alt={photo.fileName} className="w-full aspect-square object-cover" />}
            <figcaption className="p-2 text-xs break-all">{photo.fileName}<br /><span className="text-muted-foreground">{photo.status === "submitted" ? "Oddano" : photo.status === "ready" ? "Pripravljeno" : "Nalaganje"}</span></figcaption>
          </figure>
        ))}</div> : <p className="text-sm text-muted-foreground flex gap-2"><ImageIcon className="w-4 h-4" /> Ni fotografij.</p>}
      </section>
    </div>
  );
}

/** Opening fails visibly; server text is never rendered. */
function OpenFormError() {
  return <div role="alert" data-testid="open-form-error" style={{ borderColor: "#DD9A2B" }} className="max-w-md text-sm text-[#121A14] bg-white border rounded-[10px] px-4 py-3 text-left">
    <p className="font-semibold">Obrazca ni bilo mogoče odpreti. Poskusite znova.</p>
  </div>;
}

function HostOnboardingReview({ tenantId }: { tenantId: string }) {
  const query = useGetOwnerOnboarding(tenantId, { enabled: !!tenantId });
  const openMutation = useOpenOnboarding(tenantId);
  // The operator opens the form directly: no host account, invite or email needed.
  const openForm = () => openMutation.mutate(undefined, { onSuccess: () => navigate(`${(import.meta.env.BASE_URL ?? "/").replace(/\/$/, "")}/admin/tenants/${tenantId}/obrazec`, { state: { adminReturn: true } }) });
  const reopenMutation = useReopenOnboarding(tenantId);
  const rounds = useMemo(() => [...(query.data?.rounds || [])].sort((a, b) => b.round - a.round), [query.data]);
  const openEntry = (entry: HostDraft) => {
    if (!entry.itemId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("placeItem");
    url.searchParams.delete("placeArchived");
    url.searchParams.set(hostDraftEntryTarget(entry), entry.itemId);
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new CustomEvent("admin-place-navigate", { detail: { tab: "content" } }));
  };
  const [selectedRound, setSelectedRound] = useState<number>();
  const activeRound = rounds.find((item) => item.round === selectedRound) || rounds[0];

  if (query.isLoading) return <div className="flex justify-center p-12"><Loader2 className="w-8 h-8 animate-spin text-primary" /></div>;
  if (query.isError) return <Card><CardContent className="p-8 text-center"><AlertCircle className="mx-auto mb-3 text-red-600" /><p className="font-semibold">Podatkov obrazca ni bilo mogoče naložiti.</p><p className="text-sm text-red-700 mt-1">{query.error.message}</p><Button className="mt-4" variant="outline" onClick={() => void query.refetch()}>Poskusi znova</Button></CardContent></Card>;

  if (!activeRound) return <Card><CardHeader><CardTitle>Obrazec za gostitelja</CardTitle></CardHeader><CardContent><div className="text-center p-8 border-2 border-dashed rounded-2xl flex flex-col items-center gap-4"><UserRoundCog className="w-12 h-12 opacity-20" /><p>Obrazec še ni odprt. Odprete ga lahko takoj, brez gostiteljskega računa in brez pošiljanja e-pošte.</p><Button onClick={openForm} disabled={openMutation.isPending} data-testid="button-open-host-form">{openMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Odpri obrazec</Button>{openMutation.error && <OpenFormError />}</div></CardContent></Card>;

  return <Card>
    <CardHeader className="gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="min-w-0 break-words">Vsebina gostitelja</CardTitle>
        {rounds[0]?.status === "draft" && <div className="flex flex-wrap gap-2"><HostMaterialImport tenantId={tenantId} /><HostFormReset tenantId={tenantId} /><Button asChild data-testid="button-edit-host-form"><Link href={`/admin/tenants/${tenantId}/obrazec`} state={{ adminReturn: true }}>Uredi obrazec</Link></Button></div>}
        {rounds[0]?.status === "submitted" && <Button variant="outline" onClick={() => reopenMutation.mutate(crypto.randomUUID())} disabled={reopenMutation.isPending}>{reopenMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Ponovno odpri obrazec</Button>}
      </div>
      {rounds.length > 1 && (
        <div className="flex flex-wrap gap-2" aria-label="Zgodovina krogov">
          {rounds.map((round) => <Button key={round.id} size="sm" variant={round.id === activeRound.id ? "default" : "outline"} onClick={() => setSelectedRound(round.round)}>Krog {round.round} · {round.status === "submitted" ? "oddan" : "osnutek"}</Button>)}
        </div>
      )}
      {(openMutation.error || reopenMutation.error) && <p className="text-sm text-red-700">{(openMutation.error || reopenMutation.error)?.message}</p>}
    </CardHeader>
    <CardContent>
      <RoundReview
        round={activeRound}
        tenantId={tenantId}
        onOpenEntry={openEntry}
      />
    </CardContent>
  </Card>;
}