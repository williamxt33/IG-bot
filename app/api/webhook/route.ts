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

// ---- GET: webhook verification handshake ----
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

// ---- POST: incoming comment events ----
export async function POST(req: NextRequest) {
  const body = await req.json();

  try {
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field !== "comments") continue;

        const v = change.value;
        const commentId: string | undefined = v?.id;
        const commentText: string = v?.text ?? "";
        const commenterId: string | undefined = v?.from?.id;
        const mediaId: string | undefined = v?.media?.id;
        const parentId: string | undefined = v?.parent_id;

        if (!commentId || !commentText || !mediaId) continue;

        if (commenterId && commenterId === IG_USER_ID) continue;

        if (parentId) continue;

        const rule = VIDEOS[mediaId];
        if (!rule) continue; 

        const matched = rule.keywords.some((kw) =>
          commentText.toLowerCase().includes(kw.toLowerCase()),
        );
        if (!matched) continue;

        await replyToComment(commentId, randomPublicReply());
        await sendPrivateReply(commentId, rule.dm);
      }
    }
  } catch (err) {
    console.error("Webhook processing error:", err);
  }

  return new NextResponse("EVENT_RECEIVED", { status: 200 });
}

// ---- Graph API helpers ----

async function replyToComment(commentId: string, message: string) {
  const res = await fetch(`${GRAPH_API_BASE}/${commentId}/replies`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${IG_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) console.error("Reply failed:", await res.text());
}

async function sendPrivateReply(commentId: string, message: string) {
  // Instagram Login flow: DM goes through /<IG_ID>/messages,
  // with the comment id as the recipient (opens a private reply thread)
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
  if (!res.ok) console.error("DM failed:", await res.text());
}
