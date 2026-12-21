import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { setTerminalUi, useTerminalUi } from "@/lib/terminal/terminalUi";
import { terminalSupported } from "@/lib/terminal/terminalApi";
import { useLibrary } from "@/app/context/LibraryContext";
import { useFolders } from "@/app/context/FoldersContext";
import { Tooltip } from "@/app/components/Tooltip";
import { RefreshIcon } from "./icons";
import "./Footer.css";
import { ExtensionArea } from "@/app/extensions/ExtensionUi";

export function Footer() {
  const { rescan, scanning } = useLibrary();
  const { folders } = useFolders();
  const [spinning, setSpinning] = useState(false);
  const terminal = useTerminalUi();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onPlayground = pathname.startsWith("/playground");
  // Desktop only: the terminal lives on the Playground; from elsewhere this button takes you there and opens it.
  const toggleTerminal = () => {
    if (terminal.open && onPlayground) { setTerminalUi({ open: false }); return; }
    setTerminalUi({ open: true });
    if (!onPlayground) navigate("/playground");
  };

  const onReload = async () => {
    setSpinning(true);
    await rescan();
    setSpinning(false);
  };

  return (
    <footer className="app-footer">
      <span className="app-footer__copyright">© 2026 BlackBlazent (BlackMusic) {new Date().getFullYear()}</span>

      <span className="app-footer__status">
        <span className="app-footer__dot" data-ok={folders.length > 0} />
        {folders.length === 0 ? "No folders watched" : `${folders.length} folder${folders.length === 1 ? "" : "s"} watched`}
      </span>

      {/* 3.1.0 (Part VIII): extension footer text, for the page being viewed. */}
      <ExtensionArea area="footer" page={pathname === "/" ? "home" : pathname.split("/")[1] || "home"} />

      {terminalSupported() && (
        <button type="button" className="app-footer__terminal" data-active={terminal.open} onClick={toggleTerminal} aria-pressed={terminal.open} title="Toggle the terminal (Playground)">
          Terminal: {terminal.sessions} session{terminal.sessions === 1 ? "" : "s"}
        </button>
      )}

      <div className="app-footer__actions">
        <Tooltip label="Reload library" side="top">
          <button
            type="button"
            className="app-footer__reload"
            data-spinning={spinning || scanning}
            onClick={onReload}
            aria-label="Reload"
          >
            <RefreshIcon />
          </button>
        </Tooltip>
        <a
          className="app-footer__feedback"
          href="mailto:blackblazent.customer.service@gmail.com?subject=BlackMusic%20feedback"
        >
          Give feedback
        </a>
      </div>
    </footer>
  );
}
