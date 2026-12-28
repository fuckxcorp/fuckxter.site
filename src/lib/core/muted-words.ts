import { listMutedWords } from "../accounts/auth";
import type { Post } from "./types";

const STORAGE_KEY = "fk-muted-words-v1";
let cachedWords: string[] | null = null;
let syncInFlight: Promise<string[]> | null = null;

function readLocal(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((w): w is string => typeof w === "string" && Boolean(w))
      : [];
  } catch {
    return [];
  }
}

export function setLocalMutedWords(words: string[]): void {
  cachedWords = words.map((w) => w.toLowerCase());
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cachedWords));
  } catch {}
}

export function getLocalMutedWords(): string[] {
  if (cachedWords === null) cachedWords = readLocal();
  return cachedWords;
}

export function hydrateMutedWords(force = false): Promise<string[]> {
  if (!force && syncInFlight) return syncInFlight;
  syncInFlight = listMutedWords()
    .then((items) => {
      const words = items.map((item) => item.word.toLowerCase());
      setLocalMutedWords(words);
      return words;
    })
    .catch(() => getLocalMutedWords());
  return syncInFlight;
}

export function isPostMuted(post: Post): boolean {
  if (post.viewer?.isAuthor) return false;
  const words = getLocalMutedWords();
  if (!words.length) return false;
  const haystack =
    `${post.text} ${post.contentWarning ?? ""} ${post.source?.text ?? ""}`.toLowerCase();
  return words.some((word) => word && haystack.includes(word));
}
