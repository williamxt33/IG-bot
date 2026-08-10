import { NextRequest, NextResponse } from "next/server";
import config from "@/config/replies.json";

const IG_ACCESS_TOKEN = process.env.IG_ACCESS_TOKEN!;
const IG_VERIFY_TOKEN = process.env.IG_VERIFY_TOKEN!;
const IG_USER_ID = process.env.IG_USER_ID!;
const GRAPH_API_BASE = "https://graph.instagram.com/v23.0";

type VideoRule = { keywords: string[]; dm: string };
const VIDEOS: Record<string, VideoRule> = config.videos;
const PUBLIC_REPLIES: string[] = config.publicReplies;

function randomPublicReply(): string {
  return PUBLIC_REPLIES[Math.floor(Math.random() * PUBLIC_REPLIES.length)];
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === IG_VERIFY_TOKEN) {
    return new NextResponse(challenge, { status: 200 });
  }
  return new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const body = await req.json();

  // DEBUG: log the full raw payload so we can see exactly what Instagram sent
  console.log("RAW PAYLOAD:", JSON.stringify(body, null, 2));

  try {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        console.log("CHANGE FIELD:", change.field);
        if (change.field !== "comments") continue;

        const v = change.value;
        const commentId: string | undefined = v?.id;
        const commentText: string = v?.text ?? "";
        const commenterId: string | undefined = v?.from?.id;
        const mediaId: string | undefined = v?.media?.id;
        const parentId: string | undefined = v?.parent_id;

        console.log("PARSED:", {
          commentId,
          commentText,
          commenterId,
          mediaId,
          parentId,
          IG_USER_ID,
        });

        if (!commentId || !commentText || !mediaId) {
          console.log("SKIP: missing commentId/commentText/mediaId");
          continue;
        }

        if (commenterId && commenterId === IG_USER_ID) {
          console.log("SKIP: comment is from our own account");
          continue;
        }

        if (parentId) {
          console.log("SKIP: comment has parent_id (is a reply)");
          continue;
        }

        const rule = VIDEOS[mediaId];
        console.log("RULE LOOKUP for mediaId", mediaId, ":", rule);
        if (!rule) {
          console.log("SKIP: no rule configured for this mediaId");
          continue;
        }

        const matched = rule.keywords.some((kw) =>
          commentText.toLowerCase().includes(kw.toLowerCase()),
        );
        console.log(
          "KEYWORD MATCH:",
          matched,
          "keywords:",
          rule.keywords,
          "text:",
          commentText,
        );
        if (!matched) {
          console.log("SKIP: no keyword matched");
          continue;
        }

        console.log("MATCHED! Attempting reply + DM...");
        await replyToComment(commentId, randomPublicReply());
        await sendPrivateReply(commentId, rule.dm);
      }
    }
  } catch (err) {
    console.error("Webhook processing error:", err);
  }

  return new NextResponse("EVENT_RECEIVED", { status: 200 });
}

async function replyToComment(commentId: string, message: string) {
  const res = await fetch(`${GRAPH_API_BASE}/${commentId}/replies`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${IG_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ message }),
  });
  const text = await res.text();
  console.log("REPLY RESPONSE:", res.status, text);
}

async function sendPrivateReply(commentId: string, message: string) {
  const res = await fetch(`${GRAPH_API_BASE}/${IG_USER_ID}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${IG_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({
      recipient: { comment_id: commentId },
      message: { text: message },
    }),
  });
  const text = await res.text();
  console.log("DM RESPONSE:", res.status, text);
}
