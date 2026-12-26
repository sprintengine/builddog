// The phone's keychain, held in memory and filled by the walk: `__screens.keychain`
// is what a phone in that state would have stored (run.mjs).
const held = new Map(Object.entries(globalThis.__screens?.keychain ?? {}));

export const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 0;
export const isAvailableAsync = async () => true;
export const getItemAsync = async (key) => held.get(key) ?? null;
export const setItemAsync = async (key, value) => void held.set(key, value);
export const deleteItemAsync = async (key) => void held.delete(key);
