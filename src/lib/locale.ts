import { useSyncExternalStore } from "react";
import { VIEW_TITLES } from "./constants";
import type { ViewKey } from "./types";

export type UiLocale = "zh-CN" | "en";
const storageKey = "wb_ui_locale";
const localeChanged = "hourchord-ui-locale-changed";

function readLocale(): UiLocale {
  try { return localStorage.getItem(storageKey) === "en" ? "en" : "zh-CN"; }
  catch { return "zh-CN"; }
}

function subscribeLocale(listener: () => void) {
  const sync = (event: StorageEvent) => { if (event.key === storageKey || event.key === null) listener(); };
  window.addEventListener(localeChanged, listener);
  window.addEventListener("storage", sync);
  return () => { window.removeEventListener(localeChanged, listener); window.removeEventListener("storage", sync); };
}

export function setUiLocale(locale: UiLocale) {
  localStorage.setItem(storageKey, locale);
  window.dispatchEvent(new Event(localeChanged));
}

export const translations = (locale: UiLocale) => (zh: string, en: string) => locale === "en" ? en : zh;

export function useLocale() {
  const locale = useSyncExternalStore(subscribeLocale, readLocale, (): UiLocale => "zh-CN");
  return { locale, t: translations(locale) };
}

const titlesEn: Record<ViewKey, string> = {
  today: "Today", schedule: "Calendar", timeline: "Timeline", todo: "Tasks", finance: "Finances",
  journal: "Journal", plan: "Task Center", review: "Review", agent: "Agent", usage: "Usage Center", settings: "Settings",
};

export function viewTitle(view: ViewKey, locale: UiLocale) {
  return locale === "en" ? titlesEn[view] : VIEW_TITLES[view];
}
