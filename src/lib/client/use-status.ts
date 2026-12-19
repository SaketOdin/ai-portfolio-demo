"use client";

import { useSyncExternalStore } from "react";
import type { StatusResponse } from "../types";

type State = { kind: "loading" } | { kind: "ready"; status: StatusResponse } | { kind: "error" };

let state: State = { kind: "loading" };
let started = false;
const listeners = new Set<() => void>();
const LOADING: State = { kind: "loading" };

function load() {
  if (started) return;
  started = true;
  fetch("/api/status", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<StatusResponse>) : Promise.reject(new Error(String(r.status)))))
    .then((status) => {
      state = { kind: "ready", status };
    })
    .catch(() => {
      state = { kind: "error" };
    })
    .finally(() => listeners.forEach((l) => l()));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => {
    listeners.delete(listener);
  };
}

/** Backend mode (demo/live), fetched once per page load and shared by all components. */
export function useStatus(): State {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => LOADING,
  );
}
