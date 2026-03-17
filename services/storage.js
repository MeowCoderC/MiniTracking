import { db } from "./firebase.js";
import { doc, getDoc, setDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

export async function saveGames(userId, games) {
  if (!userId) {
    localStorage.setItem("games", JSON.stringify(games));
    return;
  }
  
  try {
    const userDocRef = doc(db, "users", userId);
    await setDoc(userDocRef, { games }, { merge: true });
  } catch (error) {
    console.error("Error saving to Firestore:", error);
  }
}

export async function loadGames(userId) {
  if (!userId) {
    const data = localStorage.getItem("games");
    return data ? JSON.parse(data) : [];
  }

  try {
    const userDocRef = doc(db, "users", userId);
    const docSnap = await getDoc(userDocRef);
    
    if (docSnap.exists()) {
      return docSnap.data().games || [];
    }
  } catch (error) {
    console.error("Error loading from Firestore:", error);
  }
  return [];
}

/**
 * Subscribe to real-time game updates from Firestore.
 * Returns an unsubscribe function – call it to stop listening.
 */
export function subscribeGames(userId, callback) {
  const userDocRef = doc(db, "users", userId);
  return onSnapshot(
    userDocRef,
    (docSnap) => {
      callback(docSnap.exists() ? (docSnap.data().games || []) : []);
    },
    (error) => {
      console.error("Firestore snapshot error:", error);
    }
  );
}