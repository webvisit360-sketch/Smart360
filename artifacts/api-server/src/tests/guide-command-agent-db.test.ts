import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import sharp from "sharp";
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  adminSessionsTable, categoriesTable, db, hostImportLessonsTable, itemsTable, mediaTable, sectionsTable, translationsTable as tr,
} from "@workspace/db";
import app from "../app";
import { ensureRowLevelSecurity } from "../lib/rls";
import { setGuideCommandModelForTests } from "../lib/guideCommandModel";
import type { ModelOp, ModelPlan } from "../lib/guideCommandPlan";
import { ObjectStorageService, objectStorageClient } from "../lib/objectStorage";
import { cleanupCanonicalOnboardingFixture, createCanonicalOnboardingFixture } from "./helpers/canonicalOnboardingFixture";

const sha256 = (value: string) => crypto.createHash("sha256").update(value).digest("hex");
const blank: ModelOp = {
  op: "", ref: "", targetId: "", parentId: "", parentRef: "", sourceId: "",
  title: "", body: "", layout: "", asset: -1, withMedia: false, rule: "",
};
const op = (fields: Partial<ModelOp>): ModelOp => ({ ...blank, ...fields });

async function deleteMediaObjects(urls: string[]) {
  const path = new ObjectStorageService().getPublicObjectSearchPaths()[0]!.replace(/^\/|\/$/g, "").split("/");
  const bucket = objectStorageClient.bucket(path.shift()!);
  const prefix = path.join("/");
  for (const url of urls) {
    const [, , , kind, slug, name] = url.split("/");
    for (const width of kind === "img" ? ["200", "620", "1400"] : ["video"]) {
      await bucket.file(`${prefix}/media/${slug}/${width}/${name}`).delete({ ignoreNotFound: true }).catch(() => undefined);
    }
  }
}

test("guide command agent stages a plan and executes only confirmed, guide-owned operations", async (context) => {
  assert.notEqual(process.env.NODE_ENV, "production");
  if (!process.env.DATABASE_URL) {
    context.skip("development database is unavailable");
    return;
  }
  await ensureRowLevelSecurity();
  const a = await createCanonicalOnboardingFixture();
  const b = await createCanonicalOnboardingFixture();
  const ownerToken = crypto.randomBytes(32).toString("base64url");
  const [session] = await db.insert(adminSessionsTable).values({
    tokenHash: sha256(ownerToken), expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  }).returning({ id: adminSessionsTable.id });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const ruleText = `Fotografije plaž vedno v Kopanje ${a.marker}`;
  const createdUrls: string[] = [];
  context.after(async () => {
    setGuideCommandModelForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.delete(adminSessionsTable).where(eq(adminSessionsTable.id, session!.id));
    await db.delete(hostImportLessonsTable).where(eq(hostImportLessonsTable.subject, ruleText));
    await deleteMediaObjects(createdUrls);
    await cleanupCanonicalOnboardingFixture(a);
    await cleanupCanonicalOnboardingFixture(b);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = (tenantId: string) => `http://127.0.0.1:${address.port}/api/admin/tenants/${tenantId}/agent/command`;
  const cookie = `__Host-s360_admin=${ownerToken}`;

  const [welcomeCategory] = await db.select({ sectionId: categoriesTable.sectionId }).from(categoriesTable)
    .where(eq(categoriesTable.id, a.categoryIds["welcome"]!));

  let plan: ModelPlan = { summary: "", operations: [], notes: [] };
  let seenUser = "";
  setGuideCommandModelForTests(async (input) => {
    seenUser = input.user;
    return { content: plan, inputTokens: 10, outputTokens: 5, costUsd: 0.001 };
  });

  // Hosts never reach the command agent.
  const hostForm = new FormData();
  hostForm.append("text", "x");
  const host = await fetch(`${base(a.tenantId)}/preview`, { method: "POST", headers: { cookie: a.hostSessionCookie }, body: hostForm });
  assert.ok([403, 404].includes(host.status), String(host.status));

  plan = {
    summary: "Nova podstran s kategorijo in vnosom",
    notes: [],
    operations: [
      op({ op: "create_section", ref: "s1", title: "Vinske kleti" }),
      op({ op: "create_category", ref: "c1", parentRef: "s1", title: "Kleti", layout: "poi" }),
      op({ op: "create_item", ref: "i1", parentRef: "c1", title: "Klet Brič", body: "Degustacija vin.\n\nOdprto ob sobotah." }),
      op({ op: "add_media", parentRef: "i1", asset: 1 }),
      op({ op: "create_item", ref: "i2", parentId: a.categoryIds["welcome"]!, title: "Ne izbran" }),
      op({ op: "trash_item", targetId: a.itemIds.house }),
      op({ op: "trash_item", targetId: b.itemIds.house }), // foreign guide: rejected
      op({ op: "create_item", ref: "i3", parentId: b.categoryIds["welcome"]!, title: "Tuji" }), // rejected
      op({ op: "remember", rule: ruleText }),
    ],
  };
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#3B78DC" } }).png().toBuffer();
  const form = new FormData();
  form.append("text", "Ustvari podstran Vinske kleti …");
  form.append("files", new Blob([png], { type: "image/png" }), "Klet Brič.png");
  const preview = await fetch(`${base(a.tenantId)}/preview`, { method: "POST", headers: { cookie }, body: form });
  assert.equal(preview.status, 200, await preview.clone().text());
  const previewBody = await preview.json() as { planId: string; rejected: string[]; operations: Array<{ index: number; op: string; danger: boolean; dependsOn: number[] }> };
  assert.equal(previewBody.operations.length, 7);
  assert.equal(previewBody.rejected.length, 2);
  assert.ok(seenUser.includes(a.itemIds.house), "the model sees the target guide tree");
  assert.ok(!seenUser.includes(b.itemIds.house), "an unmentioned guide's tree is not sent");
  assert.deepEqual(previewBody.operations.find((row) => row.op === "add_media")!.dependsOn, [2]);
  assert.equal(previewBody.operations.find((row) => row.op === "trash_item")!.danger, true);
  // Nothing written by preview.
  assert.equal((await db.select().from(sectionsTable).where(and(eq(sectionsTable.tenantId, a.tenantId), eq(sectionsTable.title, "Vinske kleti")))).length, 0);

  // Confirm everything except "Ne izbran".
  const chosen = previewBody.operations.filter((row) => row.index !== 4).map((row) => row.index);
  const confirm = await fetch(`${base(a.tenantId)}/confirm`, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ planId: previewBody.planId, operations: chosen }),
  });
  assert.equal(confirm.status, 200);
  const { results } = await confirm.json() as { results: Array<{ ok: boolean; label: string; message: string | null }> };
  assert.ok(results.every((row) => row.ok), JSON.stringify(results));
  const [section] = await db.select().from(sectionsTable).where(and(eq(sectionsTable.tenantId, a.tenantId), eq(sectionsTable.title, "Vinske kleti")));
  assert.ok(section);
  const [category] = await db.select().from(categoriesTable).where(eq(categoriesTable.sectionId, section.id));
  assert.equal(category!.label, "Kleti");
  assert.equal(category!.layout, "poi");
  const [item] = await db.select().from(itemsTable).where(eq(itemsTable.categoryId, category!.id));
  assert.equal(item!.title, "Klet Brič");
  assert.equal(item!.body, "<p>Degustacija vin.</p><p>Odprto ob sobotah.</p>");
  const media = await db.select().from(mediaTable).where(eq(mediaTable.itemId, item!.id));
  assert.equal(media.length, 1);
  assert.match(media[0]!.url, new RegExp(`^/api/storage/img/${a.tenantSlug}/`));
  createdUrls.push(media[0]!.url);
  const [house] = await db.select().from(itemsTable).where(eq(itemsTable.id, a.itemIds.house));
  assert.ok(house!.deletedAt, "trash is a soft delete");
  const [foreignHouse] = await db.select().from(itemsTable).where(eq(itemsTable.id, b.itemIds.house));
  assert.equal(foreignHouse!.deletedAt, null);
  assert.equal((await db.select().from(itemsTable).where(and(eq(itemsTable.title, "Ne izbran"), eq(itemsTable.categoryId, a.categoryIds["welcome"]!)))).length, 0);
  assert.equal((await db.select().from(hostImportLessonsTable).where(and(eq(hostImportLessonsTable.subject, ruleText), eq(hostImportLessonsTable.kind, "rule")))).length, 1);
  void welcomeCategory;

  // The staged plan executes once only.
  const again = await fetch(`${base(a.tenantId)}/confirm`, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ planId: previewBody.planId, operations: chosen }),
  });
  assert.equal(again.status, 409);

  // Guide B copies the new item (with its photo) and the whole category from guide A.
  const [bWelcome] = await db.select({ sectionId: categoriesTable.sectionId }).from(categoriesTable).where(eq(categoriesTable.id, b.categoryIds["welcome"]!));
  plan = {
    summary: "Kopiranje iz drugega vodnika",
    notes: [],
    operations: [
      op({ op: "copy_item", sourceId: item!.id, parentId: b.categoryIds["welcome"]!, withMedia: true }),
      op({ op: "copy_category", sourceId: category!.id, parentId: bWelcome!.sectionId }),
      op({ op: "copy_item", sourceId: a.itemIds.house, parentId: b.categoryIds["welcome"]! }), // trashed source: rejected
    ],
  };
  const copyForm = new FormData();
  copyForm.append("text", "Kopiraj Klet Brič");
  const copyPreview = await fetch(`${base(b.tenantId)}/preview`, { method: "POST", headers: { cookie }, body: copyForm });
  assert.equal(copyPreview.status, 200);
  const copyBody = await copyPreview.json() as { planId: string; rejected: string[]; operations: Array<{ index: number }> };
  assert.equal(copyBody.operations.length, 2);
  assert.equal(copyBody.rejected.length, 1);
  // A plan staged for guide B cannot be executed through guide A.
  const wrongGuide = await fetch(`${base(a.tenantId)}/confirm`, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ planId: copyBody.planId, operations: [0, 1] }),
  });
  assert.equal(wrongGuide.status, 404);
  const copyPreview2 = await fetch(`${base(b.tenantId)}/preview`, { method: "POST", headers: { cookie }, body: copyForm });
  const copyBody2 = await copyPreview2.json() as { planId: string };
  const copyConfirm = await fetch(`${base(b.tenantId)}/confirm`, {
    method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ planId: copyBody2.planId, operations: [0, 1] }),
  });
  assert.equal(copyConfirm.status, 200);
  const copyResults = (await copyConfirm.json() as { results: Array<{ ok: boolean }> }).results;
  assert.ok(copyResults.every((row) => row.ok), JSON.stringify(copyResults));
  const copies = await db.select().from(itemsTable)
    .innerJoin(categoriesTable, eq(itemsTable.categoryId, categoriesTable.id))
    .innerJoin(sectionsTable, eq(categoriesTable.sectionId, sectionsTable.id))
    .where(and(eq(sectionsTable.tenantId, b.tenantId), eq(itemsTable.title, "Klet Brič"), isNull(itemsTable.deletedAt)));
  assert.equal(copies.length, 2, "item copy + category copy");
  const copiedMedia = await db.select().from(mediaTable).where(inArray(mediaTable.itemId, copies.map((row) => row.items.id)));
  assert.equal(copiedMedia.length, 2);
  for (const row of copiedMedia) {
    createdUrls.push(row.url);
    assert.match(row.url, new RegExp(`^/api/storage/img/${b.tenantSlug}/`), "copies own isolated files");
    assert.notEqual(row.url, media[0]!.url);
  }
  // Source guide untouched.
  assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId, item!.id))).length, 1);

  // Both the regular editor and agent use the real HTTP paths, staged plan and database.
  const record = a.itemIds.welcome;
  const [one, two] = a.itemIds.contacts;
  const testIds = [record, one!, two!, b.itemIds.welcome];
  const getRows = (id:string) => db.select().from(tr).where(eq(tr.recordId,id));
  const jsonHeaders = {cookie, "content-type":"application/json"};
  const prepare = async (text:string,conversation?:{question:string;answer:string}[]) => {
    const form = new FormData(); form.append("text",text);
    if(conversation)form.append("conversation",JSON.stringify(conversation));
    const r = await fetch(`${base(a.tenantId)}/preview`,{method:"POST",headers:{cookie},body:form});
    assert.equal(r.status,200,await r.clone().text());
    return await r.json() as {planId:string;summary:string;review?:{changes:number;last:string|null;clean:number;missing:number};report?:{path:string;detail:string}[];operations:{index:number;id:string;languages:string[];clearSl:boolean}[];cost:{usd:number}};
  };
  const execute = async (planId:string,operations:number[]) => {
    const r=await fetch(`${base(a.tenantId)}/confirm`,{method:"POST",headers:jsonHeaders,body:JSON.stringify({planId,operations})});
    assert.equal(r.status,200);
    return (await r.json() as {results:{ok:boolean}[]}).results;
  };
  const edit = async (body:string|null) => {
    const r=await fetch(`http://127.0.0.1:${address.port}/api/admin/items/${record}`,{method:"PATCH",headers:jsonHeaders,body:JSON.stringify({body})});
    assert.equal(r.status,200,await r.clone().text());
  };
  const langs=["en","it","de","fr","hr","nl"];
  try {
    await db.insert(tr).values(testIds.flatMap(recordId => [...langs.map(lang=>({recordId,model:"item",field:"body",lang,value:"test"})),
      {recordId,model:"item",field:"body[0]",lang:"de",value:"test"}, {recordId,model:"item",field:"title",lang:"de",value:"Titel"}]));
    plan={intent:"inspect", summary:"",notes:[],operations:[op({op:"inspect",targetId:a.tenantId,check:"orphans"})]};
    const report=await prepare("Kje so ostali prevodi brez izvirnika?");
    assert.equal(report.planId,null);
    assert.deepEqual(report.operations,[]);
    assert.equal(report.report?.length,2);
    assert.ok(report.report?.every(row=>row.detail.includes("Slovenski opis: ne")));
    const request=JSON.parse(seenUser);
    assert.ok(request.lessons.some((l:{rule:string})=>l.rule===ruleText));
    const inventory=request.targetGuide.sections.flatMap((s:any)=>s.categories.flatMap((c:any)=>c.items));
    assert.equal(inventory.find((x:any)=>x.id===record).sl,true);
    assert.equal(inventory.find((x:any)=>x.id===record).photos,1);
    assert.equal(inventory.find((x:any)=>x.id===record).videos,1);
    assert.equal(inventory.find((x:any)=>x.id===one).translations.length,6);
    plan={intent:"orphan_cleanup",summary:"",notes:[],operations:[op({op:"clear_body",targetId:a.tenantId,languages:["sl",...langs],orphanOnly:false})]};
    const semantic=await prepare("Če ni slovenščine, ne rabim niti drugih jezikov.");
    assert.deepEqual(semantic.operations.map(x=>x.id).sort(),[one,two].sort());
    assert.ok(semantic.operations.every(x=>x.languages.length===6 && !x.clearSl));
    plan={intent:"learn",summary:"",notes:[],operations:[op({op:"trash_item",targetId:record})]};
    assert.deepEqual((await prepare("Ko govorim o besedilu, mislim samo opis.")).operations,[]);
    const memorise=await prepare("Zapomni si: Ko govorim o brisanju besedila, mislim le vsebino.");
    assert.equal(memorise.operations.length,1);
    assert.equal(memorise.cost.usd,0);
    const simple="Briši besedila na podstraneh, kjer manjka slovenščina.";
    const straightforward=await prepare(simple);
    assert.equal(straightforward.cost.usd,0);
    assert.deepEqual(straightforward.operations.map(x=>x.id).sort(),[one,two].sort());
    assert.equal(straightforward.review?.changes,2);
    const cmd="Izbriši vse prevode, kjer slovenskega besedila ni več.";
    const first=await prepare("Izbriši vsa tuja besedila, na podstraneh, ki nimajo slovenskega besedila.");
    assert.equal(first.cost.usd,0);
    assert.equal(first.operations.length,2);
    assert.ok(first.operations.every(x=>x.languages.length===6 && !x.clearSl));
    assert.deepEqual(first.operations.map(x=>x.id).sort(), [one,two].sort());
    const natural=await prepare("Brisanje vseh tujih besedil na podstraneh, ki nimajo slovenskega besedila");
    assert.equal(natural.cost.usd,0);
    assert.deepEqual(natural.operations.map(x=>x.id).sort(), [one,two].sort());
    // Even a mistaken model proposal must not remove a source or its valid translations.
    plan={summary:"",notes:[],operations:[op({op:"clear_body",targetId:a.tenantId,languages:["sl","de"],orphanOnly:false,excludeIds:[two!]})]};
    const limited=await prepare("Izbriši nemške prevode brez slovenskega opisa, razen Bine.");
    assert.deepEqual(limited.operations.map(x=>[x.id,x.languages,x.clearSl]),[[one,["de"],false]]);
    assert.equal((await getRows(one!)).length,8);
    await db.update(tr).set({value:"new"}).where(eq(tr.recordId,one!));
    assert.equal((await execute(first.planId,[first.operations.find(x=>x.id===one)!.index]))[0].ok,false);
    const second=await prepare(cmd);
    assert.ok((await execute(second.planId,[second.operations.find(x=>x.id===one)!.index]))[0].ok);
    assert.equal((await getRows(one!)).length,1);
    assert.equal((await getRows(two!)).length,8);
    plan={summary:"",notes:[],operations:[op({op:"clear_body",targetId:a.categoryIds.welcome,languages:["de","it"],excludeIds:[two!]})]};
    const scoped=await prepare("Izbriši nemške in italijanske opise dobrodošlice razen Bine.");
    assert.equal(scoped.operations.length,1);
    assert.ok((await execute(scoped.planId,[0]))[0].ok);
    assert.equal((await getRows(record)).length,5);
    assert.equal((await getRows(two!)).length,8);
    await edit("<p>Posodobitev</p>");
    assert.ok((await getRows(record)).every(x=>x.stale === (x.field==="body")));
    await edit("<p>&nbsp;<br></p>");
    assert.deepEqual((await getRows(record)).map(x=>x.field),["title"]);
    await edit("Novo besedilo");
    await db.insert(tr).values({recordId:record,model:"item",field:"body",lang:"de",value:"Text"});
    plan={summary:"",notes:[],operations:[op({op:"clear_body",targetId:record,languages:["sl",...langs]})]};
    const all=await prepare("Izbriši besedilo dobrodošlice in prevode.");
    assert.ok(all.operations[0].clearSl);
    assert.ok((await execute(all.planId,[0]))[0].ok);
    assert.equal((await db.select().from(itemsTable).where(eq(itemsTable.id,record)))[0].body,null);
    assert.deepEqual((await getRows(record)).map(x=>x.field),["title"]);
    assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId,record))).length,2);
    plan={intent:'remove_photos',summary:'',notes:[],operations:[op({op:'remove_photos',targetId:a.tenantId,sourceId:'direct',check:'no_sl'})]};
    const dialogue=[{question:'Pri vnosih brez slovenskega opisa ali v celotni sekciji?',answer:'Pri vnosih brez slovenskega opisa.'}];
    const reply=await prepare('Odstrani fotografije.',dialogue);
    assert.deepEqual(JSON.parse(seenUser).conversation,dialogue);
    assert.equal(JSON.parse(seenUser).originalCommand,'Odstrani fotografije.');
    assert.equal(JSON.parse(seenUser).command,dialogue[0]!.answer);
    assert.ok(reply.operations.some(o=>o.id===record));
    await edit('Nov opis');
    assert.equal((await execute(reply.planId,[reply.operations.find(o=>o.id===record)!.index]))[0].ok,false);
    await edit(null);
    plan={intent:'history',summary:'',notes:[],operations:[]};
    const day=await prepare('Kaj si delal danes?');
    assert.equal(day.planId,null);
    assert.ok(day.report?.some(r=>r.detail.includes('izbris opisa')));
    assert.ok(!JSON.parse(seenUser).recentCommands.some((g:{targets:string[]})=>g.targets.includes(two!)||g.targets.includes(b.itemIds.welcome)));
    plan={intent:'remove_photos',summary:'',notes:[],operations:[op({op:'remove_photos',targetId:a.tenantId,sourceId:'direct'})]};
    const follow='Na podstraneh, kjer si maloprej izbrisal tuje jezike, odstrani še fotografije.';
    const stale=await prepare(follow);
    assert.deepEqual(stale.operations.map(x=>x.id),[record]);
    await db.update(mediaTable).set({alt:'changed'}).where(eq(mediaTable.id,a.mediaIds.photo));
    assert.equal((await execute(stale.planId,[0]))[0].ok,false);
    const photos=await prepare(follow);
    assert.deepEqual(photos.operations.map(x=>x.id),[record]);
    assert.equal((await execute(photos.planId,[0]))[0].ok,true);
    const remaining=await db.select().from(mediaTable).where(eq(mediaTable.itemId,record));
    assert.deepEqual(remaining.map(r=>r.kind),['video']);
    const [moved]=await db.select().from(mediaTable).where(eq(mediaTable.id,a.mediaIds.photo));
    const [backup]=await db.select().from(itemsTable).where(eq(itemsTable.id,moved!.itemId!));
    assert.ok(backup?.deletedAt);
    assert.equal(backup?.isVisible,false);
    assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId,b.itemIds.welcome))).length,2);
    await edit('Opis naj ostane');
    await db.insert(mediaTable).values({itemId:record,url:'/objects/test/sample.jpg',kind:'image'});
    const combined='Briši slike, videje ter naslove tam, kjer si nazadnje izbrisal tuje prevode.';
    const requestFields = (removeFields:ModelOp['removeFields']) => ({intent:'remove_photos' as const,summary:'',notes:[],operations:[op({op:'remove_photos',targetId:a.tenantId,sourceId:'last_translations',removeFields})]});
    plan=requestFields(['video']);
    const onlyVideo=await prepare('Briši videe tam, kjer si nazadnje izbrisal prevode.');
    assert.deepEqual(onlyVideo.operations.map(r=>r.id),[record]);
    plan=requestFields(['title']);
    const onlyTitle=await prepare('Briši naslove tam, kjer si nazadnje izbrisal prevode.');
    assert.deepEqual(onlyTitle.operations.map(r=>r.id),[record]);
    plan=requestFields(['image','video','title']);
    assert.equal((await prepare('Briši samo slike tam, kjer si nazadnje izbrisal prevode.')).planId,null);
    const before=await prepare(combined);
    assert.deepEqual(before.operations.map(r=>r.id),[record]);
    await db.update(tr).set({value:'Changed title'}).where(eq(tr.recordId,record));
    assert.equal((await execute(before.planId,[0]))[0].ok,false);
    assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId,record))).length,2);
    const ready=await prepare(combined);
    assert.equal((await execute(ready.planId,[0]))[0].ok,true);
    const [original]=await db.select().from(itemsTable).where(eq(itemsTable.id,record));
    assert.equal(original!.title,null);assert.equal(original!.deletedAt,null);
    assert.match(original!.body!,/Opis naj ostane/);
    assert.equal((await getRows(record)).length,0);
    assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId,record))).length,0);
    const [video]=await db.select().from(mediaTable).where(eq(mediaTable.id,a.mediaIds.video));
    const [saved]=await db.select().from(itemsTable).where(eq(itemsTable.id,video!.itemId!));
    assert.ok(saved!.deletedAt && !saved!.isVisible && saved!.title);
    assert.equal((await getRows(saved!.id))[0]?.value,'Changed title');
    testIds.push(saved!.id);
    assert.equal((await db.select().from(mediaTable).where(eq(mediaTable.itemId,saved!.id))).length,2);
    const finalCleanup=await prepare(simple);
    assert.ok((await execute(finalCleanup.planId,finalCleanup.operations.map(o=>o.index))).every(r=>r.ok));
    const clean=await prepare(simple);
    assert.equal(clean.planId,null);
    assert.equal(clean.cost.usd,0);
    assert.equal(clean.review?.changes,0);
    assert.equal(clean.review?.clean,clean.review?.missing);
    assert.match(clean.review!.last!,/izbrisov v tem ukazu/);
    const repeated=await prepare("Briši vse tuje prevode v podstraneh, ki nimajo slovenščine.");
    assert.equal(repeated.cost.usd,0);
    assert.match(repeated.summary,/Tokrat nisem ničesar izbrisal/);
    assert.equal(repeated.planId,null);
    const turns=[{question:repeated.summary,completed:true,answer:"Ali so bili že prej izbrisani?"}];
    plan={intent:"answer",summary:"Prej sem že brisal prevode.",notes:[],operations:[op({op:"trash_item",targetId:record})]};
    const answer=await prepare(simple,turns);
    assert.deepEqual(JSON.parse(seenUser).conversation,turns);
    assert.equal(answer.planId,null);
    assert.deepEqual(answer.operations,[]);
    assert.equal((await getRows(b.itemIds.welcome)).length,8);
  } finally {
    await db.delete(tr).where(inArray(tr.recordId,testIds));
  }
});
