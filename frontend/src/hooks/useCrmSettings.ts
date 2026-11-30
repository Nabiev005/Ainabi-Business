import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "./useAuth";
import { sessionCan } from "./usePermissions";
import * as crmService from "../services/crm.service";
import type { CrmSettings, TagColor, TemplateKey } from "../services/crm.service";

/** One request per page load, shared by every CRM screen; refreshed after a save. */
let cache: Promise<CrmSettings> | null = null;
const listeners = new Set<(s: CrmSettings) => void>();

export function setCrmSettingsCache(settings: CrmSettings) {
  cache = Promise.resolve(settings);
  listeners.forEach((l) => l(settings));
}

/** The shop's CRM setup, plus what the signed-in person may do with it. */
export function useCrmSettings() {
  const { session } = useAuth();
  const [settings, setSettings] = useState<CrmSettings | null>(null);

  useEffect(() => {
    let alive = true;
    if (!cache) cache = crmService.getSettings().catch((error) => {
      cache = null;
      throw error;
    });
    cache.then((s) => alive && setSettings(s)).catch(() => undefined);
    const listen = (s: CrmSettings) => alive && setSettings(s);
    listeners.add(listen);
    return () => {
      alive = false;
      listeners.delete(listen);
    };
  }, []);

  const isAdmin = sessionCan(session, "crm.settings");
  const canManage = sessionCan(session, "customers.manage");
  /** Owner / manager may do anything; sellers what the owner allowed. */
  const may = useCallback(
    (action: keyof CrmSettings["sellers"]) => canManage && (isAdmin || !settings || settings.sellers[action]),
    [canManage, isAdmin, settings],
  );
  const tagColor = useCallback(
    (tag: string): TagColor => settings?.tags.find((x) => x.name.toLowerCase() === tag.toLowerCase())?.color ?? "blue",
    [settings],
  );
  return { settings, isAdmin, may, tagColor };
}

/** The built-in text of a template, with {name} / {shop} / {product} / {tag} placeholders. */
export function useDefaultTemplate() {
  const { t } = useTranslation();
  return useCallback(
    (key: TemplateKey) =>
      key === "leadArrived"
        ? t("crm.leads.arrivedMessage", { name: "{name}", shop: "{shop}", what: "{product}" })
        : t(`crm.templates.${key}`, { shop: "{shop}", tag: "{tag}" }),
    [t],
  );
}

/** The shop's own text if it wrote one, else the built-in one. */
export function useTemplate() {
  const { settings } = useCrmSettings();
  const fallback = useDefaultTemplate();
  return useCallback((key: TemplateKey) => settings?.templates[key]?.trim() || fallback(key), [settings, fallback]);
}

/** Puts the values into a template; the customer's first name for {name}. */
export function fillTemplate(text: string, vars: { name?: string; shop?: string; product?: string; tag?: string | null }) {
  const first = (vars.name ?? "").split(" ")[0] || vars.name || "";
  return text
    .replace(/\{name\}/g, first)
    .replace(/\{shop\}/g, vars.shop ?? "")
    .replace(/\{product\}/g, vars.product ?? "")
    .replace(/\{tag\}/g, vars.tag ?? "");
}
