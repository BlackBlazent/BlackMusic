import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { GlobalPlaybackBar } from "./GlobalPlaybackBar";
import { PlaygroundFooter } from "./PlaygroundFooter";
import { FloatingPlaygroundToggle } from "./FloatingPlaygroundToggle";
import { Footer } from "./Footer";
import { PipHost } from "@/app/components/PipHost"; // import { PipPlayer } from "@/app/components/PipPlayer";
import { RouteResume } from "./RouteResume";
import { Banner } from "./Banner";
import { DockHost } from "./DockHost";
import { ScreensaverHost } from "./Screensaver";
import { FileOpenHandler } from "./FileOpenHandler";
import { MobileNav } from "./MobileNav";
import { useBanner, useButtonMotion } from "@/lib/personalization";
import { useIsMobile } from "@/lib/useIsMobile";
import { useLanguage } from "@/lib/i18n";
import { useMediaSession } from "@/lib/mediaSession";
import { useEffect } from "react";
import { useSyncRunner } from "@/lib/sync/useSyncRunner";
import { GlobalErrorWatcher } from "@/app/components/ErrorScreens";
import { TvMode } from "@/app/components/TvMode";
import { UpdateWatcher } from "@/app/components/UpdateWatcher";
import "./AppShell.css";
import { useMobileDock } from "@/lib/personalization";
import { useInactivityFade } from "@/lib/useInactivityFade";
import { MobileDockRail } from "./MobileDock";

export function AppShell() {
  useSyncRunner(); // 3.0.0: optional background sync (only acts when the user turned it on and is signed in)
  const [banner] = useBanner();
  const [motion] = useButtonMotion();
  const mobile = useIsMobile();
  const [lang] = useLanguage();
  // 3.1.0 (spec 5.4 / 19.6): the Playground has its own full playback controls — the Global Playback bar is hidden there, on desktop and
  // mobile. It is only a view (the single <audio> engine lives in PlaybackProvider), so hiding/showing it never interrupts playback,
  // resets the track or creates a second player.
  const { pathname } = useLocation();
  // 3.1.0 (Part VII): mobile Dock Mode — only on phones, only when switched on in Settings; otherwise normal navigation is untouched.
  const [mobileDockSetting] = useMobileDock();
  const mobileDock = mobile && mobileDockSetting;
  const fade = useInactivityFade(mobileDock);
  const onPlayground = pathname === "/playground" || pathname.startsWith("/playground/");
  useMediaSession(); // lock-screen / notification-shade media controls
  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { document.documentElement.setAttribute("data-mobile", String(mobile)); }, [mobile]);
  return (
    <div className="app-shell" data-banner={banner.kind !== "none"} data-motion={motion} data-mobile={mobile} data-mobile-dock={mobileDock} data-dock-hidden={mobileDock && !fade.visible}>
      <TvMode />
      <GlobalErrorWatcher />
      <Banner />
      <RouteResume />
      <FileOpenHandler />
      {!mobile && <Sidebar />}
      {mobileDock && <MobileDockRail fadeBind={fade.bind as unknown as Record<string, unknown>} />}
      <div className="app-shell__main">
        {mobileDock ? <div style={{ display: "contents" }} {...fade.bind}><TopBar /></div> : <TopBar />}
        <main className="app-shell__content">
          {/* 3.1.0: extension interfaces live ONLY in the Playground (icon → popup). Pages never draw them; an extension's functions reach other pages through hooks. */}
        <Outlet />
          <UpdateWatcher />
        </main>
        {mobileDock ? (
          // Playback and tab navigation merged into one capsule, separated by a divider.
          <div className="mobile-dock__bottom" {...fade.bind}>
            {!onPlayground && <GlobalPlaybackBar />}
            <hr className="mobile-dock__divider" />
            <MobileNav />
          </div>
        ) : (
          <>
            {!onPlayground && <GlobalPlaybackBar />}
            {/* 3.1.0: on the Playground the footer holds resize bar → horizontal Up Next → terminal (desktop). */}
            {onPlayground && !mobile && <PlaygroundFooter />}
            {mobile ? <MobileNav /> : <Footer />}
          </>
        )}
      </div>
      <DockHost />
      {mobileDock && (["top", "left", "bottom"] as const).map((edge) => (
        <div key={edge} className="mobile-dock__zone" data-edge={edge} aria-hidden="true" onPointerDown={fade.reveal} onPointerEnter={fade.reveal} />
      ))}
      <ScreensaverHost />
      <FloatingPlaygroundToggle />
      <PipHost /> {/*<PipPlayer />*/}
    </div>
  );
}
