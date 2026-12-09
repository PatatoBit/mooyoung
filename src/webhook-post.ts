import { verifyHubSignature256 } from "./crypto";
import { parseAllowedUsernames, isUsernameAllowed, type Env } from "./env";
import {
  buildNormalizedEvent,
  hasReelToSave,
  isProcessableMessageEvent,
} from "./extract";
import { processNormalizedEvent } from "./pipeline";
import { lookupInstagramUsername } from "./instagram";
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
      // Only save and reply to reel DMs — ignore plain text / non-reel shares.
      if (!hasReelToSave(normalized)) {
        logSkippedEvent("no_reel", event);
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
