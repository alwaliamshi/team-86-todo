import { randomUUID } from "node:crypto";
import {
  FieldValue,
  getFirestore,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";

const PAGE_SIZE = 200;
const LEASE_DURATION_MS = 2 * 60 * 1000;

type DeletionErrorCode = "permission-denied" | "failed-precondition" | "aborted";

export class ListDeletionError extends Error {
  constructor(
    readonly code: DeletionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ListDeletionError";
  }
}

export type ListDeletionResult =
  | { status: "deleted" }
  | { status: "already-absent" }
  | { status: "in-progress" };

export interface DeleteListOptions {
  afterPage?: (pageCount: number) => Promise<void>;
  pageSize?: number;
  leaseDurationMs?: number;
}

interface Claim {
  status: "claimed" | "already-absent" | "in-progress";
  token?: string;
}

function assertIdentifiers(uid: string, listId: string): void {
  if (!uid || !listId || listId.includes("/")) {
    throw new ListDeletionError("failed-precondition", "Invalid deletion identifiers.");
  }
}

async function claimDeletion(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
  leaseDurationMs: number,
): Promise<Claim> {
  const listRef = db.collection("lists").doc(listId);
  const lockRef = db.collection("listDeletionLocks").doc(listId);

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
    ]);

    if (!listSnapshot.exists) {
      const orphanTasks = await transaction.get(
        db.collection("tasks").where("listId", "==", listId).limit(1),
      );
      if (!orphanTasks.empty) {
        throw new ListDeletionError(
          "failed-precondition",
          "The list record is missing while associated tasks remain. No task or list data was deleted.",
        );
      }
      return { status: "already-absent" };
    }

    const list = listSnapshot.data();
    if (list?.ownerId !== uid) {
      throw new ListDeletionError("permission-denied", "You cannot delete this list.");
    }

    if (list.state !== "active" && list.state !== "deleting") {
      throw new ListDeletionError(
        "failed-precondition",
        "The list has an unsupported state and cannot be deleted.",
      );
    }

    if (lockSnapshot.exists) {
      const lock = lockSnapshot.data();
      if (lock?.ownerId !== uid || lock?.listId !== listId) {
        throw new ListDeletionError(
          "failed-precondition",
          "Deletion coordination data is inconsistent.",
        );
      }

      const leaseUntil = lock.leaseUntil;
      if (!(leaseUntil instanceof Timestamp)) {
        throw new ListDeletionError(
          "failed-precondition",
          "The deletion lease is invalid and requires intervention.",
        );
      }

      if (leaseUntil.toMillis() > Date.now()) {
        return { status: "in-progress" };
      }
    }

    const now = Date.now();
    transaction.set(lockRef, {
      listId,
      ownerId: uid,
      leaseToken: token,
      leaseUntil: Timestamp.fromMillis(now + leaseDurationMs),
      updatedAt: FieldValue.serverTimestamp(),
      ...(lockSnapshot.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    });

    if (list.state === "active") {
      transaction.update(listRef, {
        state: "deleting",
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    return { status: "claimed", token };
  });
}

async function renewLease(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
  leaseDurationMs: number,
): Promise<"renewed" | "already-absent"> {
  const listRef = db.collection("lists").doc(listId);
  const lockRef = db.collection("listDeletionLocks").doc(listId);

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
    ]);

    if (!listSnapshot.exists) {
      return "already-absent";
    }

    const list = listSnapshot.data();
    const lock = lockSnapshot.data();
    if (
      list?.ownerId !== uid ||
      list.state !== "deleting" ||
      lock?.ownerId !== uid ||
      lock?.listId !== listId ||
      lock?.leaseToken !== token
    ) {
      throw new ListDeletionError(
        "aborted",
        "Another deletion attempt owns this list. Retry shortly.",
      );
    }

    transaction.update(lockRef, {
      leaseUntil: Timestamp.fromMillis(Date.now() + leaseDurationMs),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return "renewed";
  });
}

async function releaseLease(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<void> {
  const lockRef = db.collection("listDeletionLocks").doc(listId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(lockRef);
    const lock = snapshot.data();
    if (snapshot.exists && lock?.ownerId === uid && lock?.leaseToken === token) {
      transaction.delete(lockRef);
    }
  });
}

async function finishDeletion(
  db: Firestore,
  uid: string,
  listId: string,
  token: string,
): Promise<"deleted" | "already-absent"> {
  const listRef = db.collection("lists").doc(listId);
  const lockRef = db.collection("listDeletionLocks").doc(listId);
  const remainingTasksQuery = db
    .collection("tasks")
    .where("listId", "==", listId)
    .limit(1);

  return db.runTransaction(async (transaction) => {
    const [listSnapshot, lockSnapshot, remainingTasks] = await Promise.all([
      transaction.get(listRef),
      transaction.get(lockRef),
      transaction.get(remainingTasksQuery),
    ]);

    if (!listSnapshot.exists) {
      if (lockSnapshot.get("leaseToken") === token) {
        transaction.delete(lockRef);
      }
      return "already-absent";
    }

    const list = listSnapshot.data();
    const lock = lockSnapshot.data();
    if (list?.ownerId !== uid || list.state !== "deleting") {
      throw new ListDeletionError(
        "failed-precondition",
        "The list changed during deletion and was not removed.",
      );
    }
    if (lock?.ownerId !== uid || lock?.leaseToken !== token) {
      throw new ListDeletionError(
        "aborted",
        "Another deletion attempt owns this list. Retry shortly.",
      );
    }
    if (!remainingTasks.empty) {
      const task = remainingTasks.docs[0].data();
      if (task.ownerId !== uid || task.listId !== listId) {
        throw new ListDeletionError(
          "failed-precondition",
          "Cleanup paused because a task has inconsistent ownership data.",
        );
      }
      throw new ListDeletionError(
        "aborted",
        "A task was added during cleanup. Retry to remove it safely.",
      );
    }

    transaction.delete(listRef);
    transaction.delete(lockRef);
    return "deleted";
  });
}

export async function deleteOwnedList(
  uid: string,
  listId: string,
  options: DeleteListOptions = {},
): Promise<ListDeletionResult> {
  assertIdentifiers(uid, listId);

  const db = getFirestore();
  const token = randomUUID();
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const leaseDurationMs = options.leaseDurationMs ?? LEASE_DURATION_MS;
  const claim = await claimDeletion(db, uid, listId, token, leaseDurationMs);

  if (claim.status !== "claimed") {
    return { status: claim.status };
  }

  let pageCount = 0;
  try {
    while (true) {
      const leaseStatus = await renewLease(db, uid, listId, token, leaseDurationMs);
      if (leaseStatus === "already-absent") {
        return { status: "already-absent" };
      }

      const taskPage = await db
        .collection("tasks")
        .where("listId", "==", listId)
        .limit(pageSize)
        .get();

      if (taskPage.empty) {
        break;
      }

      for (const taskDocument of taskPage.docs) {
        const task = taskDocument.data();
        if (task.ownerId !== uid || task.listId !== listId) {
          throw new ListDeletionError(
            "failed-precondition",
            "Cleanup paused because a task has inconsistent ownership data.",
          );
        }
      }

      const batch = db.batch();
      for (const taskDocument of taskPage.docs) {
        batch.delete(taskDocument.ref);
      }
      await batch.commit();

      pageCount += 1;
      await options.afterPage?.(pageCount);
    }

    const finalLeaseStatus = await renewLease(
      db,
      uid,
      listId,
      token,
      leaseDurationMs,
    );
    if (finalLeaseStatus === "already-absent") {
      return { status: "already-absent" };
    }

    const status = await finishDeletion(db, uid, listId, token);
    return { status };
  } catch (error) {
    try {
      await releaseLease(db, uid, listId, token);
    } catch (releaseError) {
      throw new Error(
        "List cleanup failed and its coordination lease could not be released; it will expire and can then be retried.",
        { cause: releaseError },
      );
    }
    throw error;
  }
}
