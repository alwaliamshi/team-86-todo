import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { deleteOwnedList, ListDeletionError } from "./deleteList.js";

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const deleteList = onCall(
  { region: "us-central1", maxInstances: 5, timeoutSeconds: 540 },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError("unauthenticated", "Sign in before deleting a list.");
    }

    if (
      !isRecord(request.data) ||
      typeof request.data.listId !== "string" ||
      request.data.listId.trim() !== request.data.listId ||
      request.data.listId.length === 0 ||
      request.data.listId.length > 1500 ||
      request.data.listId.includes("/") ||
      Object.keys(request.data).some((key) => key !== "listId")
    ) {
      throw new HttpsError("invalid-argument", "A valid list ID is required.");
    }

    const profileSnapshot = await db.collection("users").doc(uid).get();
    if (
      !profileSnapshot.exists ||
      profileSnapshot.get("uid") !== uid ||
      profileSnapshot.get("status") !== "active"
    ) {
      throw new HttpsError("permission-denied", "An active user profile is required.");
    }

    try {
      return await deleteOwnedList(uid, request.data.listId);
    } catch (error) {
      if (error instanceof ListDeletionError) {
        throw new HttpsError(error.code, error.message);
      }

      logger.error("List deletion failed.", {
        uid,
        listId: request.data.listId,
        error,
      });
      throw new HttpsError(
        "internal",
        "List cleanup did not finish. The list is safe to retry.",
      );
    }
  },
);
