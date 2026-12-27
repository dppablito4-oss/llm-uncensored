import { supabase } from "../lib/supabase";
import type { Message } from "../types";
export const messagePageSize = 50;
export async function messagePage(conversation: string, before?: number) {
  let request = supabase
    .from("messages")
    .select("*")
    .eq("conversation_id", conversation)
    .order("seq", { ascending: false })
    .limit(messagePageSize);
  if (before !== undefined) request = request.lt("seq", before);
  const { data, error } = await request;
  if (error) throw error;
  return data as Message[];
}
export async function allMessages(conversation: string) {
  const rows: Message[] = [];
  let before: number | undefined;
  for (;;) {
    const page = await messagePage(conversation, before);
    rows.push(...page);
    if (page.length < messagePageSize) return rows.reverse();
    before = page.at(-1)!.seq;
  }
}

export async function getMessageImage(messageId: string) {
  const { data, error } = await supabase
    .from("message_images")
    .select("data_url")
    .eq("message_id", messageId)
    .single();
  if (error) throw error;
  return data.data_url as string;
}

export async function includeMessageImages(messages: Message[]) {
  const exported: (Message & { image?: string })[] = [];
  for (const message of messages) {
    exported.push(
      message.has_image
        ? { ...message, image: await getMessageImage(message.id) }
        : message,
    );
  }
  return exported;
}
