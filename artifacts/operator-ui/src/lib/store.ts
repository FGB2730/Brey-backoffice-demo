import { useEffect, useState } from "react";

const KEY = "brey.productId";

export function useSelectedProductId(): [string | null, (id: string | null) => void] {
  const [id, setId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(KEY);
  });
  useEffect(() => {
    const handler = (e: StorageEvent): void => {
      if (e.key === KEY) setId(e.newValue);
    };
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);
  const set = (v: string | null): void => {
    if (v == null) window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, v);
    setId(v);
    window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: v }));
  };
  return [id, set];
}
