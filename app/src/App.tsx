import React, { Suspense, lazy, useEffect, useState } from "react";
import { useRouteLocation } from "./router";

const CollectionsPage = lazy(() =>
  import("./components/CollectionsPage").then((m) => ({ default: m.CollectionsPage }))
);
const KeywordIconsPage = lazy(() =>
  import("./components/KeywordIconsPage").then((m) => ({ default: m.KeywordIconsPage }))
);
const LandingPage = lazy(() =>
  import("./components/LandingPage").then((m) => ({ default: m.LandingPage }))
);
const McpPage = lazy(() =>
  import("./components/McpPage").then((m) => ({ default: m.McpPage }))
);
const PacksDirectoryPage = lazy(() =>
  import("./components/PacksPages").then((m) => ({ default: m.PacksDirectoryPage }))
);
const PackDetailPage = lazy(() =>
  import("./components/PacksPages").then((m) => ({ default: m.PackDetailPage }))
);
const SearchPage = lazy(() =>
  import("./components/SearchPage").then((m) => ({ default: m.SearchPage }))
);
const StudioPage = lazy(() =>
  import("./components/StudioPage").then((m) => ({ default: m.StudioPage }))
);
const ToolsPage = lazy(() =>
  import("./components/ToolsPage").then((m) => ({ default: m.ToolsPage }))
);

const RouteFallback: React.FC = () => (
  <div className="flex min-h-screen items-center justify-center gap-2 bg-[#fafafa] dark:bg-neutral-950">
    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
    <span className="loading-dot size-2 rounded-full bg-[#d4440f]" />
  </div>
);

function isStudioPath(path: string): boolean {
  if (
    path === "/" ||
    path === "/search" ||
    path === "/pack" ||
    path.startsWith("/pack/") ||
    path === "/collections" ||
    path.startsWith("/collections/") ||
    path === "/icons" ||
    path.startsWith("/icons/") ||
    path === "/mcp-server" ||
    path === "/tools"
  ) {
    return false;
  }
  return true;
}

export const App: React.FC = () => {
  const location = useRouteLocation();
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const inStudio = isStudioPath(path);

  const [landingDark, setLandingDark] = useState<boolean>(() => {
    const saved = localStorage.getItem("svgviewer_landing_theme");
    return saved ? saved === "dark" : false;
  });

  const [studioDark, setStudioDark] = useState<boolean>(() => {
    const saved = localStorage.getItem("svgviewer_studio_theme_v2");
    return saved ? saved === "dark" : true;
  });

  const activeDarkMode = inStudio ? studioDark : landingDark;

  useEffect(() => {
    const root = document.documentElement;
    if (activeDarkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [activeDarkMode]);

  useEffect(() => {
    localStorage.setItem("svgviewer_landing_theme", landingDark ? "dark" : "light");
  }, [landingDark]);

  useEffect(() => {
    localStorage.setItem("svgviewer_studio_theme_v2", studioDark ? "dark" : "light");
  }, [studioDark]);

  const toggleLandingDark = () => setLandingDark((d) => !d);
  const toggleStudioDark = () => setStudioDark((d) => !d);

  let page: React.ReactNode;

  if (path === "/") {
    page = <LandingPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path === "/search") {
    page = <SearchPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path === "/pack") {
    page = <PacksDirectoryPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path.startsWith("/pack/")) {
    const slug = path.slice("/pack/".length);
    page = (
      <PackDetailPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} packParam={slug} />
    );
  } else if (path === "/collections") {
    page = <CollectionsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path.startsWith("/collections/")) {
    const slug = path.slice("/collections/".length);
    page = <CollectionsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} slug={slug} />;
  } else if (path === "/icons") {
    page = <KeywordIconsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path.startsWith("/icons/")) {
    const keyword = path.slice("/icons/".length);
    page = (
      <KeywordIconsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} keyword={keyword} />
    );
  } else if (path === "/mcp-server") {
    page = <McpPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else if (path === "/tools") {
    page = <ToolsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  } else {
    page = <StudioPage darkMode={studioDark} onToggleDarkMode={toggleStudioDark} />;
  }

  return <Suspense fallback={<RouteFallback />}>{page}</Suspense>;
};
