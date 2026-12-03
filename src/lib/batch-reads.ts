import {
  collection,
  documentId,
  getDocs,
  query,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";

// Loads many docs by id with one `in` query per 30 ids (Firestore's limit),
// the queries in parallel — instead of one getDoc per list item. Reads cost
// the same; far fewer round trips. Mirrors the app's BatchReads
// (giggre_app/lib/core/services/batch_reads.dart).
export const MAX_IDS_PER_QUERY = 30;

export function chunk<T>(items: T[], size = MAX_IDS_PER_QUERY): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Existing docs of `collectionName` for `ids`, keyed by id. */
export async function docsById(
  collectionName: string,
  ids: Iterable<string>
): Promise<Map<string, QueryDocumentSnapshot<DocumentData>>> {
  const unique = Array.from(new Set(Array.from(ids).filter(Boolean)));
  const out = new Map<string, QueryDocumentSnapshot<DocumentData>>();
  if (unique.length === 0) return out;
  const snaps = await Promise.all(
    chunk(unique).map((c) => getDocs(query(collection(db, collectionName), where(documentId(), "in", c))))
  );
  for (const s of snaps) for (const d of s.docs) out.set(d.id, d);
  return out;
}

/** Same, in the order of `ids` (missing ones left out). */
export async function docsInOrder(collectionName: string, ids: string[]) {
  const map = await docsById(collectionName, ids);
  return ids.flatMap((id) => {
    const d = map.get(id);
    return d ? [d] : [];
  });
}
