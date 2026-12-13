import { randomUUID } from "node:crypto";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";

/**
 * Staging for the guide command agent. A preview stores the validated plan
 * and its assets (uploaded photos/videos, PDF and web images) in private
 * object storage, so the confirmation executes exactly the previewed plan on
 * any instance (the deployment autoscales; memory is not shared).
 * Server-generated keys only; nothing here is reachable by a public URL.
 */

export const STAGING_TTL_MS = 6 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stagingRoot() {
  const dir = new ObjectStorageService().getPrivateObjectDir().replace(/\/+$/, "");
  const [, bucket, ...prefix] = dir.split("/");
  if (!bucket) throw new Error("Invalid PRIVATE_OBJECT_DIR");
  return { bucket: objectStorageClient.bucket(bucket), prefix: [...prefix, "guide-agent"].join("/") };
}

function planFile(planId: string, name: string) {
  if (!uuid.test(planId) || !/^(plan\.json|asset-\d{1,3})$/.test(name)) throw new Error("Invalid staging key");
  const { bucket, prefix } = stagingRoot();
  return bucket.file(`${prefix}/${planId}/${name}`);
}

export function newPlanId(): string {
  return randomUUID();
}

export async function stageAsset(planId: string, index: number, buffer: Buffer, mimetype: string): Promise<void> {
  await planFile(planId, `asset-${index}`).save(buffer, { contentType: mimetype, resumable: false });
}

export async function readAsset(planId: string, index: number): Promise<Buffer> {
  const [buffer] = await planFile(planId, `asset-${index}`).download();
  return buffer;
}

export async function stagePlan(planId: string, plan: unknown): Promise<void> {
  await planFile(planId, "plan.json").save(JSON.stringify(plan), {
    contentType: "application/json", resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
  });
}

/**
 * Claims the plan for execution exactly once: the read generation is deleted
 * with a generation precondition, so a second confirmation (double click,
 * another instance) finds nothing and is refused.
 */
export async function claimPlan<T>(planId: string): Promise<T | null> {
  if (!uuid.test(planId)) return null;
  const file = planFile(planId, "plan.json");
  let generation: string;
  let body: Buffer;
  try {
    const [meta] = await file.getMetadata();
    generation = String(meta.generation);
    [body] = await file.download();
  } catch (error) {
    if ((error as { code?: number }).code === 404) return null;
    throw error;
  }
  try {
    await file.delete({ ifGenerationMatch: generation });
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code === 404 || code === 412) return null;
    throw error;
  }
  return JSON.parse(body.toString("utf8")) as T;
}

/** Removes a plan's remaining staged files (after execution or on expiry). */
export async function dropPlan(planId: string): Promise<void> {
  if (!uuid.test(planId)) return;
  const { bucket, prefix } = stagingRoot();
  const [files] = await bucket.getFiles({ prefix: `${prefix}/${planId}/` });
  await Promise.all(files.map((file) => file.delete({ ignoreNotFound: true }).catch(() => undefined)));
}

/** Best-effort sweep of staged plans older than the TTL (run on each preview). */
export async function sweepExpiredPlans(now = Date.now()): Promise<void> {
  const { bucket, prefix } = stagingRoot();
  const [files] = await bucket.getFiles({ prefix: `${prefix}/` });
  await Promise.all(files
    .filter((file) => {
      const created = Date.parse(String(file.metadata.timeCreated ?? ""));
      return Number.isFinite(created) && now - created > STAGING_TTL_MS;
    })
    .map((file) => file.delete({ ignoreNotFound: true }).catch(() => undefined)));
}
