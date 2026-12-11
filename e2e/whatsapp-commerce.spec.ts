import { createHmac, randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { translations } from "../packages/shared/src/i18n/translations";
import {
  ADMIN_URL,
  API_URL,
  BUYER_URL,
  browserAdminSignIn,
  browserSignIn,
  testDatabaseSql,
} from "./helpers";

const sender = "94770000001";
const buyer = "buyer@e2e.example.com";

type Option = { id: string; title: string };
type FixtureMessage = {
  text?: { body: string };
  image?: { caption: string };
  type: string;
  interactive?: {
    body: { text: string };
    action: { sections?: { rows: Option[] }[]; buttons?: { reply: Option }[] };
  };
};

async function sendChat(
  request: APIRequestContext,
  input: string | { option: Option; button?: boolean },
  { invalidSignature = false } = {},
) {
  const replyType = typeof input !== "string" && input.button ? "button_reply" : "list_reply";
  const message =
    typeof input === "string"
      ? { type: "text", text: { body: input } }
      : { type: "interactive", interactive: { type: replyType, [replyType]: input.option } };
  const payload = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "902",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "901" },
              messages: [
                {
                  id: `wamid.${randomUUID()}`,
                  from: sender,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...message,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac(
    "sha256",
    invalidSignature ? "synthetic-invalid-signing" : "synthetic-wa-browser-signing",
  )
    .update(payload)
    .digest("hex");
  const received = await request.post(`${API_URL}/api/v1/webhooks/whatsapp`, {
    data: payload,
    headers: { "Content-Type": "application/json", "X-Hub-Signature-256": `sha256=${signature}` },
  });
  expect(received.status()).toBe(invalidSignature ? 403 : 200);
  return drainChat(request);
}

async function drainChat(request: APIRequestContext) {
  const drained = await request.post(`${API_URL}/__fixture/whatsapp/drain`);
  expect(drained.status()).toBe(200);
  return (await drained.json()) as {
    processed: number;
    messages: FixtureMessage[];
  };
}

function findOption(messages: FixtureMessage[], title: string | RegExp) {
  const matches = (option: Option, limit: number) =>
    typeof title === "string"
      ? option.title === title || option.title === Array.from(title).slice(0, limit).join("")
      : title.test(option.title);
  for (const message of messages) {
    const action = message.interactive?.action;
    const row = action?.sections
      ?.flatMap((section) => section.rows)
      .find((option) => matches(option, 24));
    if (row) return { option: row };
    const button = action?.buttons?.find(({ reply }) => matches(reply, 20));
    if (button) return { option: button.reply, button: true };
  }
  const labels = messages.flatMap(({ interactive }) => [
    ...(interactive?.action.sections?.flatMap((section) => section.rows.map((row) => row.title)) ??
      []),
    ...(interactive?.action.buttons?.map(({ reply }) => reply.title) ?? []),
  ]);
  throw new Error(
    `Fixture response omitted expected option: ${title}; labels: ${labels.join(", ")}`,
  );
}

function choose(request: APIRequestContext, messages: FixtureMessage[], title: string | RegExp) {
  return sendChat(request, findOption(messages, title));
}

const chatCopy = {
  en: {
    locale: "English",
    search: "Search",
    clear: "Clear cart",
    checkout: "Checkout",
    confirm: "Confirm order",
  },
  ta: {
    locale: "தமிழ்",
    search: "தேடு",
    clear: "கூடையை காலிசெய்",
    checkout: "ஆர்டர் மதிப்பாய்வு",
    confirm: "உறுதிசெய்",
  },
  si: {
    locale: "සිංහල",
    search: "සොයන්න",
    clear: "කාට් එක හිස් කරන්න",
    checkout: "ඇණවුම සමාලෝචනය",
    confirm: "තහවුරු කරන්න",
  },
};

function seedReviewedPromotion(language: keyof typeof chatCopy) {
  const revision = randomUUID();
  const draft = randomUUID();
  testDatabaseSql(`BEGIN;
    INSERT INTO promotion_drafts(id, created_by, current_version)
      SELECT '${draft}', id, 1 FROM portal_users WHERE email='admin@e2e.example.com';
    INSERT INTO promotion_revisions(
      id,draft_id,version,operation_id,request_hash,created_by,product_id,
      product_name_snapshot,asset_url_snapshot,destination_url,captions_json,
      campaign_type,audience_criteria,content_hash
    )
      SELECT '${revision}','${draft}',1,gen_random_uuid(),repeat('a',64),d.created_by,p.id,
      'Fixture WhatsApp promotion ${language}','https://buyer.example.test/fixture.png',
      'https://buyer.example.test/?product=' || p.id,
      '{"en":"Fixture offer","ta":"சோதனைச் சலுகை","si":"පරීක්ෂණ දීමනාව"}',
      'promotional_offers','{}',repeat('b',64)
      FROM promotion_drafts d CROSS JOIN products p WHERE d.id='${draft}' AND p.sku='E2E-TEA';
    INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason)
      SELECT gen_random_uuid(),repeat('c',64),'${draft}','${revision}',created_by,'submitted','Fixture submission'
      FROM promotion_drafts WHERE id='${draft}';
    INSERT INTO promotion_decisions(operation_id,request_hash,draft_id,revision_id,actor_id,action,reason)
      SELECT gen_random_uuid(),repeat('d',64),'${draft}','${revision}',id,'approved','Independent fixture review'
      FROM portal_users WHERE role='super_admin' ORDER BY id LIMIT 1;
    COMMIT;`);
  return revision;
}

function seedTransferPeer() {
  const subject = randomUUID();
  const email = `wa-peer-${subject}@e2e.example.com`;
  const id = testDatabaseSql(`WITH identity AS (
    INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at)
    VALUES ('${subject}','WhatsApp fixture peer','${email}',true,NOW(),NOW()) RETURNING id
  ), credential AS (
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
    SELECT '${randomUUID()}',identity.id,identity.id,'credential','local:credential',a.password,NOW(),NOW()
    FROM identity CROSS JOIN auth_accounts a
    JOIN portal_users u ON a.user_id=u.auth_user_id
    WHERE u.email='admin@e2e.example.com' AND a.provider_id='credential'
    LIMIT 1 RETURNING user_id
  ), peer AS (
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status,access_role_id)
    SELECT credential.user_id,'Fixture staff','WhatsApp fixture peer','${email}','admin','active',u.access_role_id
    FROM credential CROSS JOIN portal_users u WHERE u.email='admin@e2e.example.com'
    RETURNING id
  ) SELECT id FROM peer;`);
  expect(id).toMatch(/^[1-9][0-9]*$/);
  return { id, email };
}

test("@regression forwarded WhatsApp link cannot bind a different verified Buyer", async ({
  page,
  request,
}) => {
  const subject = randomUUID();
  const email = `wa-buyer-${subject}@e2e.example.com`;
  testDatabaseSql(`BEGIN;
    INSERT INTO auth_users(id,name,email,email_verified,phone_number,phone_number_verified,created_at,updated_at)
    VALUES ('${subject}','Fixture alternate Buyer','${email}',true,'+94770000999',true,NOW(),NOW());
    INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at)
    SELECT '${randomUUID()}','${subject}','${subject}','credential','local:credential',a.password,NOW(),NOW()
    FROM auth_accounts a JOIN portal_users u ON u.auth_user_id=a.user_id
    WHERE u.email='buyer@e2e.example.com' AND a.provider_id='credential' LIMIT 1;
    INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,phone,role,status)
    VALUES ('${subject}','Fixture alternate Buyer','Alternate Buyer','${email}','+94770000999','buyer','active');
    COMMIT;`);
  const rejected = await sendChat(request, "Link account", { invalidSignature: true });
  expect(rejected.processed).toBe(0);
  expect(rejected.messages).toEqual([]);
  expect(testDatabaseSql("SELECT count(*) FROM whatsapp_inbound_events")).toBe("0");
  expect(testDatabaseSql("SELECT count(*) FROM whatsapp_link_challenges")).toBe("0");
  const issued = await sendChat(request, "Link account");
  const challenge = issued.messages.flatMap(
    (message) => message.text?.body.match(/#whatsapp-link=([A-Za-z0-9_-]{43})/)?.[1] ?? [],
  );
  expect(challenge).toHaveLength(1);
  await browserSignIn(page, BUYER_URL, email);
  await expect(page.locator('button[aria-haspopup="menu"]')).toBeVisible();
  await page.goto(`${BUYER_URL}/#whatsapp-link=${challenge[0]}`);
  const dialog = page.getByRole("dialog", { name: translations.en.whatsappLinkTitle });
  await expect(dialog.getByRole("alert")).toHaveText(translations.en.whatsappLinkUnavailable);
  await expect(
    dialog.getByRole("button", { name: translations.en.whatsappLinkConfirm }),
  ).toHaveCount(0);
  await expect(page).toHaveURL((url) => url.hash === "");
  expect(
    testDatabaseSql("SELECT count(*) FROM whatsapp_buyer_links WHERE revoked_at IS NULL"),
  ).toBe("0");
  expect(
    testDatabaseSql(
      "SELECT count(*) FROM whatsapp_link_challenges WHERE consumed_at IS NULL AND expires_at>now()",
    ),
  ).toBe("1");
});

for (const language of ["en", "ta", "si"] as const) {
  test(`@regression ${language} signed WhatsApp handoff links the real Buyer session`, async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    page.setDefaultTimeout(12_000);
    testDatabaseSql(
      "UPDATE auth_users SET phone_number='+94770000001',phone_number_verified=true WHERE email='buyer@e2e.example.com'",
    );
    // Set the saved preference before sign-in so linking reads the intended
    // language even when a previous browser journey changed this fixture.
    testDatabaseSql(
      `UPDATE portal_users SET language_preference='${language}' WHERE email='buyer@e2e.example.com'`,
    );
    await browserSignIn(page, BUYER_URL, buyer);
    await page.locator('button[aria-haspopup="menu"]').waitFor();
    await page.evaluate((locale) => localStorage.setItem("alpha-language", locale), language);
    await page.reload();
    await expect(page.locator('button[aria-haspopup="menu"]')).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", `${language}-LK`);
    await expect
      .poll(() =>
        testDatabaseSql(
          "SELECT language_preference FROM portal_users WHERE email='buyer@e2e.example.com'",
        ),
      )
      .toBe(language);

    const greeting = await sendChat(request, "Hi");
    expect(
      greeting.messages.some((message) => ["text", "interactive"].includes(message.type)),
    ).toBe(true);
    const languages = await sendChat(request, "Language");
    await choose(request, languages.messages, chatCopy[language].locale);
    const sent = await sendChat(request, "Link account");
    const challenge = sent.messages.flatMap(
      (message) => message.text?.body.match(/#whatsapp-link=([A-Za-z0-9_-]{43})/)?.[1] ?? [],
    );
    expect(challenge.length).toBe(1);
    const copy = translations[language];
    await page.goto(`${BUYER_URL}/#whatsapp-link=${challenge[0]}`);
    const dialog = page.getByRole("dialog", { name: copy.whatsappLinkTitle });
    await expect(dialog.getByText(/0001/)).toBeVisible();
    await expect(page).toHaveURL((url) => url.hash === "");
    await dialog.getByRole("button", { name: copy.whatsappLinkConfirm }).click();
    await expect(dialog.getByRole("status")).toHaveText(copy.whatsappLinkSuccess);
    expect(
      testDatabaseSql("SELECT count(*) FROM whatsapp_buyer_links WHERE revoked_at IS NULL"),
    ).toBe("1");
    const persistedLanguage = testDatabaseSql("SELECT locale FROM whatsapp_conversations");
    expect(persistedLanguage).toBe(language);
    await sendChat(request, chatCopy[language].search);
    const products = await sendChat(request, "E2E Ceylon Tea");
    const product = await choose(request, products.messages, /^E2E Ceylon Tea/);
    expect(
      product.messages.some((message) =>
        (message.text?.body ?? message.image?.caption ?? "").includes("LKR"),
      ),
    ).toBe(true);
    const cart = await sendChat(request, "2");
    expect(
      cart.messages.some((message) => message.interactive?.body.text.includes("E2E Ceylon Tea")),
    ).toBe(true);

    await page.reload();
    await page.getByRole("button", { name: copy.shoppingCart, exact: true }).click();
    await expect(page.getByRole("dialog", { name: copy.shoppingCart })).toContainText(
      "E2E Ceylon Tea",
    );

    const clearReview = await choose(request, cart.messages, chatCopy[language].clear);
    await choose(request, clearReview.messages, chatCopy[language].clear);
    const qty = "2";
    await sendChat(request, chatCopy[language].search);
    const selected = await sendChat(request, "E2E Ceylon Tea");
    await choose(request, selected.messages, /^E2E Ceylon Tea/);
    const restoredCart = await sendChat(request, qty);
    const review = await choose(request, restoredCart.messages, chatCopy[language].checkout);
    const action = findOption(review.messages, chatCopy[language].confirm);
    const orders = () =>
      Number(testDatabaseSql("SELECT count(*) FROM whatsapp_order_attributions"));
    const reserved = () =>
      Number(testDatabaseSql("SELECT reserved_stock FROM products WHERE sku='E2E-TEA'"));
    const before = orders();
    const beforeReserved = reserved();
    expect(review.messages.some((message) => message.interactive?.body.text.includes("LKR"))).toBe(
      true,
    );
    const placed = await sendChat(request, action);
    const orderNumber = placed.messages.flatMap(
      (message) => message.text?.body.match(/AT-[A-F0-9]{10}/)?.[0] ?? [],
    );
    expect(orderNumber).toHaveLength(1);
    await sendChat(request, action);
    expect(orders()).toBe(before + 1);
    expect(reserved()).toBe(beforeReserved + Number(qty));
    expect(
      testDatabaseSql(
        "SELECT o.status FROM orders o JOIN whatsapp_order_attributions a ON a.order_id=o.id ORDER BY o.id DESC LIMIT 1",
      ),
    ).toBe("submitted");
    const tracking = await sendChat(request, `Track ${orderNumber[0]}`);
    expect(
      tracking.messages.some((message) => message.interactive?.body.text.includes(orderNumber[0])),
    ).toBe(true);

    await page.goto(`${BUYER_URL}/?view=buyer&buyerSection=orders&buyerOrder=${orderNumber[0]}`);
    await expect(page.getByText(orderNumber[0], { exact: false }).first()).toBeVisible();
    // Leave the order detail route before opening the account menu.
    await page.goto(`${BUYER_URL}/?view=buyer&buyerSection=orders`);

    await page.locator('button[aria-haspopup="menu"]').click();
    await page.getByRole("menuitem", { name: copy.manageProfile }).click();
    await page.getByRole("checkbox", { name: copy.whatsappMarketing }).check();
    await page.getByRole("button", { name: copy.savePreferences }).click();
    await expect(page.getByText(copy.whatsappSettingsSaved)).toBeVisible();
    const revision = seedReviewedPromotion(language);

    const admin = await page.context().browser()!.newPage();
    admin.setDefaultTimeout(12_000);
    try {
      await browserAdminSignIn(admin, "admin@e2e.example.com");
      await admin.goto(`${ADMIN_URL}/?section=orders&orderNumber=${orderNumber[0]}`);
      const details = admin.getByRole("dialog", { name: new RegExp(orderNumber[0]) });
      const approval = admin.waitForResponse(
        (response) =>
          response.request().method() === "POST" &&
          /\/admin\/orders\/[^/]+\/approve$/.test(response.url()),
      );
      await details.getByRole("button", { name: "Approve", exact: true }).click();
      expect((await approval).status()).toBe(200);
      for (const status of ["processing", "dispatched", "delivered"]) {
        await details.getByLabel("Update status").selectOption(status);
        const update = admin.waitForResponse(
          (response) =>
            response.request().method() === "PATCH" &&
            /\/admin\/orders\/[^/]+\/status$/.test(response.url()),
        );
        await details.getByRole("button", { name: "Update status" }).click();
        expect((await update).status()).toBe(200);
      }
      await admin.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=whatsapp&whatsappView=inbox`,
      );
      const inbox = admin.getByRole("region", { name: "WhatsApp inbox", exact: true });
      await inbox.getByRole("link", { name: /0001/ }).click();
      const takeover = "Take over conversation";
      await inbox.getByRole("button", { name: takeover }).click();
      await admin
        .getByRole("dialog", { name: takeover })
        .getByRole("button", { name: takeover })
        .click();

      const reply = "Synthetic staff handover reply";
      await inbox.getByLabel("Reply to customer").fill(reply);
      await admin
        .getByRole("navigation", { name: "WhatsApp", exact: true })
        .getByRole("link", { name: "Approved templates" })
        .click();
      const unsaved = admin.getByRole("dialog", {
        name: translations.en.unsavedBusinessContentChanges,
      });
      await unsaved.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(inbox.getByLabel("Reply to customer")).toHaveValue(reply);

      await inbox.getByRole("button", { name: "Review reply" }).click();
      await admin
        .getByRole("dialog", { name: "Review reply" })
        .getByRole("button", { name: "Queue reply" })
        .click();
      await expect(inbox.getByRole("status").filter({ hasText: "Reply queued" })).toBeVisible();
      const staffDelivery = await drainChat(request);
      expect(staffDelivery.messages.filter((message) => message.text?.body === reply)).toHaveLength(
        1,
      );
      expect((await drainChat(request)).messages).toHaveLength(0);

      const peer = seedTransferPeer();
      await inbox.getByRole("button", { name: "Transfer conversation" }).click();
      const transfer = admin.getByRole("dialog", { name: "Transfer conversation" });
      await transfer.getByLabel("Receiving staff ID").fill(peer.id);
      await transfer
        .getByLabel("Reason for this action")
        .fill("Transfer fixture conversation to peer");
      await transfer.getByRole("button", { name: "Confirm", exact: true }).click();
      await expect(transfer).toHaveCount(0);
      await expect(inbox.getByLabel("Reply to customer")).toHaveCount(0);
      const conversationUrl = admin.url();
      const peerPage = await page.context().browser()!.newPage();
      try {
        await browserAdminSignIn(peerPage, peer.email);
        await peerPage.goto(conversationUrl);
        const peerInbox = peerPage.getByRole("region", { name: "WhatsApp inbox", exact: true });
        const release = "Return to automated replies";
        await peerInbox.getByRole("button", { name: release }).click();
        await peerPage
          .getByRole("dialog", { name: release })
          .getByRole("button", { name: release })
          .click();
        await expect(peerInbox.getByRole("button", { name: takeover })).toBeVisible();
      } finally {
        await peerPage.context().close();
      }
      await drainChat(request);
      await admin.goto(
        `${ADMIN_URL}/?section=business-content&marketingTab=whatsapp&whatsappView=campaigns`,
      );
      await admin
        .getByRole("combobox")
        .filter({
          has: admin.getByRole("option", {
            name: new RegExp(`Fixture WhatsApp promotion ${language}`),
          }),
        })
        .selectOption(revision);
      const reviewCampaign = async () => {
        await admin.getByRole("button", { name: "Review and queue campaign" }).click();
        const review = admin.getByRole("dialog", { name: "Confirm campaign audience" });
        await expect(review.getByText("Campaign recipients: 1")).toBeVisible();
        await review
          .getByLabel("Reason for this action")
          .fill("Reviewed fixture WhatsApp campaign");
        await review.getByRole("button", { name: "Confirm", exact: true }).click();
        await expect(review).toHaveCount(0);
        await expect(admin).toHaveURL(/whatsappCampaignId=/);
      };
      await reviewCampaign();
      const output = await drainChat(request);
      expect(output.messages.filter((message) => message.type === "template")).toHaveLength(1);
      await reviewCampaign();
      await admin.getByRole("button", { name: "Cancel", exact: true }).click();
      const cancel = admin.getByRole("dialog", { name: "Cancel remaining campaign sends" });
      await cancel.getByRole("button", { name: "Confirm", exact: true }).click();
      await expect(cancel).toHaveCount(0);
      expect(
        (await drainChat(request)).messages.filter((message) => message.type === "template"),
      ).toHaveLength(0);
    } finally {
      await admin.context().close();
    }
    expect(
      testDatabaseSql(
        "SELECT o.status FROM orders o JOIN whatsapp_order_attributions a ON a.order_id=o.id ORDER BY o.id DESC LIMIT 1",
      ),
    ).toBe("delivered");
    expect(reserved()).toBe(beforeReserved);
    await sendChat(request, "STOP");
    expect(
      testDatabaseSql(
        "SELECT count(*) FROM whatsapp_consents WHERE purpose='marketing' AND revoked_at IS NULL",
      ),
    ).toBe("0");
    await sendChat(request, "Unlink");
    expect(
      testDatabaseSql("SELECT count(*) FROM whatsapp_buyer_links WHERE revoked_at IS NULL"),
    ).toBe("0");
  });
}
