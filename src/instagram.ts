export const DEFAULT_INSTAGRAM_GRAPH_BASE_URL =
  "https://graph.facebook.com/v27.0";

export const MOOYOUNG_SAVED_REPLY_TEXT = "เซฟให้แล้วงับ";

const SAVED_REPLY_BACKOFF_MS = [250, 500, 1000] as const;

export interface SendMooyoungSavedReplyParams {
  recipientIgId: string;
  senderIgsid: string;
  messageId?: string;
  accessToken: string;
  graphBaseUrl?: string;
  /** Injectable for tests; defaults to setTimeout-based delay. */
  delayMs?: (ms: number) => Promise<void>;
}

function parseGraphErrorCode(body: string): number | null {
  try {
    const data = JSON.parse(body) as { error?: { code?: number } };
    const code = data.error?.code;
    return typeof code === "number" ? code : null;
  } catch {
    return null;
  }
}

function shouldUseBackoffRetry(status: number, errorCode: number | null): boolean {
  return status >= 500 || errorCode === 1;
}

export async function sendMooyoungSavedReply(
  params: SendMooyoungSavedReplyParams,
): Promise<void> {
  const {
    recipientIgId,
    senderIgsid,
    messageId,
    accessToken,
    graphBaseUrl,
    delayMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = params;

  if (!accessToken?.trim() || !recipientIgId?.trim()) {
    return;
  }

  const base = (graphBaseUrl ?? DEFAULT_INSTAGRAM_GRAPH_BASE_URL).replace(
    /\/$/,
    "",
  );
  const url = `${base}/${encodeURIComponent(recipientIgId)}/messages`;

  const buildBody = (withReplyTo: boolean): string => {
    const payload: {
      recipient: { id: string };
      message: { text: string };
      reply_to?: { mid: string };
    } = {
      recipient: { id: senderIgsid },
      message: { text: MOOYOUNG_SAVED_REPLY_TEXT },
    };
    if (
      withReplyTo &&
      typeof messageId === "string" &&
      messageId.trim().length > 0
    ) {
      payload.reply_to = { mid: messageId.trim() };
    }
    return JSON.stringify(payload);
  };

  const post = (body: string) =>
    fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body,
    });

  const logSent = () => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "mooyoung_reply_sent",
        recipient_ig_id: recipientIgId,
        sender_igsid: senderIgsid,
        message_id: messageId ?? null,
      }),
    );
  };

  const logFailed = (status: number | null, body: string, err?: string) => {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "mooyoung_reply_failed",
        recipient_ig_id: recipientIgId,
        sender_igsid: senderIgsid,
        message_id: messageId ?? null,
        ...(status !== null ? { status, body: body.slice(0, 500) } : { err }),
      }),
    );
  };

  try {
    const hasMid =
      typeof messageId === "string" && messageId.trim().length > 0;
    let response = await post(buildBody(hasMid));

    if (!response.ok && hasMid) {
      response = await post(buildBody(false));
    }

    if (response.ok) {
      logSent();
      return;
    }

    let errBody = await response.text();
    let status = response.status;
    let errorCode = parseGraphErrorCode(errBody);
    const bodyWithoutReply = buildBody(false);

    if (shouldUseBackoffRetry(status, errorCode)) {
      for (const waitMs of SAVED_REPLY_BACKOFF_MS) {
        await delayMs(waitMs);
        response = await post(bodyWithoutReply);
        if (response.ok) {
          logSent();
          return;
        }
        errBody = await response.text();
        status = response.status;
        errorCode = parseGraphErrorCode(errBody);
      }
    }

    logFailed(status, errBody);
  } catch (err) {
    logFailed(null, "", String(err));
  }
}

export async function lookupInstagramUsername(
  senderId: string,
  accessToken: string,
  graphBaseUrl?: string,
): Promise<string | null> {
  const base = (graphBaseUrl ?? DEFAULT_INSTAGRAM_GRAPH_BASE_URL).replace(
    /\/$/,
    "",
  );
  const url = `${base}/${encodeURIComponent(senderId)}?fields=username`;
  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) {
    console.error(
      JSON.stringify({
        level: "error",
        msg: "instagram_username_lookup_failed",
        sender_id: senderId,
        status: response.status,
      }),
    );
    return null;
  }
  const data = (await response.json()) as { username?: string };
  return data.username ?? null;
}