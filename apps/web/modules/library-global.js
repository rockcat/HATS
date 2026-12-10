// library-global.js — load a browser library the runner serves, once.
//
// Word, Excel and chart support are not needed until a file or message calls
// for them, so their scripts are fetched from the runner's /nm/ the first time.

const loading = new Map();

/** Load a script the runner serves once, and give back the global it sets. */
export function libraryGlobal(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  if (!loading.has(src)) {
    loading.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => window[global] ? resolve(window[global]) : reject(new Error(`${global} did not load`));
      s.onerror = () => { loading.delete(src); reject(new Error(`Could not load ${src}`)); };
      document.head.appendChild(s);
    }));
  }
  return loading.get(src);
}
