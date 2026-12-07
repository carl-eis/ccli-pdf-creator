// Light/dark theme: follows the system until the user picks one, which is
// then remembered.
import { useCallback, useEffect, useState } from "react";
import { saveSetting, type Theme } from "./settings";

const query = "(prefers-color-scheme: dark)";

function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.(query)?.matches
    ? "dark"
    : "light";
}

export function useTheme() {
  const [chosen, setChosen] = useState<Theme | null>(null);
  const [system, setSystem] = useState<Theme>(systemTheme);

  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setSystem(mq.matches ? "dark" : "light");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const theme = chosen ?? system;
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggle = useCallback(() => {
    const next: Theme = theme === "light" ? "dark" : "light";
    setChosen(next);
    void saveSetting("theme", next);
  }, [theme]);

  /** Apply the stored choice once settings have loaded. */
  const restore = useCallback((t: Theme | null) => {
    setChosen((cur) => cur ?? t);
  }, []);

  return { theme, toggle, restore };
}
