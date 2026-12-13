import React, { useEffect, useState } from "react";
import { CollectionsPage } from "./components/CollectionsPage";
import { KeywordIconsPage } from "./components/KeywordIconsPage";
import { LandingPage } from "./components/LandingPage";
import { McpPage } from "./components/McpPage";
import { PackDetailPage, PacksDirectoryPage } from "./components/PacksPages";
import { SearchPage } from "./components/SearchPage";
import { StudioPage } from "./components/StudioPage";
import { ToolsPage } from "./components/ToolsPage";
import { useRouteLocation } from "./router";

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

  if (path === "/") {
    return <LandingPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path === "/search") {
    return <SearchPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path === "/pack") {
    return <PacksDirectoryPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path.startsWith("/pack/")) {
    const slug = path.slice("/pack/".length);
    return (
      <PackDetailPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} packParam={slug} />
    );
  }

  if (path === "/collections") {
    return <CollectionsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path.startsWith("/collections/")) {
    const slug = path.slice("/collections/".length);
    return <CollectionsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} slug={slug} />;
  }

  if (path === "/icons") {
    return <KeywordIconsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path.startsWith("/icons/")) {
    const keyword = path.slice("/icons/".length);
    return (
      <KeywordIconsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} keyword={keyword} />
    );
  }

  if (path === "/mcp-server") {
    return <McpPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  if (path === "/tools") {
    return <ToolsPage darkMode={landingDark} onToggleDarkMode={toggleLandingDark} />;
  }

  return <StudioPage darkMode={studioDark} onToggleDarkMode={toggleStudioDark} />;
};
