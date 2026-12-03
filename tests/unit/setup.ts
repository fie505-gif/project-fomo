import 'fake-indexeddb/auto';

const memoryStorage = new Map<string, string>();

if (typeof globalThis.localStorage === 'undefined') {
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => (memoryStorage.has(key) ? memoryStorage.get(key)! : null),
      setItem: (key: string, val: string) => {
        memoryStorage.set(key, String(val));
      },
      removeItem: (key: string) => {
        memoryStorage.delete(key);
      },
      clear: () => {
        memoryStorage.clear();
      },
    },
    configurable: true,
  });
}

const atobFn = (b64: string) => Buffer.from(b64, 'base64').toString('binary');
const btoaFn = (bin: string) => Buffer.from(bin, 'binary').toString('base64');

if (typeof globalThis.window === 'undefined') {
  Object.defineProperty(globalThis, 'window', {
    value: {
      localStorage: globalThis.localStorage,
      dispatchEvent: () => true,
      atob: atobFn,
      btoa: btoaFn,
    },
    configurable: true,
  });
}

if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      onLine: true,
      userAgent: 'vitest-node',
    },
    configurable: true,
  });
} else if (globalThis.navigator.onLine === undefined) {
  Object.defineProperty(globalThis.navigator, 'onLine', {
    value: true,
    configurable: true,
  });
}
