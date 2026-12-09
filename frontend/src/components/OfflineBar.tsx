import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { Modal } from "./ui/Modal";
import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { formatDateTime, formatMoney } from "../utils/format";
import { dropQueuedSale, retryQueuedSale, syncQueue, useOnline, useQueue } from "../utils/offline";
import "./OfflineBar.css";

const SYNC_EVERY_MS = 30_000;

/**
 * Offline till, on every page: says when there is no internet and how many
 * sales wait on this device, sends them once the connection is back, and
 * lists the ones the server refused so a person can decide.
 */
export function OfflineBar() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const { showToast } = useToast();
  const online = useOnline();
  const businessId = session?.business.id;
  const queue = useQueue(businessId);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const waiting = queue.filter((s) => !s.error);
  const refused = queue.filter((s) => s.error);

  const sync = useCallback(async () => {
    if (!businessId) return;
    setBusy(true);
    try {
      const { sent, failed } = await syncQueue(businessId);
      if (sent > 0) showToast({ variant: "success", title: t("offline.sent", { count: sent }) });
      if (failed > 0) showToast({ variant: "error", title: t("offline.refused", { count: failed }) });
    } finally {
      setBusy(false);
    }
  }, [businessId, showToast, t]);

  useEffect(() => {
    if (!online || !businessId) return;
    // Keep the till's code here, so it opens even if the internet drops later.
    void import("../pages/Pos/Pos");
    if (waiting.length > 0) void sync();
    const timer = window.setInterval(() => {
      if (navigator.onLine) void sync();
    }, SYNC_EVERY_MS);
    return () => window.clearInterval(timer);
    // waiting.length: a new queued sale starts a round right away.
  }, [online, businessId, waiting.length, sync]);

  if (online && queue.length === 0) return null;

  return (
    <>
      <div className={`offline-bar ${online ? "is-online" : "is-offline"} ${refused.length ? "has-refused" : ""}`} role="status">
        {online ? <RefreshCw size={16} className={busy ? "spin" : ""} /> : <CloudOff size={16} />}
        <span className="spacer">
          {online ? t("offline.syncing", { count: waiting.length }) : t("offline.noInternet")}
          {!online && waiting.length > 0 && ` · ${t("offline.waiting", { count: waiting.length })}`}
        </span>
        {refused.length > 0 && (
          <button className="offline-bar-link" onClick={() => setOpen(true)}>
            <TriangleAlert size={14} /> {t("offline.refusedLink", { count: refused.length })}
          </button>
        )}
        {online && waiting.length > 0 && (
          <button className="offline-bar-link" disabled={busy} onClick={sync}>
            {t("offline.sendNow")}
          </button>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)}>
        <div className="stack gap-4">
          <div>
            <h2 className="card-title">{t("offline.refusedTitle")}</h2>
            <p className="card-subtitle">{t("offline.refusedHint")}</p>
          </div>
          <ul className="offline-refused">
            {refused.map((s) => (
              <li key={s.clientRef}>
                <div className="row gap-2">
                  <strong className="spacer mono-num">{formatMoney(s.total)}</strong>
                  <span className="text-muted">{formatDateTime(s.soldAt)}</span>
                </div>
                <small className="text-danger">{s.error}</small>
                <div className="row gap-2">
                  <button
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      retryQueuedSale(businessId!, s.clientRef);
                      void sync();
                    }}
                  >
                    {t("offline.retry")}
                  </button>
                  <button
                    className="btn btn-ghost btn-sm text-danger"
                    onClick={() => {
                      if (window.confirm(t("offline.dropConfirm"))) dropQueuedSale(businessId!, s.clientRef);
                    }}
                  >
                    {t("offline.drop")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Modal>
    </>
  );
}
