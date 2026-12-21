import { NavLink, useLocation } from "react-router-dom";
import { ServicesMenu } from "./ServicesMenu";
import { FolderIcon, HomeIcon, LibraryIcon, LocalIcon, OnlineIcon, PlaygroundIcon, SettingsIcon } from "./icons";
import "./MobileDock.css";

const RAIL = [
  { to: "/", label: "Home", icon: HomeIcon, end: true },
  { to: "/playground", label: "Playing", icon: PlaygroundIcon },
  { to: "/local", label: "Local", icon: LocalIcon },
  { to: "/online", label: "Online", icon: OnlineIcon },
  { to: "/library", label: "Library", icon: LibraryIcon },
  { to: "/folder", label: "Folders", icon: FolderIcon },
];

/**
 * 3.1.0 (Part VII) — the mobile Dock's left rail: Third-party Services (the logo menu) on top, then the page destinations, then Settings
 * below a divider. It is mobile-specific — it does not copy the desktop dock. It sits over the content edge (the content reserves its width,
 * so fading it in and out never shifts the layout).
 */
export function MobileDockRail({ fadeBind }: { fadeBind: Record<string, unknown> }) {
  const { pathname } = useLocation();
  return (
    <nav className="mobile-dock__rail" aria-label="Pages and services" {...fadeBind}>
      <div className="mobile-dock__services"><ServicesMenu /></div>
      {RAIL.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} className={`mobile-dock__rail-item${(end ? pathname === to : pathname.startsWith(to)) ? " is-active" : ""}`}>
          <Icon />
          <span>{label}</span>
        </NavLink>
      ))}
      <hr className="mobile-dock__rail-divider" />
      <NavLink to="/settings" className={`mobile-dock__rail-item${pathname.startsWith("/settings") ? " is-active" : ""}`}>
        <SettingsIcon />
        <span>Settings</span>
      </NavLink>
    </nav>
  );
}
