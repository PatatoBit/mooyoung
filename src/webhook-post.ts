import { verifyHubSignature256 } from "./crypto";
import { insertInboxIfNew, updateInboxEvent } from "./db";
import { parseAllowedUsernames, isUsernameAllowed, usernameToAddedBy, type Env } from "./env";
import {
  buildNormalizedEvent,
  hasReelToSave,
  isProcessableMessageEvent,
} from "./extract";
import { processNormalizedEvent } from "./pipeline";
import {
  lookupInstagramUsername,
  MOOYOUNG_REEL_ONLY_REPLY_TEXT,
  sendMooyoungSavedReply,
} from "./instagram";
import type { MessagingEvent, WebhookPayload } from "./types";

const usernameCache = new Map<string, string>();

type SkipReason = "not_message" | "sender_not_allowed" | "no_reel";

function attachmentTypesFromEvent(event: MessagingEvent): string[] {
  const attachments = event.message?.attachments ?? [];
  return attachments.map((att) =>
    typeof att.type === "string" && att.type.trim() ? att.type : "unknown",
  );
}

function logSkippedEvent(
  reason: SkipReason,
  event: MessagingEvent,
): void {
  console.log(
    JSON.stringify({
      event: "mooyoung_event_skipped",
      reason,
      attachmentTypes: attachmentTypesFromEvent(event),
      hasText: Boolean(event.message?.text?.trim()),
    }),
  );
}

export async function handleWebhookPost(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const signature = request.headers.get("X-Hub-Signature-256");
  const rawBody = await request.text();

  const valid = await verifyHubSignature256(
    rawBody,
    signature,
    env.INSTAGRAM_APP_SECRET,
  );
  if (!valid) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: WebhookPayload;
  try {
    payload = JSON.parse(rawBody) as WebhookPayload;
  } catch {
    return new Response("Bad Request", { status: 400 });
  }

  ctx.waitUntil(processWebhookPayload(env, payload));

  return new Response("OK", { status: 200 });
}

async function replyReelOnlyOnce(
  env: Env,
  params: {
    senderId: string;
    messageId: string;
    username: string;
    recipientIgId: string;
    normalized: ReturnType<typeof buildNormalizedEvent>;
  },
): Promise<void> {
  const addedBy = usernameToAddedBy(params.username);
  if (!addedBy) {
    return;
  }

  const inbox = await insertInboxIfNew(env.DB, {
    message_id: params.normalized.message_id,
    sender_id: params.normalized.sender_id,
    sender_username: params.normalized.sender_username,
    added_by: addedBy,
    text: params.normalized.text,
    reels_json: JSON.stringify(params.normalized.reels),
    attachments_json: JSON.stringify(params.normalized.attachments),
  });

  // message_id already seen — never reply twice.
  if (!inbox.inserted) {
    return;
  }

  if (inbox.id != null) {
    await updateInboxEvent(env.DB, inbox.id, { result_status: "ignored" });
  }

  await sendMooyoungSavedReply({
    recipientIgId: params.recipientIgId,
    senderIgsid: params.senderId,
    messageId: params.messageId,
    accessToken: env.INSTAGRAM_ACCESS_TOKEN,
    graphBaseUrl: env.INSTAGRAM_GRAPH_BASE_URL,
    text: MOOYOUNG_REEL_ONLY_REPLY_TEXT,
  });
}

export async function processWebhookPayload(
  env: Env,
  payload: WebhookPayload,
): Promise<void> {
  const allowed = parseAllowedUsernames(env.ALLOWED_USERNAMES);

  for (const entry of payload.entry ?? []) {
    for (const event of entry.messaging ?? []) {
      if (!isProcessableMessageEvent(event)) {
        logSkippedEvent("not_message", event);
        continue;
      }

      let username = usernameCache.get(event.sender.id);
      if (!username) {
        const lookedUp = await lookupInstagramUsername(
          event.sender.id,
          env.INSTAGRAM_ACCESS_TOKEN,
          env.INSTAGRAM_GRAPH_BASE_URL,
        );
        if (!lookedUp) {
          continue;
        }
        username = lookedUp;
        usernameCache.set(event.sender.id, username);
      }

      if (!isUsernameAllowed(username, allowed)) {
        logSkippedEvent("sender_not_allowed", event);
        continue;
      }

      const normalized = buildNormalizedEvent(event, username);
      // Only save reels — non-reel DMs get a short reply (once per message_id).
      if (!hasReelToSave(normalized)) {
        logSkippedEvent("no_reel", event);
        const recipientIgId = event.recipient?.id ?? entry.id;
        if (recipientIgId) {
          await replyReelOnlyOnce(env, {
            senderId: event.sender.id,
            messageId: event.message.mid!,
            username,
            recipientIgId,
            normalized,
          });
        }
        continue;
      }

      const recipientIgId = event.recipient?.id ?? entry.id;
      await processNormalizedEvent(env, normalized, { recipientIgId });
    }
  }
}

/** Test helper: clear in-memory username cache between tests. */
export function clearUsernameCacheForTests(): void {
  usernameCache.clear();
}
