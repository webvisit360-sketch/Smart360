import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import sharp from "sharp";

import {
  _setConciergeWelcomeDeliveryOverride,
  CONCIERGE_WELCOME_REPLY_TO,
  renderConciergeWelcomeEmail,
  sendConciergeWelcomeEmail,
  type ConciergeWelcomeEmailBody,
} from "../lib/conciergeWelcomeEmail";
import { buildWelcomeEmailBody } from "../lib/lifecycleEmails";
import { renderReadyNotice } from "../lib/guideReadyNotice";

const EXACT_COPY =
  "Vaš digitalni vodnik v celoti pripravljamo in urejamo mi — vam ni treba storiti ničesar. Vse spremembe, dopolnitve ali fotografije nam kadar koli pošljite na hello@smart360.info in jih vnesemo za vas.";
const FIXTURE = {
  recipient: "host@example.com",
  tenantName: "Apartmaji Gril",
  guideUrl: "https://gril.example.invalid/",
};

afterEach(() => {
  _setConciergeWelcomeDeliveryOverride(null);
});

describe("concierge welcome email", () => {
  test("email raster generator uses canonical faceted paths and the unchanged supersampled pipeline", () => {
    const generator = readFileSync(new URL("../../scripts/generate-email-header-marks.mjs", import.meta.url), "utf8");
    assert.match(generator, /smart360-kolobar-faceted\.svg/);
    assert.doesNotMatch(generator, /smart360-kolobar-temno\.svg/);
    assert.match(generator, /Archivo-800\.ttf/);
    assert.match(generator, /retina = 3, scale = 4/);
    assert.match(generator, /kernel: "lanczos3"/);
    assert.match(generator, /ctx\.fillStyle = "#121A14"/);
  });
  test("all four lifecycle variants share one exact 198x46 header without an accent bar", async () => {
    const url = "https://smart360.info/glamping-gril";
    const htmls = [
      buildWelcomeEmailBody({
        to: "preview@example.invalid", propertyName: "Apartmaji Gril",
        setPasswordUrl: "https://preview.invalid/disabled-example",
      }, "Smart360 <hello@smart360.info>").html,
      renderConciergeWelcomeEmail({ tenantName: "Apartmaji Gril", guideUrl: url }).html,
      (await renderReadyNotice({ tenantName: "Apartmaji Gril", slug: "glamping-gril", guideUrl: url, mode: "self_service" })).html,
      (await renderReadyNotice({ tenantName: "Apartmaji Gril", slug: "glamping-gril", guideUrl: url, mode: "concierge" })).html,
    ];
    const img = /<img src="https:\/\/smart360\.info\/brand\/smart360-email-lockup-host-594x138\.png\?v=faceted-1" width="198" height="46" alt="Smart360" style="display:block;width:198px;height:46px;[^"]*">/;
    const headers = htmls.map(html => {
      assert.doesNotMatch(html, /#DD9A2B|height:5px;line-height:5px;font-size:0;background:|<tr><td><div style="height:3px/);
      assert.doesNotMatch(html, />SMART360<\/|>Smart360<\/div>/);
      assert.match(html, /<td height="48" style="height:48px;font-size:0;line-height:48px;mso-line-height-rule:exactly">&nbsp;<\/td>/);
      assert.match(html, /<h2 style="[^"]*margin:0 0 14px;/);
      return html.match(img)?.[0];
    });
    assert.ok(headers[0], "canonical header is present");
    assert.deepEqual(headers, Array(4).fill(headers[0]));
  });
  test("one canonical lockup meets the largest 3x display, opaque white field and dark ink", async () => {
    const file = new URL("../../../smart360/public/brand/smart360-email-lockup-host-594x138.png", import.meta.url);
    const { data, info } = await sharp(readFileSync(file)).raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 198 * 3);
    assert.equal(info.height, 46 * 3);
    assert.equal(info.channels, 3);
    assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255]);
    assert.deepEqual([...data.subarray((info.width * info.height - 1) * 3)], [255, 255, 255]);
    let darkWordmarkPixels = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 174; x < info.width; x++) {
        const i = (y * info.width + x) * 3;
        if (data[i] === 18 && data[i + 1] === 26 && data[i + 2] === 20) darkWordmarkPixels++;
      }
    }
    assert.ok(darkWordmarkPixels > 1000, "raster wordmark has solid #121A14 ink");
  });
  test("uses the normal invitation's CGP renderer with exact concierge copy", () => {
    const body = renderConciergeWelcomeEmail(FIXTURE);
    for (const content of [body.html, body.text]) {
      assert.ok(content.includes(EXACT_COPY));
      assert.ok(content.includes("Oglejte si svoj vodnik"));
      assert.ok(content.includes(FIXTURE.guideUrl));
      assert.doesNotMatch(content, /Nastavite geslo/i);
      assert.doesNotMatch(content, /račun|account/i);
      assert.doesNotMatch(content, /povabil|invitation/i);
      assert.doesNotMatch(content, /portal\/|token=/i);
    }
    assert.ok(body.html.includes("background:#157347;color:#FFFFFF"));
    assert.ok(body.html.includes("max-width:560px;background:#FFFFFF"));
    assert.doesNotMatch(body.html, /#DD9A2B|height:3px;line-height:3px;font-size:0;background:/);
    assert.ok(body.html.includes('src="https://smart360.info/brand/smart360-email-lockup-host-594x138.png?v=faceted-1" width="198" height="46" alt="Smart360" style="display:block;width:198px;height:46px;'));
    assert.doesNotMatch(body.html, />SMART360<\/|>Smart360<\/div>/);
  });

  test("escapes tenant content", () => {
    const body = renderConciergeWelcomeEmail({
      ...FIXTURE,
      tenantName: '<img src=x onerror="alert(1)">',
    });
    assert.ok(body.html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
    assert.ok(!body.html.includes('<img src=x onerror="alert(1)">'));
  });

  test("sender passes the same rendered body to shared delivery without real I/O", async () => {
    process.env["ORDER_EMAIL_FROM"] = "hello@smart360.info";
    let captured: ConciergeWelcomeEmailBody | null = null;
    let capturedKey: string | undefined;
    _setConciergeWelcomeDeliveryOverride(async (body, options) => {
      captured = body;
      capturedKey = options?.idempotencyKey;
      return { ok: true, providerMessageId: "test-only-id" };
    });

    const result = await sendConciergeWelcomeEmail(FIXTURE, "concierge-welcome-fixture");
    assert.deepEqual(result, { ok: true, providerMessageId: "test-only-id" });
    assert.deepEqual(captured, {
      from: "Smart360 <hello@smart360.info>",
      reply_to: CONCIERGE_WELCOME_REPLY_TO,
      to: [FIXTURE.recipient],
      ...renderConciergeWelcomeEmail(FIXTURE),
    });
    assert.equal(
      (captured as ConciergeWelcomeEmailBody | null)?.reply_to,
      "hello@smart360.info",
    );
    assert.equal(capturedKey, "concierge-welcome-fixture");
  });

  test("sender rejects a missing recipient before transport", async () => {
    let called = false;
    _setConciergeWelcomeDeliveryOverride(async () => {
      called = true;
      return { ok: true, providerMessageId: null };
    });
    await assert.rejects(
      sendConciergeWelcomeEmail({ ...FIXTURE, recipient: "" }),
      /recipient is required/,
    );
    assert.equal(called, false);
  });

  test("signature approval fixtures are exact outputs of the two production renderers", () => {
    const disabledUrl = "https://preview.invalid/disabled-example-not-a-real-link";
    const selfService = buildWelcomeEmailBody({
      to: "preview-recipient@example.invalid",
      propertyName: "Apartmaji Gril",
      setPasswordUrl: disabledUrl,
    }, "Smart360 <hello@smart360.info>");
    const concierge = renderConciergeWelcomeEmail({
      tenantName: "Apartmaji Gril",
      guideUrl: disabledUrl,
    });
    const selfServicePreview = readFileSync(
      new URL("../../../../reports/trak-signature/gril-dobrodosli-samostojno-production.html", import.meta.url),
      "utf8",
    ).trimEnd();
    const conciergePreview = readFileSync(
      new URL("../../../../reports/trak-signature/gril-dobrodosli-ureja-smart360-production.html", import.meta.url),
      "utf8",
    ).trimEnd();

    // Historical approvals stay immutable. Only the public mailbox and domain changed.
    const currentContact = (html: string) => html.replaceAll("info@webvisit360.com", "hello@smart360.info").replaceAll("webvisit360.com", "smart360.info");
    assert.equal(currentContact(selfServicePreview), selfService.html);
    assert.equal(currentContact(conciergePreview), concierge.html);
    // Keep the historical approval fixtures untouched, and prove the signature
    // row is the only change to their full message HTML.
    for (const [filename, html] of [["self-service.html", selfService.html], ["concierge.html", concierge.html]]) {
      const before = readFileSync(new URL(`../../../../previews/management-mode/${filename}`, import.meta.url), "utf8").trimEnd();
      const withoutSignature = html.replace(/<tr><td height="4"[^>]*><img src="https:\/\/smart360\.info\/brand\/smart360-email-signature-r14-1116x8\.png\?v=tour-1"[^>]*><\/td><\/tr>\n/, "");
      assert.equal(withoutSignature, currentContact(before), "No other welcome email changes");
    }
    assert.ok(selfServicePreview.includes(disabledUrl));
    assert.ok(conciergePreview.includes(disabledUrl));
    assert.doesNotMatch(selfServicePreview + conciergePreview, /token=|example\.com\/portal/i);
  });
});