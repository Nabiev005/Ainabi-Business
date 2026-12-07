import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HeartHandshake, X } from "lucide-react";
import { useDebouncedValue } from "../hooks/useDebouncedValue";
import * as customerService from "../services/customer.service";
import type { Customer } from "../types";

/**
 * "Ким сунуштады?" — picks the customer who recommended this one, by name
 * or phone. Optional: most customers came on their own.
 */
export function ReferrerPicker({
  value,
  onChange,
  excludeId,
}: {
  value: { id: string; name: string } | null;
  onChange: (next: { id: string; name: string } | null) => void;
  excludeId?: string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 250);
  const [results, setResults] = useState<Customer[]>([]);

  useEffect(() => {
    if (!debounced.trim()) {
      setResults([]);
      return;
    }
    let alive = true;
    customerService
      .listCustomers(debounced.trim())
      .then((list) => alive && setResults(list.filter((c) => c.id !== excludeId).slice(0, 6)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [debounced, excludeId]);

  return (
    <div className="field referrer-picker">
      <span className="field-label row gap-1">
        <HeartHandshake size={14} /> {t("referral.whoBrought")}
      </span>
      {value ? (
        <div className="referrer-chosen">
          <span className="spacer">{value.name}</span>
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => onChange(null)} aria-label={t("common.delete")}>
            <X size={14} />
          </button>
        </div>
      ) : (
        <>
          <input className="input" value={query} placeholder={t("referral.searchPlaceholder")} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          {results.length > 0 && (
            <ul className="referrer-results">
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ id: c.id, name: c.name });
                      setQuery("");
                    }}
                  >
                    <span>{c.name}</span>
                    {c.phone && <small>{c.phone}</small>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <span className="field-hint">{t("referral.hint")}</span>
    </div>
  );
}
