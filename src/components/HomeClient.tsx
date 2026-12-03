"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Mode } from "@/lib/content";
import Header from "./Header";
import Hero from "./Hero";
import HowItWorks from "./HowItWorks";
import { TutorialVideosSection } from "./TutorialVideos";
import LocalProof from "./LocalProof";
import DownloadCTA from "./DownloadCTA";
import Footer from "./Footer";
import LazySection from "./LazySection";

// Below the first screen: App preview (eight phone mockups) is its own JS
// file, fetched only when the visitor scrolls near it; tutorial videos are
// fetched from the database the same way.
const AppPreview = dynamic(() => import("./AppPreview"));
const APP_PREVIEW_HEIGHT = 900;

export default function HomeClient() {
  const [mode, setMode] = useState<Mode>("worker");

  return (
    <>
      <Header />
      <main className="flex-1">
        <Hero mode={mode} setMode={setMode} />
        <LazySection minHeight={APP_PREVIEW_HEIGHT}>
          <AppPreview mode={mode} />
        </LazySection>
        <HowItWorks mode={mode} />
        <LazySection>
          <TutorialVideosSection />
        </LazySection>
        <LocalProof />
        <DownloadCTA />
      </main>
      <Footer />
    </>
  );
}
