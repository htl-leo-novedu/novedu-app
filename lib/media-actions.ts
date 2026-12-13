"use server";

import { MAX_PAGE_SIZE } from "@/lib/db/paging";
import { retryMedia } from "@/lib/media-generation";
import { deleteMedia, loadMedia } from "@/lib/media-store";
import { getSession } from "@/lib/session";

function valid(id: unknown): id is string {
  return typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);
}

export async function fetchMediaAudio(id: string) {
  const owner = (await getSession())?.user.id;
  return owner && valid(id) ? loadMedia(owner, id) : null;
}

export async function retryMediaAction(id: string) {
  const owner = (await getSession())?.user.id;
  if (!owner || !valid(id)) return { ok: false, message: "Recording unavailable." };
  return retryMedia(owner, id);
}

export async function deleteSelectedMedia(ids: string[]) {
  const owner = (await getSession())?.user.id;
  if (
    owner &&
    Array.isArray(ids) &&
    ids.length &&
    ids.length <= MAX_PAGE_SIZE &&
    ids.every(valid)
  ) {
    const count = await deleteMedia(owner, ids);
    if (count) return { ok: true };
  }
  return { ok: false, message: "Could not delete the selected recordings." };
}
