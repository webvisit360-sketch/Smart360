// Zavihek "Prevodi": EN·DE·IT prevodi vsebine in UI nizov.
// Dvokolonski urejevalnik (izvirnik levo, prevod desno), pokritost "142/272",
// filter vse / manjka / izvirnik se je spremenil, uvoz/izvoz JSON.
import { useMemo, useRef, useState } from "react";
import {
  useListTenantTranslations,
  useGetTranslationOverview,
  useUpsertTranslation,
  useImportTranslations,
  exportTranslations,
  getListTenantTranslationsQueryKey,
  getGetTranslationOverviewQueryKey,
  type TranslationEntry,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { AdminButton as Button } from "@/components/ui/button";
import { AdminCard as Card, AdminCardContent as CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Loader2, Download, Upload, Check } from "lucide-react";
import { RichTextEditor } from "@/components/admin/rich-text-editor";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useTenantPermissions } from "@/hooks/use-tenant-permissions";
import { BulkTranslatePanel } from "@/components/admin/bulk-translate-panel";

import { LANGUAGE_REGISTRY } from "@workspace/guide-languages";
const LANGS = LANGUAGE_REGISTRY.filter(l => l.code !== "sl").map(l => ({ code: l.code, label: `${l.name} (${l.code.toUpperCase()})` }));

type Filter = "vse" | "manjka" | "spremenjen";

const MODEL_LABEL: Record<string, string> = { tenant: "Nastanitev", section: "Sekcija", category: "Kategorija", item: "Vnos" };

/** Plain-Slovenian name of a translatable field (owner, Dec 2026: rows must say what they are). */
export function fieldLabel(field: string): string {
  const indexed = /^(body|bullets)\[(\d+)\]$/.exec(field);
  if (indexed) return indexed[1] === "body" ? `Opis, ${Number(indexed[2]) + 1}. odstavek` : `Alineja ${Number(indexed[2]) + 1}`;
  return ({
    name: "Ime", subtitle: "Podnaslov", address: "Naslov", title: "Naslov", label: "Ime kategorije",
    body: "Opis", noteText: "Opomba", priceUnit: "Enota cene",
    "eventSchedule.locationText": "Kraj dogodka", "eventSchedule.ageText": "Starost obiskovalcev",
  } as Record<string, string>)[field] ?? field;
}

const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

export function TranslationsEditor({ tenantId }: { tenantId: string }) {
  const [lang, setLang] = useState("en");
  const [filter, setFilter] = useState<Filter>("vse");
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const permissions = useTenantPermissions(tenantId);

  const { data: overview } = useGetTranslationOverview(tenantId, {
    query: { enabled: !!tenantId, queryKey: getGetTranslationOverviewQueryKey(tenantId) },
  });
  const { data: entries, isLoading } = useListTenantTranslations(
    tenantId,
    { lang },
    { query: { enabled: !!tenantId, queryKey: getListTenantTranslationsQueryKey(tenantId, { lang }) } }
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: getListTenantTranslationsQueryKey(tenantId, { lang }) });
    queryClient.invalidateQueries({ queryKey: getGetTranslationOverviewQueryKey(tenantId) });
  };

  // Rows saved in this view keep a white »Shranjeno« button (owner, 13. 12. 2026).
  const [justSaved, setJustSaved] = useState<Set<string>>(() => new Set());
  const upsert = useUpsertTranslation({
    mutation: {
      onSuccess: invalidate,
      onError: () => toast({ title: "Napaka", description: "Prevoda ni bilo mogoče shraniti.", variant: "destructive" }),
    },
  });

  const importMutation = useImportTranslations({
    mutation: {
      onSuccess: (report) => {
        invalidate();
        toast({
          title: "Uvoz končan",
          description: `Zapisano: ${report.set} · preskočeno (neznani ključi): ${report.skippedUnknown} · nespremenjeno: ${report.unchanged} · ohranjeni ročni prevodi: ${report.kept}`,
        });
      },
      onError: () => toast({ title: "Napaka", description: "Uvoz ni uspel. Preverite obliko datoteke.", variant: "destructive" }),
    },
  });

  const filtered = useMemo(() => {
    const list = entries ?? [];
    if (filter === "manjka") return list.filter((e) => !e.value);
    if (filter === "spremenjen") return list.filter((e) => e.stale);
    return list;
  }, [entries, filter]);

  const ov = overview?.find((o) => o.lang === lang);
  // Which entry a row belongs to: the record's name/title/label row.
  const recordNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const e of entries ?? []) {
      if (["name", "title", "label"].includes(e.field) && !names.has(e.recordId)) names.set(e.recordId, plain(e.source));
    }
    return names;
  }, [entries]);
  const missingCount = (entries ?? []).filter((e) => !e.value).length;
  const staleCount = (entries ?? []).filter((e) => e.stale).length;
  const langName = LANGS.find((l) => l.code === lang)?.label ?? lang;
  const headingFor = (entry: { model: string; recordId: string; field: string }) =>
    `${MODEL_LABEL[entry.model] ?? entry.model}${recordNames.get(entry.recordId) && !["name", "title", "label"].includes(entry.field) ? ` »${recordNames.get(entry.recordId)}«` : ""} · ${fieldLabel(entry.field)}`;
  // The postal address is shared by all languages and never translated.
  const machineMissing = (entries ?? []).filter((e) => !e.value && !(e.model === "tenant" && e.field === "address")).length;

  const handleExport = async () => {
    try {
      const data = await exportTranslations(tenantId, { lang });
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `prevodi-${lang}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      toast({ title: "Napaka", description: "Izvoz ni uspel.", variant: "destructive" });
    }
  };

  const handleImportFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object" || !parsed.lang) throw new Error("bad");
      if (parsed.lang !== lang) {
        toast({
          title: "Napačen jezik",
          description: `Datoteka je za "${parsed.lang}", odprt pa je zavihek "${lang}". Preklopite zavihek ali izberite drugo datoteko.`,
          variant: "destructive",
        });
        return;
      }
      importMutation.mutate({ id: tenantId, data: parsed });
    } catch {
      toast({ title: "Napaka", description: "Datoteka ni veljaven JSON s prevodi.", variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-[14px] border border-[#E8EBE6] bg-[#F4F6F2] p-4 text-sm text-[#121A14]" data-testid="translations-guide">
        <p className="font-bold">Kako prevedete vodnik</p>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5">
          <li><b>Vse naenkrat:</b> zgoraj izberite jezik in kliknite »Prevedi vse manjkajoče«. Predloge preglejte, po potrebi popravite in kliknite »Shrani izbrane«. Obstoječi prevodi ostanejo nespremenjeni.</li>
          <li><b>Strojni prevod enega vnosa:</b> v »Sekcije in vnosi« (ali Okolica, Dogodki, Ponudba) odprite vnos, v razdelku »Prevodi naslova in opisa« kliknite »Prevedi manjkajoče jezike«, preglejte predloge in kliknite »Shrani«. Prevede v vse jezike naenkrat.</li>
          <li><b>Ročno, tukaj:</b> zgoraj izberite jezik, kliknite »Manjka prevod«, desno vpišite prevod in kliknite »Shrani prevod«. Tako tudi popravite strojni prevod.</li>
          <li><b>Zunanji prevajalec (samo Smart360):</b> »Izvozi JSON« prenese datoteko izbranega jezika; prevedeno datoteko naložite z »Uvozi JSON«. Vaši ročni prevodi ostanejo.</li>
        </ol>
        <p className="mt-2 text-[#66716A]">Levo je slovenski izvirnik, desno prevod. Oranžna vrstica pomeni, da se je slovensko besedilo po prevodu spremenilo — prevod preverite. Kjer prevoda ni, gost vidi angleško, sicer slovensko besedilo. Gostje vidijo prevode po »Objavi spremembe«.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={lang} onValueChange={setLang}>
          <TabsList className="h-auto flex-wrap">
            {LANGS.map((l) => (
              <TabsTrigger key={l.code} value={l.code} data-help={`Prikaže prevode v jezik ${l.label}.`}>{l.label}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {ov && (
          <span className="text-sm text-muted-foreground" data-testid="translations-coverage">
            {langName}: prevedeno {ov.translated} od {ov.total}
            {ov.stale > 0 && <span className="text-amber-600"> · {ov.stale} za preverjanje</span>}
          </span>
        )}
        {permissions.isOperator && <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExport} data-help={`Prenese datoteko JSON z vsemi besedili za jezik ${langName}: za zunanjega prevajalca ali kot varnostno kopijo.`}>
            <Download className="w-4 h-4 mr-2" /> Izvozi JSON
          </Button>
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={importMutation.isPending} data-help={`Naloži prevedeno datoteko JSON za jezik ${langName} (prej izvoženo). Ročni prevodi ostanejo; gostje vidijo prevode po objavi.`}>
            {importMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
            Uvozi JSON
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void handleImportFile(f);
            }}
          />
        </div>}
      </div>

      {!isLoading && (
        <BulkTranslatePanel
          key={lang}
          tenantId={tenantId}
          lang={lang}
          langName={langName}
          missingCount={machineMissing}
          headingFor={headingFor}
          onSaved={(message) => { invalidate(); toast({ title: "Prevodi shranjeni", description: message }); }}
        />
      )}

      <div className="flex items-center gap-2 text-sm">
        {([
          ["vse", "Vse", (entries ?? []).length, "Prikaže vsa besedila vodnika za izbrani jezik."],
          ["manjka", "Manjka prevod", missingCount, "Prikaže samo besedila, ki v izbranem jeziku še nimajo prevoda."],
          ["spremenjen", "Izvirnik se je spremenil", staleCount, "Prikaže prevode, pri katerih se je slovensko besedilo po prevajanju spremenilo; preverite in shranite jih znova."],
        ] as [Filter, string, number, string][]).map(([val, label, count, help]) => (
          <Button key={val} variant={filter === val ? "default" : "outline"} size="sm" onClick={() => setFilter(val)} data-help={help}>
            {label} ({count})
          </Button>
        ))}
        <span className="text-muted-foreground ml-2">{filtered.length} vrstic</span>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : filtered.length === 0 ? (
        <div className="text-sm text-muted-foreground py-8 text-center">
          {filter === "vse" ? "Ni vsebine za prevajanje." : "Ni vrstic za izbrani filter."}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((entry) => (
            <TranslationRow
              // Row identity includes the language AND the server value, so a
              // tab switch or an import refetch re-initializes the draft
              // instead of showing a stale one from another language.
              key={`${lang}:${entry.key}:${entry.value ?? ""}`}
              entry={entry}
              heading={headingFor(entry)}
              saving={upsert.isPending}
              justSaved={justSaved.has(`${lang}:${entry.key}:${entry.value ?? ""}`)}
              onSave={(value) =>
                upsert.mutate({
                  data: { model: entry.model, recordId: entry.recordId, field: entry.field, lang, value },
                }, {
                  onSuccess: () => setJustSaved((prev) => new Set(prev).add(`${lang}:${entry.key}:${value}`)),
                })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TranslationRow({
  entry,
  heading,
  saving,
  justSaved,
  onSave,
}: {
  entry: TranslationEntry;
  heading: string;
  saving: boolean;
  justSaved: boolean;
  onSave: (value: string) => void;
}) {
  const [value, setValue] = useState(entry.value ?? "");
  const dirty = value !== (entry.value ?? "");
  if (entry.model === "tenant" && entry.field === "address") {
    return <Card><CardContent className="pt-4 space-y-2">
      <p className="text-xs font-semibold text-muted-foreground" title={entry.key}>{heading}</p>
      <p>{entry.value ?? entry.source}</p>
      <p className="text-xs text-muted-foreground">Enoten naslov za vseh sedem jezikov. Uredite ga v nastavitvah nastanitve, v polju »Naslov nastanitve (vsi jeziki)«.</p>
    </CardContent></Card>;
  }

  return (
    <Card className={entry.stale ? "border-amber-400" : undefined}>
      <CardContent className="pt-4 space-y-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-[#121A14]" title={entry.key}>{heading}</span>
          {!entry.value && <span className="text-[#66716A]">· manjka prevod</span>}
          {entry.stale && <span className="text-amber-600 font-medium">· izvirnik se je spremenil, preverite prevod</span>}
        </div>
        <div className="grid md:grid-cols-2 gap-3">
          <div className="text-sm bg-muted/50 rounded-md p-3">
            {entry.rich ? (
              <div dangerouslySetInnerHTML={{ __html: entry.source }} className="prose prose-sm max-w-none" />
            ) : (
              <span className="whitespace-pre-wrap">{entry.source}</span>
            )}
          </div>
          <div className="space-y-2">
            {entry.rich ? (
              <RichTextEditor value={value} onChange={setValue} placeholder="Prevod ..." />
            ) : (
              <Textarea
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Prevod ..."
                rows={Math.min(6, Math.max(1, Math.ceil(entry.source.length / 60)))}
              />
            )}
            {(dirty || justSaved) && (
              <Button size="sm" done={!dirty && justSaved} onClick={() => onSave(value)} disabled={saving || !value.trim() || !dirty} data-help="Shrani ta prevod v osnutek vodnika. Gostje ga vidijo po »Objavi spremembe«.">
                {!dirty && justSaved ? null : saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}
                {!dirty && justSaved ? "Prevod shranjen" : "Shrani prevod"}
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
