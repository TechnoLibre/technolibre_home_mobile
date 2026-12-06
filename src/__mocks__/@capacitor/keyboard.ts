/**
 * Mock of @capacitor/keyboard.
 *
 * addListener keeps each listener until its handle is removed. Tests fire
 * an event with __emitKeyboard(), which calls the listeners of that event,
 * count the live ones with __keyboardListeners(), and drop them all with
 * __resetKeyboard().
 */
type Info = { keyboardHeight: number };
type Listener = (info?: Info) => void;

const listeners = new Map<string, Set<Listener>>();

export const Keyboard = {
  addListener: async (event: string, cb: Listener) => {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    set.add(cb);
    return { remove: async () => { listeners.get(event)?.delete(cb); } };
  },
};

export function __emitKeyboard(event: string, info?: Info): void {
  for (const cb of [...(listeners.get(event) ?? [])]) cb(info);
}

export function __keyboardListeners(): number {
  return [...listeners.values()].reduce((n, set) => n + set.size, 0);
}

export function __resetKeyboard(): void {
  listeners.clear();
}
