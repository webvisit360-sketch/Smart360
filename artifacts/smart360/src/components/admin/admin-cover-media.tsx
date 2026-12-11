import { useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetTenantQueryKey, useUpdateTenant } from "@workspace/api-client-react";
import { ArrowLeft, ArrowRight, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { AdminButton as Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

export type CoverModeValue = "tour" | "video" | "photos" | null;

const MODES: Array<{ value: Exclude<CoverModeValue, null>; label: string }> = [
  { value: "tour", label: "Virtualni sprehod" },
  { value: "video", label: "Video" },
  { value: "photos", label: "Fotografije" },
];
const MAX_PHOTOS = 12;

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    return body?.error || "Nalaganje ni uspelo.";
  } catch {
    return "Nalaganje ni uspelo.";
  }
}

/**
 * Splošno → Prva stran. The mode travels with the normal autosave; uploads,
 * reordering and removal of cover media write immediately (draft only —
 * guests see them after Objavi spremembe).
 */
export function AdminCoverMedia({ tenant, id, mode, onModeChange, tourField }: {
  tenant: any;
  id: string;
  mode: CoverModeValue;
  onModeChange: (mode: Exclude<CoverModeValue, null>) => void;
  tourField: ReactNode;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const update = useUpdateTenant();
  const videoRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<null | "video" | "photos">(null);
  const active = mode ?? "tour";
  const photos: string[] = Array.isArray(tenant?.coverPhotos) ? tenant.coverPhotos : [];

  const merge = (data: Record<string, unknown>) => {
    queryClient.setQueryData(getGetTenantQueryKey(id), (old: any) => old ? { ...old, ...data, hasUnpublishedChanges: true } : old);
  };

  const uploadVideo = async (file: File) => {
    setBusy("video");
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/admin/tenants/${id}/cover-video/upload`, { method: "POST", body: fd, credentials: "include" });
      if (!res.ok) throw new Error(await readError(res));
      merge(await res.json());
      toast({ title: "Naloženo", description: "Video prve strani je shranjen v osnutek." });
    } catch (err) {
      toast({ title: "Napaka", description: (err as Error).message, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  };

  const uploadPhotos = async (files: File[]) => {
    setBusy("photos");
    let added = 0;
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch(`/api/admin/tenants/${id}/cover-photos/upload`, { method: "POST", body: fd, credentials: "include" });
        if (!res.ok) throw new Error(await readError(res));
        merge(await res.json());
        added++;
      }
      toast({ title: "Naloženo", description: `Dodanih fotografij: ${added}.` });
    } catch (err) {
      toast({
        title: "Napaka",
        description: `${(err as Error).message}${added ? ` Naloženih je bilo ${added} od ${files.length}.` : ""}`,
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  };

  const savePhotos = (next: string[]) => {
    update.mutate({ id, data: { coverPhotos: next } }, {
      onSuccess: (data) => merge({ coverPhotos: (data as any).coverPhotos ?? next }),
      onError: (err: any) => toast({ title: "Napaka", description: err?.data?.error || "Shranjevanje ni uspelo.", variant: "destructive" }),
    });
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= photos.length) return;
    const next = [...photos];
    [next[index], next[target]] = [next[target]!, next[index]!];
    savePhotos(next);
  };
  const removeVideo = () => {
    update.mutate({ id, data: { coverVideoUrl: null } }, {
      onSuccess: () => merge({ coverVideoUrl: null, coverVideoPosterUrl: null }),
      onError: (err: any) => toast({ title: "Napaka", description: err?.data?.error || "Odstranjevanje ni uspelo.", variant: "destructive" }),
    });
  };

  return (
    <div className="col-span-2 space-y-3" data-testid="cover-media-settings">
      <div>
        <Label>Prva stran</Label>
        <p className="text-xs text-muted-foreground">Kaj gost vidi v ozadju naslovnice vodnika. Vidno po objavi sprememb.</p>
      </div>
      <div className="inline-flex rounded-lg border p-1 gap-1" role="radiogroup" aria-label="Prva stran">
        {MODES.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active === option.value}
            data-testid={`cover-mode-${option.value}`}
            onClick={() => onModeChange(option.value)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${active === option.value ? "bg-[#157347] text-white" : "text-[#121A14] hover:bg-[#F4F6F2]"}`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {active === "tour" && tourField}

      {active === "video" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">mp4, webm ali mov, do 100 MB in 3 minute. Predvaja se samodejno, brez zvoka, v zanki.</p>
          {tenant?.coverVideoUrl ? (
            <div className="relative w-full max-w-md overflow-hidden rounded-xl border bg-black" style={{ aspectRatio: "9/16", maxHeight: 360 }}>
              <video src={tenant.coverVideoUrl} poster={tenant.coverVideoPosterUrl ?? undefined} className="absolute inset-0 h-full w-full object-cover" muted loop autoPlay playsInline />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Video še ni naložen. Do takrat gost vidi virtualni sprehod oziroma naslovno fotografijo.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => videoRef.current?.click()} data-testid="button-cover-video-upload">
              {busy === "video" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              {busy === "video" ? "Obdelava videa …" : tenant?.coverVideoUrl ? "Zamenjaj video" : "Naloži video"}
            </Button>
            {tenant?.coverVideoUrl && (
              <Button type="button" variant="outline" size="sm" disabled={busy !== null || update.isPending} onClick={removeVideo} data-testid="button-cover-video-remove">
                <Trash2 className="mr-2 h-4 w-4" /> Odstrani video
              </Button>
            )}
          </div>
          <input ref={videoRef} type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" className="hidden"
            onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void uploadVideo(file); }} />
        </div>
      )}

      {active === "photos" && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Ena ali več fotografij (največ {MAX_PHOTOS}). Več fotografij se izmenjuje z mehkim prehodom vsakih 5 sekund, v tem vrstnem redu.</p>
          {photos.length ? (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {photos.map((url, index) => (
                <div key={url} className="group relative overflow-hidden rounded-lg border bg-muted" style={{ aspectRatio: "3/4" }} data-testid="cover-photo-thumb">
                  <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" />
                  <span className="absolute left-1 top-1 rounded bg-white/90 px-1.5 text-xs font-semibold text-[#121A14]">{index + 1}</span>
                  <div className="absolute inset-x-1 bottom-1 flex justify-between gap-1">
                    <button type="button" className="rounded bg-white/90 p-1 disabled:opacity-40" aria-label="Premakni levo" disabled={index === 0 || update.isPending} onClick={() => move(index, -1)}><ArrowLeft className="h-4 w-4" /></button>
                    <button type="button" className="rounded bg-white/90 p-1 text-[#DD9A2B]" aria-label="Odstrani fotografijo" disabled={update.isPending} onClick={() => savePhotos(photos.filter((p) => p !== url))} data-testid="button-cover-photo-remove"><Trash2 className="h-4 w-4" /></button>
                    <button type="button" className="rounded bg-white/90 p-1 disabled:opacity-40" aria-label="Premakni desno" disabled={index === photos.length - 1 || update.isPending} onClick={() => move(index, 1)}><ArrowRight className="h-4 w-4" /></button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Fotografije še niso naložene. Do takrat gost vidi virtualni sprehod oziroma naslovno fotografijo.</p>
          )}
          <Button type="button" variant="outline" size="sm" disabled={busy !== null || photos.length >= MAX_PHOTOS} onClick={() => photoRef.current?.click()} data-testid="button-cover-photos-upload">
            {busy === "photos" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
            {busy === "photos" ? "Nalaganje …" : "Dodaj fotografije"}
          </Button>
          <input ref={photoRef} type="file" accept="image/*" multiple className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])].slice(0, Math.max(0, MAX_PHOTOS - photos.length));
              e.target.value = "";
              if (files.length) void uploadPhotos(files);
            }} />
        </div>
      )}
    </div>
  );
}
