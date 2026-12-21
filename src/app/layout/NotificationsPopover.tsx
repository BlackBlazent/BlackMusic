import { useServices } from "@/app/context/ServicesContext";
import { useRef, useState } from "react";
import { useNotifications } from "@/app/context/NotificationsContext";
import { useClickOutside } from "@/lib/useClickOutside";
import { BellIcon } from "./icons";
import { ChangelogModal } from "@/app/components/ChangelogModal";
import "./NotificationsPopover.css";

function timeAgo(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function NotificationsPopover() {
  const { connectedIds, forceConnect } = useServices();
  const [open, setOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { notifications, unreadCount, markAllRead } = useNotifications();
  useClickOutside(ref, () => setOpen(false), open);

  return (
    <div className="notifications-popover" ref={ref}>
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => {
          setOpen((v) => !v);
          if (!open) markAllRead();
        }}
      >
        <BellIcon />
        {unreadCount > 0 && <span className="notifications-popover__badge">{unreadCount}</span>}
      </button>

      {open && (
        <div className="notifications-popover__panel" role="menu">
          <h2>Notifications</h2>
          {notifications.length === 0 ? (
            <p className="notifications-popover__empty">Nothing yet.</p>
          ) : (
            <div className="notifications-popover__list">
              {[...notifications].reverse().map((n) => (
                <div
                  key={n.id}
                  className="notifications-popover__item"
                  data-actionable={n.action === "changelog"}
                  role={n.action === "changelog" ? "button" : undefined}
                  tabIndex={n.action === "changelog" ? 0 : undefined}
                  onClick={() => {
                    if (n.action === "changelog") {
                      setChangelogOpen(true);
                      setOpen(false);
                    }
                  }}
                >
                  <span className="notifications-popover__item-title">{n.title}</span>
                  {n.body && <span className="notifications-popover__item-body">{n.body}</span>}
                  {typeof n.action === "object" && n.action.kind === "force-service" && !connectedIds.has(n.action.serviceId) && (
                    <button type="button" className="notifications-popover__action" onClick={(e) => { e.stopPropagation(); forceConnect((n.action as { serviceId: string }).serviceId); setOpen(false); }}>
                      Force access — continue without a key
                    </button>
                  )}
                  <span className="notifications-popover__item-time">{timeAgo(n.createdAt)}{n.action === "changelog" ? " · View changes" : ""}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {changelogOpen && <ChangelogModal onClose={() => setChangelogOpen(false)} />}
    </div>
  );
}
