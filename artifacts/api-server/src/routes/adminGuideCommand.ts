import {lastTranslationCleanup,commandHistory,recentCommands,previewPhotos} from "../lib/guideCommandHistory";
import { inspectGuide } from "../lib/guideCommandInventory";
import { directDescriptionPlan } from "../lib/guideDescriptionCleanup";
import { Router, type IRouter } from "express";
import multer from "multer";
import sharp from "sharp";
import { asc } from "drizzle-orm";
import { db, tenantsTable } from "@workspace/db";
import { requireAdmin } from "../lib/adminAuth";
import { requireOperator } from "../lib/actorGate";
import { listCommandLessons } from "../lib/hostImportLessons";
import {
  emptyExpandedSource, mergeSources, newCrawlBudget, parseImportUrls, readPdf, readWebSource, urlsInText, WEB_MAX_URLS,
} from "../lib/hostImportSources";
import type { HostImportVisual } from "../lib/hostOnboardingImport";
import {
  buildCommandSystemPrompt, closeOverDependencies, COMMAND_SCHEMA, commandLessonsForPrompt, loadGuideTree,
  mentionedGuides, treeForPrompt, validateModelPlan, type PlanAsset, type StagedPlan,
} from "../lib/guideCommandPlan";
import { guideCommandModel } from "../lib/guideCommandModel";
import { claimPlan, dropPlan, newPlanId, stageAsset, stagePlan, sweepExpiredPlans } from "../lib/guideCommandStaging";
import { executePlan } from "../lib/guideCommandExecute";

/**
 * »Ukaz« — the guide command agent (owner, 13. 12. 2026; operator only).
 * Preview: the model turns a command plus attachments into a plan of guide
 * operations; nothing is written to the guide. Confirm: executes exactly the
 * staged plan's operations the operator ticked (deletions go to the trash).
 */

const router: IRouter = Router();
router.use("/admin", requireAdmin);

const MAX_FILES = 30;
const MAX_ASSETS = 30;
const COMMAND_MAX_CHARS = 8_000;
const MATERIAL_MAX_CHARS = 60_000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: MAX_FILES },
}).array("files", MAX_FILES);

function decodedFilename(originalname: string): string {
  const decoded = Buffer.from(originalname, "latin1").toString("utf8");
  const name = decoded.includes("\ufffd") || Buffer.from(decoded, "utf8").toString("latin1") !== originalname
    ? originalname : decoded;
  return name.replace(/[\/\\\x00-\x1f\x7f]/g, "_").slice(0, 200);
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;

router.post(
  "/admin/tenants/:id/agent/command/preview",
  requireOperator,
  (req, res, next) => {
    upload(req, res, (error: unknown) => {
      if (error) {
        res.status(400).json({ error: "Datotek ni bilo mogoče prebrati (največ 30 datotek, do 100 MB na datoteko)." });
        return;
      }
      next();
    });
  },
  async (req, res): Promise<void> => {
    const tenantId = String(req.params["id"] ?? "");
    const original = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    let conversation: {question:string;answer:string;completed?:boolean}[] = [];
    try {
      conversation = JSON.parse(req.body?.conversation ?? "[]");
      if (!Array.isArray(conversation) || conversation.length > 12 || conversation.some(t =>
        typeof t?.question !== "string" || typeof t.answer !== "string" || !t.answer.trim() || t.question.length > 3000)) throw new Error();
      conversation = conversation.map(({question,answer,completed})=>({question,answer:answer.trim(),...(completed === true ? {completed:true} : {})}));
    } catch {
      res.status(400).json({error:"Pogovor je predolg ali neveljaven. Začnite nov ukaz."}); return;
    }
    const latest = conversation.at(-1)?.answer ?? original;
    // Apply validation to the active request and its clarifications, not previously completed requests.
    const start = conversation.map(turn => turn.completed).lastIndexOf(true);
    const command = [...(start < 0 ? [original] : []), ...conversation.slice(Math.max(start,0)).map(turn=>turn.answer)].join("\n");
    if (!original) {
      res.status(400).json({ error: "Napišite ukaz." });
      return;
    }
    if (original.length > COMMAND_MAX_CHARS || conversation.some(t=>t.answer.length>2000)) {
      res.status(400).json({ error: "Ukaz je predolg." });
      return;
    }
    const tree = await loadGuideTree(tenantId);
    if (!tree) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    void sweepExpiredPlans().catch(() => undefined);

    const skipped: Array<{ what: string; reason: string }> = [];
    const read: Array<{ what: string; where: string }> = [];
    const assets: Array<PlanAsset & { buffer: Buffer; mimetype: string }> = [];
    const sources = emptyExpandedSource();
    const seen = new Set<string>();
    const addAsset = (name: string, buffer: Buffer, mimetype: string, origin: string | null) => {
      let unique = name;
      for (let n = 2; seen.has(unique); n++) unique = `${name} (${n})`;
      if (assets.length >= MAX_ASSETS) {
        skipped.push({ what: unique, reason: `Na en ukaz je mogočih največ ${MAX_ASSETS} prilog.` });
        return;
      }
      seen.add(unique);
      const video = mimetype.startsWith("video/") || VIDEO_EXT.test(name);
      assets.push({ index: assets.length + 1, name: unique, kind: video ? "video" : "image", origin, buffer, mimetype });
    };

    for (const file of (req.files ?? []) as Express.Multer.File[]) {
      const name = decodedFilename(file.originalname);
      if (/\.pdf$/i.test(name) || file.mimetype === "application/pdf") {
        mergeSources(sources, await readPdf(name, file.buffer));
        continue;
      }
      if (file.mimetype.startsWith("image/") || file.mimetype.startsWith("video/") || VIDEO_EXT.test(name)) {
        addAsset(name, file.buffer, file.mimetype, null);
        continue;
      }
      skipped.push({ what: name, reason: "Podprte so fotografije, videi in PDF." });
    }
    const fieldUrls = typeof req.body?.urls === "string" ? req.body.urls : "";
    const links = parseImportUrls([fieldUrls, ...urlsInText(command)].join("\n"));
    for (const bad of links.invalid) skipped.push({ what: bad, reason: "Povezava ni veljaven spletni naslov." });
    for (const url of links.urls.slice(WEB_MAX_URLS)) skipped.push({ what: url, reason: `Največ ${WEB_MAX_URLS} povezav na ukaz.` });
    const crawl = newCrawlBudget();
    for (const url of links.urls.slice(0, WEB_MAX_URLS)) mergeSources(sources, await readWebSource(url, crawl));
    skipped.push(...sources.skipped);
    read.push(...sources.read);
    // Pages rendered from a PDF are reading aids, not photos; only real photos become assets.
    for (const visual of sources.visuals) {
      if (visual.role === "pdf-page") continue;
      addAsset(visual.name, visual.buffer, visual.mimetype, visual.origin ?? null);
    }
    for (const track of sources.gpx) skipped.push({ what: track.name, reason: "Poti GPX v ukaznem načinu niso podprte; uporabite urejevalnik vnosa." });

    let material = sources.texts.join("\n\n");
    if (material.length > MATERIAL_MAX_CHARS) {
      material = `${material.slice(0, MATERIAL_MAX_CHARS)}\n[… skrajšano]`;
      skipped.push({ what: "Besedilo dokumentov in strani", reason: "Predolgo; upoštevanih je prvih 60.000 znakov." });
    }

    const visuals: HostImportVisual[] = [];
    const unreadable = new Set<number>();
    for (const asset of assets) {
      const head = `[Priloga ${asset.index}] ${asset.name}${asset.origin ? ` (vir ${asset.origin})` : ""}`;
      if (asset.kind === "video") {
        visuals.push({ filename: asset.name, header: `${head} — video (vidno samo ime datoteke)`, dataUrl: null });
        continue;
      }
      try {
        const thumb = await sharp(asset.buffer).rotate().resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true })
          .jpeg({ quality: 70 }).toBuffer();
        visuals.push({ filename: asset.name, header: head, dataUrl: `data:image/jpeg;base64,${thumb.toString("base64")}` });
      } catch {
        skipped.push({ what: asset.name, reason: "Slike ni bilo mogoče prebrati." });
        unreadable.add(asset.index);
      }
    }
    const usable = assets.filter((asset) => !unreadable.has(asset.index));

    const guides = await db.select({ id: tenantsTable.id, name: tenantsTable.name, slug: tenantsTable.slug })
      .from(tenantsTable).orderBy(asc(tenantsTable.name));
    const others = mentionedGuides(command, guides.filter((g) => g.id !== tenantId));
    const otherTrees = (await Promise.all(others.map((g) => loadGuideTree(g.id)))).filter((t) => t !== null);
    const lessons = commandLessonsForPrompt(await listCommandLessons());

    const history = await commandHistory(tenantId);
    const user = JSON.stringify({
      recentCommands: recentCommands(history),
      originalCommand:original, conversation,
      targetGuide: treeForPrompt(tree),
      allGuides: guides.map((g) => ({ id: g.id, name: g.name })),
      sourceGuides: otherTrees.map((t) => treeForPrompt(t)),
      attachments: usable.map((a) => ({ asset: a.index, name: a.name, kind: a.kind, origin: a.origin })),
      material: material || null,
      lessons,
      command: latest,
    });
    let result;
    try {
      const direct = !assets.length && !material && !skipped.length ? directDescriptionPlan(command, tree) : null;
      result = direct ? { content: direct, inputTokens: 0, outputTokens: 0, costUsd: 0 } : await guideCommandModel({ system: buildCommandSystemPrompt(), user, schema: COMMAND_SCHEMA, images: visuals });
    } catch (error) {
      req.log.error({ err: error }, "guide command model failed");
      res.status(502).json({ error: "Agent ni odgovoril. Poskusite znova." });
      return;
    }
    if (!result.content) {
      res.status(502).json({ error: "Agent ni vrnil načrta. Poskusite znova." });
      return;
    }
    const cost = { inputTokens: result.inputTokens, outputTokens: result.outputTokens, usd: result.costUsd };
    const plan = result.content;
    if (plan.intent === "answer" || (conversation.length && /^(?:ne|prekliči|nič ne briši|ustavi|ne spreminjaj ničesar)[.! ]*$/iu.test(latest))) {
      res.json({planId:null,summary:plan.intent === "answer" ? plan.summary : "Ničesar nisem spremenil. Prejšnjega predloga ne bom izvedel.",report:[],notes:[],rejected:[],operations:[],read,skipped,cost});
      return;
    }
    if (plan.intent === "history") {
      const translationsOnly=/prevod|tuj.{0,10}jezik/iu.test(latest);
      const report=history.filter(e=>e.today && (!translationsOnly || e.translations)).map(e=>({path:e.time,detail:e.summary}));
      res.json({planId:null,summary:`V vodniku »${tree.name}« sem danes našel toliko zabeleženih ${translationsOnly ? "izbrisov prevodov" : "sprememb agenta"}: ${report.length}. Tokrat nisem ničesar spremenil.`,report,notes:[],operations:[],rejected:[],read,skipped,cost});
      return;
    }
    if (plan.intent === "inspect") {
      const report = plan.operations.length && plan.operations.every(op => op.op === "inspect")
        ? inspectGuide(tree, plan.operations) : null;
      res.json({ planId: null, summary: report
        ? `Pregledal sem osnutek vodnika »${tree.name}«. Število ujemajočih se vnosov: ${report.length}. Ničesar nisem spremenil.`
        : "Obseg pregleda ni jasen. Navedite del vodnika, ki ga želite pregledati.",
        report, notes: plan.notes, rejected: [], operations: [], read, skipped, cost });
      return;
    }
    const photos = plan.intent === "remove_photos";
    if(photos) plan.summary="Po potrditvi bom v koš premaknil samo navedena polja označenih vnosov. Vnosi in opisi ostanejo. Obnova ustvari ločen skrit vnos.";
    const validated: Awaited<ReturnType<typeof validateModelPlan>> = photos ? await previewPhotos(tree,history,plan.operations,command) : await validateModelPlan({
      tree, command, plan, assets: usable.map(({ index, name, kind, origin }) => ({ index, name, kind, origin })),
    });
    const {operations,rejected} = validated;
    if (photos && operations.some(op=>op.op==="remove_photos" && op.reviewOnly)) plan.summary="Stari dnevnik vsebuje le poti, ne povezav do vnosov. Označite ujemanja za premik navedenih polj v koš. Vnosi in opisi ostanejo.";
    const stats = validated.cleanupStats;
    const review = stats ? {...stats,last:await lastTranslationCleanup(tenantId)} : undefined;
    if (stats) {
      const outcome = stats.changes
        ? "Našel sem prevode za pregled. Ničesar še nisem izbrisal."
        : stats.skipped ? "Ničesar nisem izbrisal. Nekatere vnose je treba pregledati ročno."
        : !stats.missing ? "Ničesar nisem izbrisal, ker ni vnosov brez slovenskega opisa."
        : "Tokrat nisem ničesar izbrisal. Noben vnos brez slovenskega opisa nima izbranih prevodov.";
      plan.summary = `»${tree.name}«: ${outcome}`;
      if (!operations.length) {
        res.json({planId:null,summary:plan.summary,report:[],review,notes:[],rejected,operations,read,skipped,cost});return;
      }
    } else if (operations.some(op => op.op === "clear_body")) {
      const scope = plan.intent === "orphan_cleanup" || plan.operations.some(op => op.orphanOnly)
        ? "Samo prevodi brez slovenskega opisa. Izvora prevodov ne ugotavljam." : "Brisanje opisov.";
      plan.summary = `»${tree.name}« – ${scope} Naslovi, fotografije, videi, cene in podstrani ostanejo.`;
    }
    if (operations.length && operations.every(op => op.op === "remember")) {
      plan.summary = "Pravilo za prihodnje ukaze v vseh vodnikih. Po potrditvi ga lahko odstranite v Izkušnjah. Vsebina se ne spremeni.";
    }
    if (!operations.length) {
      res.json({ planId: null, summary: rejected.length ? "Ničesar nisem spremenil. Razlog je naveden spodaj." : `${plan.summary} Ničesar nisem spremenil.`, notes: plan.notes, rejected, operations: [], read, skipped, cost });
      return;
    }
    const planId = newPlanId();
    const used = new Set(operations.flatMap((op) => op.op === "add_media" ? [op.asset] : []));
    const stagedAssets = usable.filter((asset) => used.has(asset.index));
    try {
      for (const asset of stagedAssets) await stageAsset(planId, asset.index, asset.buffer, asset.mimetype);
      const staged: StagedPlan = {
        tenantId, command, operations,
        assets: stagedAssets.map(({ index, name, kind, origin }) => ({ index, name, kind, origin })),
        createdAt: new Date().toISOString(),
      };
      await stagePlan(planId, staged);
    } catch (error) {
      await dropPlan(planId).catch(() => undefined);
      req.log.error({ err: error }, "guide command staging failed");
      res.status(500).json({ error: "Načrta ni bilo mogoče shraniti za potrditev." });
      return;
    }
    for (const asset of usable) if (!used.has(asset.index)) {
      skipped.push({ what: asset.name, reason: "Agent ni našel, kam spada; navedite v ukazu." });
    }
    res.json({ planId, review, summary: result.content.summary, notes: result.content.notes, rejected, operations, read, skipped, cost });
  },
);

router.post("/admin/tenants/:id/agent/command/confirm", requireOperator, async (req, res): Promise<void> => {
  const tenantId = String(req.params["id"] ?? "");
  const planId = typeof req.body?.planId === "string" ? req.body.planId : "";
  const indices = Array.isArray(req.body?.operations) ? req.body.operations : null;
  if (!planId || !indices || !indices.every((n: unknown) => Number.isInteger(n))) {
    res.status(400).json({ error: "Izberite spremembe." });
    return;
  }
  const plan = await claimPlan<StagedPlan>(planId);
  if (!plan) {
    res.status(409).json({ error: "Načrt je potekel ali je bil že izveden. Ukaz pošljite znova." });
    return;
  }
  if (plan.tenantId !== tenantId) {
    await dropPlan(planId).catch(() => undefined);
    res.status(404).json({ error: "Not found" });
    return;
  }
  try {
    const selected = closeOverDependencies(plan.operations, new Set(indices as number[]));
    const { results } = await executePlan({ plan, planId, selected });
    const skippedByDependency = (indices as number[]).filter((n) => !selected.has(n) && plan.operations.some((op) => op.index === n));
    for (const index of skippedByDependency) {
      const op = plan.operations.find((row) => row.index === index)!;
      results.push({ index, label: op.label, ok: false, message: "Preskočeno: nadrejena sprememba ni bila izbrana." });
    }
    results.sort((a, b) => a.index - b.index);
    res.json({ results });
  } finally {
    await dropPlan(planId).catch(() => undefined);
  }
});

export default router;
