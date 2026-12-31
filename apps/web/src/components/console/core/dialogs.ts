import { createStore } from "./store";
import type { ChooseOptions, ConfirmOptions, KeyboardOptions } from "./context";

/**
 * Promise-based dialogs. They live in a module store, not in the shell, so
 * the gates (sign-in, server address) can use the on-screen keyboard before
 * the shell exists.
 */
export type DialogEntry =
  | { id: number; kind: "confirm"; options: ConfirmOptions; resolve: (value: boolean) => void }
  | { id: number; kind: "choose"; options: ChooseOptions<unknown>; resolve: (value: unknown) => void }
  | { id: number; kind: "keyboard"; options: KeyboardOptions; resolve: (value: string | null) => void };

export const dialogStore = createStore<readonly DialogEntry[]>([]);
let nextId = 1;

function open<T>(build: (id: number, resolve: (value: T) => void) => DialogEntry): Promise<T> {
  return new Promise<T>((resolve) => {
    const id = nextId++;
    const settle = (value: T) => {
      dialogStore.set((current) => current.filter((entry) => entry.id !== id));
      resolve(value);
    };
    dialogStore.set((current) => [...current, build(id, settle)]);
  });
}

export const dialogs = {
  confirm: (options: ConfirmOptions) =>
    open<boolean>((id, resolve) => ({ id, kind: "confirm", options, resolve })),
  choose: <T>(options: ChooseOptions<T>) =>
    open<T | null>((id, resolve) => ({
      id,
      kind: "choose",
      options: options as ChooseOptions<unknown>,
      resolve: resolve as (value: unknown) => void,
    })),
  keyboard: (options: KeyboardOptions) =>
    open<string | null>((id, resolve) => ({ id, kind: "keyboard", options, resolve })),
  /** Close everything (a navigation, a sign-out). Pending promises resolve as cancelled. */
  closeAll: () => {
    for (const entry of dialogStore.get()) {
      if (entry.kind === "confirm") entry.resolve(false);
      else entry.resolve(null as never);
    }
  },
};
